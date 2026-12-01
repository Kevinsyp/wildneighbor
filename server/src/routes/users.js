import { Router } from 'express';
import { get, all, run, now } from '../db.js';
import { ok, fail, authRequired, authOptional, requireStr, strLen, exactAge, parseBirthDate, maskPhone, isFriend } from '../util.js';
import { findCity } from './locations.js';
import { userBadges } from '../badges.js';

const r = Router();

function publicUser(u, viewerId) {
  if (!u) return null;
  return {
    id: u.id, user_no: u.user_no, nickname: u.nickname, avatar_url: u.avatar_url,
    gender: u.gender, age: exactAge(u.birth_date, u.birth_year), signature: u.signature,
    is_followed: viewerId ? !!get('SELECT 1 FROM t_follow WHERE follower_id=? AND target_type=1 AND target_id=?', viewerId, u.id) : false,
    is_friend: isFriend(viewerId, u.id),
    // 审计 P1-19：我是否已拉黑对方（前端按服务端结果展示）
    is_blocked: viewerId && viewerId !== u.id ? !!get('SELECT 1 FROM t_block WHERE user_id=? AND blocked_user_id=?', viewerId, u.id) : false,
  };
}

r.get('/users/me', authRequired, (req, res) => {
  const u = req.user;
  const stats = get('SELECT * FROM t_user_stats WHERE user_id=?', u.id) || {};
  const following = get('SELECT COUNT(*) c FROM t_follow WHERE follower_id=? AND target_type=1', u.id).c;
  const followers = get('SELECT COUNT(*) c FROM t_follow WHERE target_type=1 AND target_id=?', u.id).c;
  // 成就徽章口径（PRD 4.12）：物种数=记录过的不同档案数；建档数=本人创建的档案数
  const speciesCount = get(`SELECT COUNT(DISTINCT animal_id) c FROM t_post
    WHERE author_id=? AND type=1 AND animal_id IS NOT NULL AND status=1 AND audit_status=1`, u.id).c;
  const createdAnimals = get('SELECT COUNT(*) c FROM t_animal WHERE creator_id=?', u.id).c;
  const badges = userBadges(u.id);
  ok(res, {
    ...publicUser(u, u.id),
    phone_mask: maskPhone(u.phone), birth_year: u.birth_year, birth_date: u.birth_date, teen_mode: u.teen_mode,
    default_visibility: u.default_visibility, default_location_show: u.default_location_show,
    // 审计 P2-6：协议同意时间（前端展示版本化同意记录）
    agreed_at: u.agreed_at || null,
    badge_worn: badges.find(b => b.worn) || null,
    badge_unlocked_count: badges.filter(b => b.unlocked).length,
    stats: {
      record_count: stats.record_count || 0, like_received: stats.like_received || 0,
      comment_count: stats.comment_count || 0, location_count: stats.location_count || 0,
      following, followers, species_count: speciesCount, created_animals: createdAnimals,
    },
  });
});

// 勋章集（PRD 4.12）：全部勋章 + 解锁进度 + 佩戴状态
r.get('/badges', authRequired, (req, res) => {
  ok(res, { list: userBadges(req.user.id) });
});

// 佩戴 / 卸下勋章：key 传空串表示卸下；仅可佩戴已解锁勋章
r.post('/badges/wear', authRequired, (req, res) => {
  const key = String(req.body?.key || '');
  if (key) {
    const b = userBadges(req.user.id).find(x => x.key === key);
    if (!b) return fail(res, 40001, '勋章不存在');
    if (!b.unlocked) return fail(res, 40001, '该勋章尚未解锁');
  }
  run('UPDATE t_user SET badge_worn=?, updated_at=? WHERE id=?', key, now(), req.user.id);
  ok(res, { worn: key || null });
});

// 我发现的小动物（PRD 4.12）：本人首次发现并建档（creator_id）的全部档案，按建档时间正序
r.get('/users/me/animals', authRequired, (req, res) => {
  const rows = all(`SELECT id,animal_no,primary_name,category,cover_url,lifecycle,rating_avg,rating_count,
    post_count,first_record_at,last_record_at,created_at FROM t_animal
    WHERE creator_id=? AND status IN (0,1) ORDER BY created_at ASC`, req.user.id);
  ok(res, { list: rows });
});

