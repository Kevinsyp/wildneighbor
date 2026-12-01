// 账号落地核心：注册 / 登录 / 云端凭证三条链路共用的唯一实现。
// 规则（杜绝「登录说资料不全 ↔ 注册说已存在」死循环）：
// 1) 本站已有账号 → 直接沿用既有资料，绝不要求补填；
// 2) 本站无账号 + 完整资料（新账号注册）→ 按资料建档；
// 3) 本站无账号 + 无资料（云端老用户登录）→ 默认资料自动建档，登录后自行完善；
// 4) requireProfile=true（云端确认是新账号的注册）→ 资料必填，缺失报错，不产生半成品账号。
import { get, run, now, tx } from './db.js';
import { ApiError, genNo, sha256, phoneHash, signToken, signRefresh, parseBirthDate } from './util.js';

// 按加盐哈希查找本站账号（兼容历史无盐 sha256 记录）
export function findLocalUser(phone) {
  return get('SELECT * FROM t_user WHERE phone_hash=? AND is_deleted=0', phoneHash(phone))
    || get('SELECT * FROM t_user WHERE phone_hash=? AND is_deleted=0', sha256(phone));
}

export function ensureLocalUser({ cloudUid, phone, profile, requireProfile = false }) {
  let user = cloudUid ? get('SELECT * FROM t_user WHERE cloud_uid=? AND is_deleted=0', cloudUid) : null;
  if (!user) {
    user = findLocalUser(phone);
    if (user && cloudUid) {
      run('UPDATE t_user SET cloud_uid=?, phone_hash=?, updated_at=? WHERE id=?', cloudUid, phoneHash(phone), now(), user.id);
    }
  }
  if (user) {
    if (user.status === 3) throw new ApiError(40103, '账号已封禁，请联系客服');
    // 注销冷静期内登录 → 自动撤销注销申请（审计 P1-20：同时清申请时间）
    const deactCancelled = user.status === 4;
    if (deactCancelled) run('UPDATE t_user SET status=0, deactivated_at=NULL, updated_at=? WHERE id=?', now(), user.id);
    run('UPDATE t_user SET last_login_at=? WHERE id=?', now(), user.id);
    return { user, isNew: false, autoProfile: false, deactCancelled };
  }

  if (requireProfile && !profile?.agreed) throw new ApiError(40001, '请先阅读并勾选用户协议与隐私政策');
  let p = { date: null, year: null, teen: 0 };
  const dateStr = profile?.birth_date || (profile?.birth_year ? `${Number(profile.birth_year)}-01-01` : '');
  if (dateStr) {
    const parsed = parseBirthDate(String(dateStr));
    if (parsed.error) throw new ApiError(40001, parsed.error === '须年满14周岁' ? '须年满14周岁方可注册' : parsed.error);
    p = parsed;
  } else if (requireProfile) {
    throw new ApiError(40001, '请选择出生日期');
  }

  // 同手机号存在软删记录时复用该行（phone 唯一约束），避免插入冲突并保留历史关联内容
  const deleted = get('SELECT * FROM t_user WHERE phone=? AND is_deleted=1', phone)
    || (cloudUid ? get('SELECT * FROM t_user WHERE cloud_uid=? AND is_deleted=1', cloudUid) : null);
  if (deleted) {
    user = tx(() => {
      run(`UPDATE t_user SET is_deleted=0, status=0, phone_hash=?, cloud_uid=?, birth_date=COALESCE(?,birth_date),
        birth_year=COALESCE(?,birth_year), teen_mode=CASE WHEN ? IS NULL THEN teen_mode ELSE ? END,
        agreed_at=COALESCE(agreed_at,?), last_login_at=?, updated_at=? WHERE id=?`,
        phoneHash(phone), cloudUid || deleted.cloud_uid, p.date, p.year, p.date, p.teen, now(), now(), now(), deleted.id);
      run('INSERT OR IGNORE INTO t_user_setting(user_id,updated_at) VALUES(?,?)', deleted.id, now());
      run('INSERT OR IGNORE INTO t_user_stats(user_id,updated_at) VALUES(?,?)', deleted.id, now());
      return get('SELECT * FROM t_user WHERE id=?', deleted.id);
    });
    return { user, isNew: false, autoProfile: !user.birth_date && !user.birth_year };
  }

  user = tx(() => {
    const info = run(`INSERT INTO t_user(user_no,phone,phone_hash,cloud_uid,nickname,gender,birth_year,birth_date,teen_mode,agreed_at,last_login_at,created_at,updated_at)
      VALUES(?,?,?,?,?,3,?,?,?,?,?,?,?)`,
      genNo(), phone, phoneHash(phone), cloudUid || null, '邻居' + genNo(6), p.year, p.date, p.teen, now(), now(), now(), now());
    const uid = Number(info.lastInsertRowid);
    run('INSERT INTO t_user_setting(user_id,updated_at) VALUES(?,?)', uid, now());
    run('INSERT INTO t_user_stats(user_id,updated_at) VALUES(?,?)', uid, now());
    return get('SELECT * FROM t_user WHERE id=?', uid);
  });
  return { user, isNew: true, autoProfile: !p.date };
}

export function sessionOf({ user, isNew, autoProfile, deactCancelled }) {
  return {
    token: signToken(user.id), refresh_token: signRefresh(user.id), is_new: isNew, auto_profile: autoProfile,
    // 审计 P2-8：冷静期登录自动撤销注销，前端据此提示
    deactivation_cancelled: !!deactCancelled,
  };
}