r.patch('/users/me', authRequired, (req, res) => {
  const b = req.body || {};
  const sets = [], params = [];
  if (b.nickname !== undefined) {
    const v = requireStr(b.nickname, '昵称', 20, 2);
    sets.push('nickname=?'); params.push(v);
  }
  if (b.gender !== undefined) {
    if (![1, 2, 3].includes(Number(b.gender))) return fail(res, 40001, '性别取值不合法');
    sets.push('gender=?'); params.push(Number(b.gender));
  }
  if (b.birth_date !== undefined) {
    const p = parseBirthDate(String(b.birth_date));
    if (p.error) return fail(res, 40001, p.error);
    sets.push('birth_date=?'); params.push(p.date);
    sets.push('birth_year=?'); params.push(p.year);
    sets.push('teen_mode=?'); params.push(p.teen);
  } else if (b.birth_year !== undefined) {
    // 兼容旧客户端：仅传年份按 1 月 1 日估算
    const by = Number(b.birth_year), cur = new Date().getFullYear();
    if (!by || cur - by < 14 || cur - by > 120) return fail(res, 40001, '出生年份不合法（须满14周岁）');
    sets.push('birth_year=?'); params.push(by);
    sets.push('teen_mode=?'); params.push(cur - by < 18 ? 1 : 0);
  }
  if (b.signature !== undefined) {
    if (strLen(b.signature) > 60) return fail(res, 40002, '个性签名上限60字');
    sets.push('signature=?'); params.push(b.signature);
  }
  if (b.avatar_url !== undefined) { sets.push('avatar_url=?'); params.push(String(b.avatar_url).slice(0, 255)); }
  if (b.default_visibility !== undefined) {
    if (![1, 2, 3].includes(Number(b.default_visibility))) return fail(res, 40001, '可见范围取值不合法');
    sets.push('default_visibility=?'); params.push(Number(b.default_visibility));
  }
  if (b.default_location_show !== undefined) {
    sets.push('default_location_show=?'); params.push(b.default_location_show ? 1 : 0);
  }
  if (!sets.length) return fail(res, 40001, '无可修改字段');
  sets.push('updated_at=?'); params.push(now());
  run(`UPDATE t_user SET ${sets.join(',')} WHERE id=?`, ...params, req.user.id);
  ok(res, publicUser(get('SELECT * FROM t_user WHERE id=?', req.user.id), req.user.id));
});

r.get('/users/:id', authOptional, (req, res) => {
  // 审计 P1-20：注销冷静期（status=4）用户不再对外可见
  const u = get('SELECT * FROM t_user WHERE id=? AND is_deleted=0 AND status NOT IN (3,4,5)', Number(req.params.id));
  if (!u) return fail(res, 40001, '用户不存在');
  // 审计 P1-19：双向任一拉黑均不可查看
  if (req.user && get('SELECT 1 FROM t_block WHERE (user_id=? AND blocked_user_id=?) OR (user_id=? AND blocked_user_id=?)', u.id, req.user.id, req.user.id, u.id))
    return fail(res, 40301, '无权查看该用户');
  const stats = get('SELECT * FROM t_user_stats WHERE user_id=?', u.id) || {};
  // 关注/粉丝列表可见性：本人始终可见；他人按 1仅自己 2好友 3所有人
  const vis = get('SELECT follow_list_visibility FROM t_user_setting WHERE user_id=?', u.id)?.follow_list_visibility ?? 1;
  const canViewList = req.user?.id === u.id || vis === 3 || (vis === 2 && isFriend(req.user?.id, u.id));
  ok(res, {
    ...publicUser(u, req.user?.id),
    stats: { record_count: stats.record_count || 0, like_received: stats.like_received || 0 },
    following_count: get('SELECT COUNT(*) c FROM t_follow WHERE follower_id=? AND target_type=1', u.id).c,
    followers_count: get('SELECT COUNT(*) c FROM t_follow WHERE target_type=1 AND target_id=?', u.id).c,
    can_view_follow_list: canViewList,
  });
});

// 用户公开帖子（主页）
r.get('/users/:id/posts', authOptional, (req, res) => {
  const uid = Number(req.params.id);
  const viewer = req.user;
  // 审计 P1-20：注销/封禁用户主页内容不再对外展示
  const target = get('SELECT id FROM t_user WHERE id=? AND is_deleted=0 AND status NOT IN (3,4,5)', uid);
  if (!target) return fail(res, 40001, '用户不存在');
  if (viewer && get('SELECT 1 FROM t_block WHERE (user_id=? AND blocked_user_id=?) OR (user_id=? AND blocked_user_id=?)', uid, viewer.id, viewer.id, uid))
    return fail(res, 40301, '无权查看该用户');
  const friend = isFriend(viewer?.id, uid);
  let vis = [3];
  if (viewer?.id === uid) vis = [1, 2, 3];
  else if (friend) vis = [2, 3];
  const rows = all(`SELECT * FROM t_post WHERE author_id=? AND status=1 AND audit_status=1
    AND visibility IN (${vis.join(',')}) ORDER BY publish_at DESC LIMIT ? OFFSET ?`,
    uid, Math.min(Number(req.query.limit) || 20, 50), Number(req.query.offset) || 0);
  ok(res, { list: rows.map(shapePostCard) });
});

// 审计 P2-16：请求内 memo——同页多卡共享作者/档案/位置查询，N+1 降为去重后次数。
// Node 单线程同步处理，一个请求结束即失效（next tick 清空），无跨请求脏读。
let shapeMemo = null;
function memoGet(map, key, loader) {
  if (map.has(key)) return map.get(key);
  const v = loader();
  map.set(key, v);
  return v;
}
function ensureMemo() {
  if (!shapeMemo) {
    shapeMemo = { author: new Map(), animal: new Map(), loc: new Map() };
    process.nextTick(() => { shapeMemo = null; });
  }
  return shapeMemo;
}

export function shapePostCard(p) {
  const memo = ensureMemo();
  const author = memoGet(memo.author, p.author_id, () => get('SELECT id,nickname,avatar_url FROM t_user WHERE id=?', p.author_id));
  const media = get('SELECT url,media_type,cover_url,width,height FROM t_post_media WHERE post_id=? ORDER BY sort LIMIT 1', p.id);
  const animal = p.animal_id ? memoGet(memo.animal, p.animal_id, () => get('SELECT id,primary_name,category,cover_url FROM t_animal WHERE id=?', p.animal_id)) : null;
  const loc = p.location_id ? memoGet(memo.loc, p.location_id, () => get('SELECT id,name,level,parent_id FROM t_location WHERE id=?', p.location_id)) : null;
  let locName = null;
  if (loc) {
    if (p.location_show === 0) {
      const city = findCity(loc);
      locName = city ? city.name : null;
    } else locName = loc.name;
  }
  return {
    id: p.id, type: p.type, title: p.title || [...p.content].slice(0, 20).join(''),
    // 审计 P1-14：视频无封面时不下发视频地址，前端渲染占位封面
    content: [...p.content].slice(0, 60).join(''), cover: media ? (media.media_type === 2 ? (media.cover_url || null) : (media.cover_url || media.url)) : null,
    has_video: media?.media_type === 2,
    animal, location_name: locName, author,
    like_count: p.like_count, comment_count: p.comment_count,
    visibility: p.visibility, publish_at: p.publish_at,
  };
}

export { findCity } from './locations.js';

// ---- 设置 ----
r.get('/settings', authRequired, (req, res) => {
  ok(res, get('SELECT * FROM t_user_setting WHERE user_id=?', req.user.id));
});
r.patch('/settings', authRequired, (req, res) => {
  const fields = ['push_like', 'push_comment', 'push_follow', 'push_system', 'personalized_rec', 'searchable_by_no'];
  const sets = [], params = [];
  for (const f of fields) if (req.body?.[f] !== undefined) { sets.push(`${f}=?`); params.push(req.body[f] ? 1 : 0); }
  if (req.body?.follow_list_visibility !== undefined) {
    const v = Number(req.body.follow_list_visibility);
    if (![1, 2, 3].includes(v)) return fail(res, 40001, '可见范围取值不合法');
    sets.push('follow_list_visibility=?'); params.push(v);
  }
  if (!sets.length) return fail(res, 40001, '无可修改字段');
  sets.push('updated_at=?'); params.push(now());
  run(`UPDATE t_user_setting SET ${sets.join(',')} WHERE user_id=?`, ...params, req.user.id);
  ok(res, get('SELECT * FROM t_user_setting WHERE user_id=?', req.user.id));
});

// ---- 意见反馈（审计 P2-6）：站内留言，运营在后台日志查阅 ----
r.post('/feedback', authRequired, (req, res) => {
  const content = requireStr(req.body?.content, '反馈内容', 500, 5);
  const cnt = get('SELECT COUNT(*) c FROM t_feedback WHERE user_id=? AND created_at>?', req.user.id, now() - 86400_000).c;
  if (cnt >= 5) return fail(res, 42901, '今日反馈次数已达上限');
  run('INSERT INTO t_feedback(user_id,content,created_at) VALUES(?,?,?)', req.user.id, content, now());
  ok(res, { submitted: true });
});

// ---- 注销（15天冷静期，登录即撤销）----
r.post('/users/me/deactivate', authRequired, (req, res) => {
  const pending = get(`SELECT 1 FROM t_report WHERE reporter_id=? AND status IN (0,1)`, req.user.id);
  if (pending) return fail(res, 40003, '存在未处理举报，暂不能注销');
  if (req.user.status !== 0) return fail(res, 40003, '账号状态不允许注销');
  // 审计 P1-20：记录注销申请时间，供到期匿名化清理
  const t = now();
  run('UPDATE t_user SET status=4, deactivated_at=?, updated_at=? WHERE id=?', t, t, req.user.id);
  ok(res, { cooling_days: 15, deactivated_at: t, message: '已提交注销申请，15天内任意登录即自动撤销' });
});

export default r;