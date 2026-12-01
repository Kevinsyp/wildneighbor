import { Router } from 'express';
import { get, all, run, now, tx } from '../db.js';
import { ok, fail, adminRequired, adminRole, signAdminToken, hashPassword, verifyPassword, requireStr, pushMessage, strLen, phoneHash, parseBirthDate, exactAge, genNo } from '../util.js';
import { refreshUserStats, refreshAllAggregates, recomputeAnimalRating, recomputeAnimalCounts, refreshTemperHealth } from '../aggregate.js';
import { recyclePost, restorePost, purgePost, RECYCLE_DAYS } from '../recycle.js';
import { BADGE_METRICS } from '../badges.js';

const r = Router();

function dayStart() { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }

const REASONS = { 1: '违法违规', 2: '色情低俗', 3: '血腥虐待', 4: '虚假信息', 5: '侵权', 6: '骚扰谩骂', 7: '虚假领养', 8: '涉及未成年人' };
const USER_STATUS = { 0: '正常', 1: '限制发布', 2: '禁言', 3: '封禁', 4: '注销冷静期', 5: '已注销' };

// 处置留痕（PRD 5.5：所有处置记录操作人、时间与理由）
function audit(objectType, objectId, source, action, reason, admin) {
  run(`INSERT INTO t_audit_record(object_type,object_id,source,action,reason,operator_type,operator_id,created_at)
    VALUES(?,?,?,?,?,2,?,?)`, objectType, objectId, source, action, reason || null, admin.id, now());
}

// ---- 登录 / 账号（审计 P0-1：失败锁定 + IP 限流 + 强制改密）----
const ADMIN_MAX_FAIL = 5;          // 连续失败 5 次锁定
const ADMIN_LOCK_MS = 15 * 60_000; // 锁定 15 分钟
const ipAttempts = new Map();      // ip -> { count, resetAt }
function ipLimited(ip) {
  const rec = ipAttempts.get(ip);
  const t = now();
  if (!rec || t > rec.resetAt) { ipAttempts.set(ip, { count: 1, resetAt: t + 10 * 60_000 }); return false; }
  rec.count++;
  return rec.count > 30; // 单 IP 10 分钟最多 30 次登录尝试
}

r.post('/admin/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return fail(res, 40001, '请输入账号和密码');
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  if (ipLimited(ip)) return fail(res, 42901, '尝试过于频繁，请10分钟后再试');
  const a = get('SELECT * FROM t_admin_user WHERE username=?', String(username).trim());
  if (!a) return fail(res, 40101, '账号或密码错误');
  if (a.lock_until > now()) {
    const mins = Math.ceil((a.lock_until - now()) / 60_000);
    return fail(res, 42903, `失败次数过多，账号已锁定，请${mins}分钟后再试`);
  }
  if (!verifyPassword(String(password), a.password_hash)) {
    const fails = (a.fail_count || 0) + 1;
    if (fails >= ADMIN_MAX_FAIL) {
      run('UPDATE t_admin_user SET fail_count=0, lock_until=? WHERE id=?', now() + ADMIN_LOCK_MS, a.id);
      return fail(res, 42903, `连续失败${ADMIN_MAX_FAIL}次，账号锁定15分钟`);
    }
    run('UPDATE t_admin_user SET fail_count=? WHERE id=?', fails, a.id);
    return fail(res, 40101, `账号或密码错误（还可尝试${ADMIN_MAX_FAIL - fails}次）`);
  }
  if (a.status !== 1) return fail(res, 40103, '账号已停用');
  run('UPDATE t_admin_user SET last_login_at=?, fail_count=0, lock_until=0 WHERE id=?', now(), a.id);
  ok(res, {
    token: signAdminToken(a.id),
    admin: { id: a.id, username: a.username, real_name: a.real_name, role: a.role },
    must_change_pw: a.must_change_pw ? 1 : 0,
  });
});

r.get('/admin/me', adminRequired, (req, res) => {
  const a = req.admin;
  ok(res, { id: a.id, username: a.username, real_name: a.real_name, role: a.role, last_login_at: a.last_login_at, must_change_pw: a.must_change_pw ? 1 : 0 });
});

r.post('/admin/password', adminRequired, (req, res) => {
  const oldPw = requireStr(req.body?.old_password, '原密码', 64);
  const newPw = requireStr(req.body?.new_password, '新密码', 64, 8);
  if (!verifyPassword(oldPw, req.admin.password_hash)) return fail(res, 40001, '原密码错误');
  if (newPw === oldPw) return fail(res, 40001, '新密码不能与原密码相同');
  if (/^\d+$/.test(newPw) || /^[a-z]+$/i.test(newPw)) return fail(res, 40001, '新密码须同时包含字母与数字');
  run('UPDATE t_admin_user SET password_hash=?, must_change_pw=0 WHERE id=?', hashPassword(newPw), req.admin.id);
  ok(res, { changed: true });
});

// ---- 运维：全库导出 / 人机数据清理（仅超级管理员 role=3）----
// 全库 JSON 快照：沙箱数据无异地备份，清理/迁移前必须先导出留档
r.get('/admin/db-export', adminRequired, adminRole(3), (req, res) => {
  const tables = all("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 't_%' ORDER BY name").map(x => x.name);
  const data = {};
  for (const t of tables) data[t] = all(`SELECT * FROM ${t}`);
  audit(9, 0, 2, 3, '全库导出备份', req.admin);
  ok(res, { exported_at: now(), tables: data });
});

// 人机（种子/测试）账号判定：无 cloud_uid（从未走真实短信登录）且手机号为演示号段 138000000xx。
// 真实手机号注册用户必有 cloud_uid（auth-core 短信链路写入），双条件确保不误删。
function isBotUser(u) {
  return !u.cloud_uid && /^138000000\d{2}$/.test(u.phone || '');
}
function botUsers() { return all('SELECT * FROM t_user').filter(isBotUser); }

// 清理预览（dry-run）：只统计影响范围，不落任何删除
r.get('/admin/purge-bots/preview', adminRequired, adminRole(3), (req, res) => {
  const bots = botUsers();
  const ids = bots.map(u => u.id);
  if (!ids.length) return ok(res, { bots: [], counts: {} });
  const ph = ids.map(() => '?').join(',');
  const cnt = (sql, ...p) => get(sql, ...p).c;
  const posts = all(`SELECT id FROM t_post WHERE author_id IN (${ph})`, ...ids).map(p => p.id);
  const pph = posts.length ? posts.map(() => '?').join(',') : '0';
  const animals = all(`SELECT id FROM t_animal WHERE creator_id IN (${ph})`, ...ids).map(a => a.id);
  const aph = animals.length ? animals.map(() => '?').join(',') : '0';
  ok(res, {
    bots: bots.map(u => ({ id: u.id, nickname: u.nickname, phone: u.phone, user_no: u.user_no })),
    keep_users: all(`SELECT id,nickname,phone FROM t_user WHERE id NOT IN (${ph})`, ...ids),
    counts: {
      posts: posts.length,
      animals: animals.length,
      comments_by_bots: cnt(`SELECT COUNT(*) c FROM t_comment WHERE author_id IN (${ph})`, ...ids),
      comments_on_bot_posts: posts.length ? cnt(`SELECT COUNT(*) c FROM t_comment WHERE object_type=1 AND object_id IN (${pph})`, ...posts) : 0,
      likes_by_bots: cnt(`SELECT COUNT(*) c FROM t_like WHERE user_id IN (${ph})`, ...ids),
      favorites_by_bots: cnt(`SELECT COUNT(*) c FROM t_favorite WHERE user_id IN (${ph})`, ...ids),
      ratings_by_bots: cnt(`SELECT COUNT(*) c FROM t_rating WHERE user_id IN (${ph})`, ...ids),
      follows: cnt(`SELECT COUNT(*) c FROM t_follow WHERE (target_type=1 AND (follower_id IN (${ph}) OR target_id IN (${ph}))) OR (target_type=2 AND (follower_id IN (${ph}) OR target_id IN (${aph})))`, ...ids, ...ids, ...ids, ...animals),
      messages: cnt(`SELECT COUNT(*) c FROM t_message WHERE receiver_id IN (${ph}) OR actor_id IN (${ph})`, ...ids, ...ids),
      dm: cnt(`SELECT COUNT(*) c FROM t_dm WHERE sender_id IN (${ph}) OR receiver_id IN (${ph})`, ...ids, ...ids),
      adoptions: cnt(`SELECT COUNT(*) c FROM t_adoption WHERE publisher_id IN (${ph})`, ...ids),
      help_requests: cnt(`SELECT COUNT(*) c FROM t_help_request WHERE user_id IN (${ph})`, ...ids),
    },
  });
});

// 执行清理：事务内级联删除人机账号全部关联数据；审计记录保留作处置留痕。
// 上传文件不直接删——由孤儿清理任务（24h 宽限）自动回收。
r.post('/admin/purge-bots', adminRequired, adminRole(3), (req, res) => {
  const bots = botUsers();
  if (!bots.length) return ok(res, { purged: 0, message: '无人机账号' });
  if (req.body?.confirm !== 'PURGE_BOTS') return fail(res, 40001, '须携带 confirm=PURGE_BOTS 二次确认');
  const ids = bots.map(u => u.id);
  const ph = ids.map(() => '?').join(',');
  const inPh = (col) => `${col} IN (${ph})`;
  const removed = {};
  tx(() => {
    const posts = all(`SELECT id, animal_id FROM t_post WHERE author_id IN (${ph})`, ...ids);
    const pids = posts.map(p => p.id);
    const pph = pids.length ? pids.map(() => '?').join(',') : '0';
    const animals = all(`SELECT id FROM t_animal WHERE creator_id IN (${ph})`, ...ids).map(a => a.id);
    const aph = animals.length ? animals.map(() => '?').join(',') : '0';
    const del = (label, sql, ...p) => { removed[label] = run(sql, ...p).changes; };

    // 1) 帖子级联：评论/点赞/收藏/评分/媒体/标签/共标/通知/举报
    if (pids.length) {
      const cids = all(`SELECT id FROM t_comment WHERE object_type=1 AND object_id IN (${pph})`, ...pids).map(c => c.id);
      if (cids.length) {
        const cph = cids.map(() => '?').join(',');
        del('comment_likes', `DELETE FROM t_like WHERE object_type=3 AND object_id IN (${cph})`, ...cids);
        del('comment_like_legacy', `DELETE FROM t_comment_like WHERE comment_id IN (${cph})`, ...cids);
      }
      del('post_comments', `DELETE FROM t_comment WHERE object_type=1 AND object_id IN (${pph})`, ...pids);
      const rids = all(`SELECT id FROM t_rating WHERE post_id IN (${pph})`, ...pids).map(x => x.id);
      if (rids.length) del('rating_likes', `DELETE FROM t_like WHERE object_type=4 AND object_id IN (${rids.map(() => '?').join(',')})`, ...rids);
      del('post_ratings', `DELETE FROM t_rating WHERE post_id IN (${pph})`, ...pids);
      del('post_likes', `DELETE FROM t_like WHERE object_type=1 AND object_id IN (${pph})`, ...pids);
      del('post_favorites', `DELETE FROM t_favorite WHERE object_type=1 AND object_id IN (${pph})`, ...pids);
      del('post_media', `DELETE FROM t_post_media WHERE post_id IN (${pph})`, ...pids);
      for (const t of all(`SELECT tag_id FROM t_post_tag WHERE post_id IN (${pph})`, ...pids)) {
        run('UPDATE t_tag SET use_count=MAX(use_count-1,0) WHERE id=?', t.tag_id);
      }
      del('post_tags', `DELETE FROM t_post_tag WHERE post_id IN (${pph})`, ...pids);
      del('post_cotags', `DELETE FROM t_post_cotag WHERE post_id IN (${pph})`, ...pids);
      del('post_messages', `DELETE FROM t_message WHERE object_type=1 AND object_id IN (${pph})`, ...pids);
      del('post_reports', `DELETE FROM t_report WHERE object_type=1 AND object_id IN (${pph})`, ...pids);
      del('posts', `DELETE FROM t_post WHERE id IN (${pph})`, ...pids);
    }
    // 2) 档案级联（人机创建的档案整体删除；真实用户档案不动）
    if (animals.length) {
      const acids = all(`SELECT id FROM t_comment WHERE object_type=2 AND object_id IN (${aph})`, ...animals).map(c => c.id);
      if (acids.length) {
        const acph = acids.map(() => '?').join(',');
        del('animal_comment_likes', `DELETE FROM t_like WHERE object_type=3 AND object_id IN (${acph})`, ...acids);
        del('animal_comment_like_legacy', `DELETE FROM t_comment_like WHERE comment_id IN (${acph})`, ...acids);
      }
      del('animal_comments', `DELETE FROM t_comment WHERE object_type=2 AND object_id IN (${aph})`, ...animals);
      const arids = all(`SELECT id FROM t_rating WHERE animal_id IN (${aph})`, ...animals).map(x => x.id);
      if (arids.length) del('animal_rating_likes', `DELETE FROM t_like WHERE object_type=4 AND object_id IN (${arids.map(() => '?').join(',')})`, ...arids);
      del('animal_ratings', `DELETE FROM t_rating WHERE animal_id IN (${aph})`, ...animals);
      del('animal_likes', `DELETE FROM t_like WHERE object_type=2 AND object_id IN (${aph})`, ...animals);
      del('animal_favorites', `DELETE FROM t_favorite WHERE object_type=2 AND object_id IN (${aph})`, ...animals);
      del('animal_names', `DELETE FROM t_animal_name WHERE animal_id IN (${aph})`, ...animals);
      del('animal_locations', `DELETE FROM t_animal_location WHERE animal_id IN (${aph})`, ...animals);
      del('animal_status_logs', `DELETE FROM t_animal_status_log WHERE animal_id IN (${aph})`, ...animals);
      del('animal_cotags', `DELETE FROM t_post_cotag WHERE animal_id IN (${aph})`, ...animals);
      del('animal_sightings', `DELETE FROM t_sighting WHERE animal_id IN (${aph})`, ...animals);
      del('animal_follows', `DELETE FROM t_follow WHERE target_type=2 AND target_id IN (${aph})`, ...animals);
      del('animal_messages', `DELETE FROM t_message WHERE object_type=2 AND object_id IN (${aph})`, ...animals);
      del('animal_reports', `DELETE FROM t_report WHERE object_type=2 AND object_id IN (${aph})`, ...animals);
      del('animal_adoptions', `DELETE FROM t_adoption WHERE animal_id IN (${aph})`, ...animals);
      del('animals', `DELETE FROM t_animal WHERE id IN (${aph})`, ...animals);
    }
    // 3) 账号级联：社交/消息/设置/设备/内容残留
    del('user_follows', `DELETE FROM t_follow WHERE target_type=1 AND (follower_id IN (${ph}) OR target_id IN (${ph}))`, ...ids, ...ids);
    del('blocks', `DELETE FROM t_block WHERE user_id IN (${ph}) OR blocked_user_id IN (${ph})`, ...ids, ...ids);
    del('dm', `DELETE FROM t_dm WHERE sender_id IN (${ph}) OR receiver_id IN (${ph})`, ...ids, ...ids);
    del('dm_messages', `DELETE FROM t_message WHERE object_type=5 AND object_id IN (SELECT id FROM t_dm WHERE sender_id IN (${ph}) OR receiver_id IN (${ph}))`, ...ids, ...ids);
    del('messages', `DELETE FROM t_message WHERE receiver_id IN (${ph}) OR actor_id IN (${ph})`, ...ids, ...ids);
    del('user_likes', `DELETE FROM t_like WHERE user_id IN (${ph})`, ...ids);
    del('user_favorites', `DELETE FROM t_favorite WHERE user_id IN (${ph})`, ...ids);
    del('user_comment_likes', `DELETE FROM t_comment_like WHERE user_id IN (${ph})`, ...ids);
    del('user_comments', `DELETE FROM t_comment WHERE author_id IN (${ph})`, ...ids);
    del('user_ratings', `DELETE FROM t_rating WHERE user_id IN (${ph})`, ...ids);
    del('user_sightings', `DELETE FROM t_sighting WHERE user_id IN (${ph})`, ...ids);
    del('user_animal_names', `DELETE FROM t_animal_name WHERE user_id IN (${ph})`, ...ids);
    del('drafts', `DELETE FROM t_draft WHERE user_id IN (${ph})`, ...ids);
    del('search_history', `DELETE FROM t_search_history WHERE user_id IN (${ph})`, ...ids);
    del('user_devices', `DELETE FROM t_user_device WHERE user_id IN (${ph})`, ...ids);
    del('user_settings', `DELETE FROM t_user_setting WHERE user_id IN (${ph})`, ...ids);
    del('user_stats', `DELETE FROM t_user_stats WHERE user_id IN (${ph})`, ...ids);
    del('upload_logs', `DELETE FROM t_upload_log WHERE user_id IN (${ph})`, ...ids);
    del('feedback', `DELETE FROM t_feedback WHERE user_id IN (${ph})`, ...ids);
    del('adoptions', `DELETE FROM t_adoption WHERE publisher_id IN (${ph})`, ...ids);
    del('help_requests', `DELETE FROM t_help_request WHERE user_id IN (${ph})`, ...ids);
    del('help_claims', `DELETE FROM t_help_claim WHERE user_id IN (${ph})`, ...ids);
    del('contact_requests', `DELETE FROM t_contact_request WHERE requester_id IN (${ph}) OR target_id IN (${ph})`, ...ids, ...ids);
    del('reports_by_bots', `DELETE FROM t_report WHERE reporter_id IN (${ph})`, ...ids);
    del('sms_codes', `DELETE FROM t_sms_code WHERE phone IN (${ph})`, ...bots.map(u => u.phone));
    del('users', `DELETE FROM t_user WHERE id IN (${ph})`, ...ids);
    // 处置留痕：每个被删账号记一条审计（保留，不随清理删除）
    for (const u of bots) audit(3, u.id, 2, 2, `人机数据清理：${u.nickname}（${u.phone}）及关联数据`, req.admin);
  });
  // 聚合重算：真实用户档案的计数/评分可能引用过人机互动，全量刷新兜底
  try { refreshAllAggregates(); } catch (e) { console.error('purge-bots aggregate:', e.message); }
  ok(res, { purged_users: bots.map(u => ({ id: u.id, nickname: u.nickname })), removed });
});

// ---- 概览 ----
r.get('/admin/stats', adminRequired, (req, res) => {
  ok(res, {
    pending_audits: get(`SELECT (SELECT COUNT(*) FROM t_post WHERE audit_status=0 AND status=1)
      + (SELECT COUNT(*) FROM t_comment WHERE audit_status=0 AND status=1)
      + (SELECT COUNT(*) FROM t_adoption WHERE audit_status=0 AND status IN (1,2))
      + (SELECT COUNT(*) FROM t_help_request WHERE audit_status=0 AND status IN (1,2)) c`).c,
    pending_reports: get('SELECT COUNT(*) c FROM t_report WHERE status IN (0,1)').c,
    users: get('SELECT COUNT(*) c FROM t_user WHERE is_deleted=0').c,
    banned_users: get('SELECT COUNT(*) c FROM t_user WHERE status IN (1,2,3) AND is_deleted=0').c,
    posts: get('SELECT COUNT(*) c FROM t_post WHERE status=1').c,
    animals: get('SELECT COUNT(*) c FROM t_animal WHERE status IN (0,1)').c,
    recycle_posts: get('SELECT COUNT(*) c FROM t_post WHERE status=3 AND deleted_at IS NOT NULL').c,
    new_users_today: get('SELECT COUNT(*) c FROM t_user WHERE is_deleted=0 AND created_at>=?', dayStart()).c,
    new_posts_today: get('SELECT COUNT(*) c FROM t_post WHERE status=1 AND created_at>=?', dayStart()).c,
  });
});

// ---- 审核队列（解决敏感词内容永久吞没：机审拦截 → 人工放行/删除）----
function auditItem(type, row) {
  if (type === 4) {
    const author = get('SELECT id,nickname,avatar_url FROM t_user WHERE id=?', row.user_id);
    return { type, id: row.id, title: `求助：${{ 1: '受伤', 2: '被困', 3: '幼崽', 4: '走失宠物' }[row.urgency] || '其他'}`, content: row.description, author, created_at: row.created_at };
  }
  if (type === 3) {
    const animal = get('SELECT id,primary_name FROM t_animal WHERE id=?', row.animal_id);
    const author = get('SELECT id,nickname,avatar_url FROM t_user WHERE id=?', row.publisher_id);
    const content = [row.age_range, row.vaccine, row.health, row.requirement, row.contact].filter(Boolean).join(' / ');
    return { type, id: row.id, title: `领养：${animal?.primary_name || '档案#' + row.animal_id}`, content, author, created_at: row.created_at };
  }
  const author = get('SELECT id,nickname,avatar_url FROM t_user WHERE id=?', row.author_id);
  if (type === 1) {
    const media = all('SELECT url,cover_url,media_type FROM t_post_media WHERE post_id=? ORDER BY sort LIMIT 9', row.id);
    return { type, id: row.id, title: row.title, content: row.content, author, media, created_at: row.created_at };
  }
  let target = null;
  if (row.object_type === 1) {
    const p = get('SELECT id,title,content FROM t_post WHERE id=?', row.object_id);
    if (p) target = { type: 1, id: p.id, title: p.title || [...p.content].slice(0, 30).join('') };
  } else {
    const a = get('SELECT id,primary_name FROM t_animal WHERE id=?', row.object_id);
    if (a) target = { type: 2, id: a.id, title: a.primary_name };
  }
  return { type, id: row.id, content: row.content, author, target, created_at: row.created_at };
}

r.get('/admin/audits', adminRequired, (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 50, 100);
  const posts = all('SELECT * FROM t_post WHERE audit_status=0 AND status=1 ORDER BY created_at DESC LIMIT ?', limit);
  const comments = all('SELECT * FROM t_comment WHERE audit_status=0 AND status=1 ORDER BY created_at DESC LIMIT ?', limit);
  const adoptions = all('SELECT * FROM t_adoption WHERE audit_status=0 AND status IN (1,2) ORDER BY created_at DESC LIMIT ?', limit);
  const helps = all('SELECT * FROM t_help_request WHERE audit_status=0 AND status IN (1,2) ORDER BY created_at DESC LIMIT ?', limit);
  const list = [...posts.map(p => auditItem(1, p)), ...comments.map(c => auditItem(2, c)), ...adoptions.map(a => auditItem(3, a)), ...helps.map(h => auditItem(4, h))]
    .sort((a, b) => b.created_at - a.created_at).slice(0, limit);
  ok(res, { list, total: posts.length + comments.length + adoptions.length + helps.length });
});

// 审核决定：action 1 通过 / 2 删除
r.post('/admin/audits/decide', adminRequired, (req, res) => {
  const type = Number(req.body?.type), id = Number(req.body?.id), action = Number(req.body?.action);
  const reason = req.body?.reason ? requireStr(req.body.reason, '理由', 200) : null;
  if (![1, 2, 3, 4].includes(type) || !id || ![1, 2].includes(action)) return fail(res, 40001, '参数不合法');
  const table = { 1: 't_post', 2: 't_comment', 3: 't_adoption', 4: 't_help_request' }[type];
  const row = get(`SELECT * FROM ${table} WHERE id=?`, id);
  if (!row) return fail(res, 40001, '内容不存在');
  const online = type >= 3 ? [1, 2].includes(row.status) : row.status === 1;
  // 删除对任何在线内容可用（复核下架）；放行仅限机审待审内容
  if (action === 1 && (row.audit_status !== 0 || !online)) return fail(res, 40003, '该内容已处理');
  if (action === 2 && !online) return fail(res, 40003, '该内容已下架');
  const authorId = type === 3 ? row.publisher_id : type === 4 ? row.user_id : row.author_id;
  tx(() => {
    if (action === 1) {
      run(`UPDATE ${table} SET audit_status=1 WHERE id=?`, id);
      if (type === 3) {
        pushMessage(authorId, 4, 1, null, 3, row.animal_id, '你发布的领养信息已通过审核，现已公开可见');
      } else if (type === 4) {
        pushMessage(authorId, 4, 1, null, 7, id, '你发布的求助已通过审核，已进入待救助专区');
      } else if (type === 2) {
        // 机审拦截时未计数、未发通知，放行时补齐
        const tt = row.object_type === 1 ? 't_post' : 't_animal';
        run(`UPDATE ${tt} SET comment_count=comment_count+1 WHERE id=?`, row.object_id);
        const targetAuthor = row.object_type === 1
          ? get('SELECT author_id FROM t_post WHERE id=?', row.object_id)?.author_id
          : get('SELECT creator_id FROM t_animal WHERE id=?', row.object_id)?.creator_id;
        const nick = get('SELECT nickname FROM t_user WHERE id=?', row.author_id)?.nickname || '邻居';
        pushMessage(targetAuthor, 1, 3, row.author_id, row.object_type, row.object_id, `${nick} 评论了你：${[...row.content].slice(0, 40).join('')}`);
        refreshUserStats(row.author_id);
      } else {
        pushMessage(authorId, 4, 1, null, 1, id, '你发布的内容已通过审核，现已公开可见');
      }
    } else if (type === 1) {
      // 帖子审核拒绝 → 进回收站（7天冷却可恢复），保留拒绝标记，恢复时回待审
      recyclePost(row, reason || '审核未通过', req.admin, true);
    } else {
      // 领养/求助下架用状态 4 已关闭，评论用 0
      run(`UPDATE ${table} SET status=?, audit_status=2 WHERE id=?`, type >= 3 ? 4 : 0, id);
      pushMessage(authorId, 4, 2, null, type === 3 ? 3 : type === 4 ? 7 : type, type === 3 ? row.animal_id : id, `你发布的内容未通过审核${reason ? `：${reason}` : ''}`);
      audit(type, id, 1, action, reason, req.admin);
    }
  });
  ok(res, { decided: true });
});

// ---- 举报工单 ----
function reportTarget(ot, oid) {
  if (ot === 1) {
    const p = get('SELECT id,title,content,status,audit_status FROM t_post WHERE id=?', oid);
    if (!p) return null;
    return { type: 1, id: p.id, title: p.title || [...p.content].slice(0, 40).join(''), status: p.status, audit_status: p.audit_status };
  }
  if (ot === 2) {
    const c = get('SELECT id,content,status,audit_status FROM t_comment WHERE id=?', oid);
    if (!c) return null;
    return { type: 2, id: c.id, title: [...c.content].slice(0, 40).join(''), status: c.status, audit_status: c.audit_status };
  }
  if (ot === 3) {
    const a = get('SELECT id,primary_name,status FROM t_animal WHERE id=?', oid);
    if (!a) return null;
    return { type: 3, id: a.id, title: a.primary_name, status: a.status };
  }
  // 审计 P1-26：领养/求助举报对象
  if (ot === 5) {
    const a = get('SELECT id,animal_id,status,audit_status FROM t_adoption WHERE id=?', oid);
    if (!a) return null;
    const name = get('SELECT primary_name FROM t_animal WHERE id=?', a.animal_id)?.primary_name || `档案#${a.animal_id}`;
    return { type: 5, id: a.id, title: `领养：${name}`, status: a.status, audit_status: a.audit_status };
  }
  if (ot === 6) {
    const h = get('SELECT id,description,urgency,status,audit_status FROM t_help_request WHERE id=?', oid);
    if (!h) return null;
    return { type: 6, id: h.id, title: `求助：${[...h.description].slice(0, 30).join('')}`, status: h.status, audit_status: h.audit_status };
  }
  const u = get('SELECT id,nickname,status FROM t_user WHERE id=? AND is_deleted=0', oid);
  if (!u) return null;
  return { type: 4, id: u.id, title: u.nickname, status: u.status };
}

r.get('/admin/reports', adminRequired, (req, res) => {
  const status = req.query.status === 'all' ? null : Number(req.query.status ?? 0);
  const limit = Math.min(Number(req.query.limit) || 50, 100);
  const rows = status === null
    ? all('SELECT * FROM t_report ORDER BY priority DESC, created_at ASC LIMIT ?', limit)
    : all('SELECT * FROM t_report WHERE status=? ORDER BY priority DESC, created_at ASC LIMIT ?', status, limit);
  const list = rows.map(x => ({
    id: x.id, object_type: x.object_type, object_id: x.object_id,
    reason_type: x.reason_type, reason_label: REASONS[x.reason_type], description: x.description,
    priority: x.priority, status: x.status, result: x.result, created_at: x.created_at, handled_at: x.handled_at,
    reporter: get('SELECT id,nickname FROM t_user WHERE id=?', x.reporter_id),
    handler: x.handler_id ? get('SELECT id,username,real_name FROM t_admin_user WHERE id=?', x.handler_id) : null,
    target: reportTarget(x.object_type, x.object_id),
  }));
  ok(res, { list });
});

// 工单处置：action 1 驳回举报 / 2 删除内容 / 3 封禁用户（仅用户类工单）/ 4 标记处理中
r.post('/admin/reports/:id/handle', adminRequired, (req, res) => {
  const rid = Number(req.params.id);
  const action = Number(req.body?.action);
  const result = req.body?.result ? requireStr(req.body.result, '处理说明', 200) : null;
  const rp = get('SELECT * FROM t_report WHERE id=?', rid);
  if (!rp) return fail(res, 40001, '工单不存在');
  if (rp.status === 2 || rp.status === 3) return fail(res, 40003, '工单已办结');
  if (![1, 2, 3, 4].includes(action)) return fail(res, 40001, '参数不合法');
  if (action === 3 && rp.object_type !== 4) return fail(res, 40001, '仅用户类举报可封禁账号');
  if (action === 3 && req.admin.role < 2) return fail(res, 40301, '封禁账号需运营主管及以上权限');

  tx(() => {
    if (action === 4) {
      run('UPDATE t_report SET status=1, handler_id=? WHERE id=?', req.admin.id, rid);
      return;
    }
    if (action === 2) {
      if (rp.object_type === 1) {
        // 被举报帖子核实违规 → 进回收站（7天冷却可恢复）
        const post = get('SELECT * FROM t_post WHERE id=?', rp.object_id);
        if (post && post.status === 1) recyclePost(post, result || '举报核实违规', req.admin);
      } else if (rp.object_type === 2) {
        run('UPDATE t_comment SET status=0, audit_status=2 WHERE id=?', rp.object_id);
        const authorId = get('SELECT author_id FROM t_comment WHERE id=?', rp.object_id)?.author_id;
        if (authorId) pushMessage(authorId, 4, 2, null, 2, rp.object_id, `你的内容因被举报核实违规已下架${result ? `：${result}` : ''}`);
        audit(2, rp.object_id, 2, 2, result, req.admin);
      } else if (rp.object_type === 3) {
        run('UPDATE t_animal SET status=4 WHERE id=?', rp.object_id);
        const authorId = get('SELECT creator_id FROM t_animal WHERE id=?', rp.object_id)?.creator_id;
        if (authorId) pushMessage(authorId, 4, 2, null, 3, rp.object_id, `你的内容因被举报核实违规已下架${result ? `：${result}` : ''}`);
        audit(3, rp.object_id, 2, 2, result, req.admin);
      } else if (rp.object_type === 5) {
        // 审计 P1-26：领养举报核实违规 → 关闭下架
        run('UPDATE t_adoption SET status=4, updated_at=? WHERE id=?', now(), rp.object_id);
        const authorId = get('SELECT publisher_id FROM t_adoption WHERE id=?', rp.object_id)?.publisher_id;
        if (authorId) pushMessage(authorId, 4, 2, null, 5, rp.object_id, `你的领养信息因被举报核实违规已下架${result ? `：${result}` : ''}`);
        audit(5, rp.object_id, 2, 2, result, req.admin);
      } else if (rp.object_type === 6) {
        run('UPDATE t_help_request SET status=4, updated_at=? WHERE id=?', now(), rp.object_id);
        const authorId = get('SELECT user_id FROM t_help_request WHERE id=?', rp.object_id)?.user_id;
        if (authorId) pushMessage(authorId, 4, 2, null, 6, rp.object_id, `你的求助因被举报核实违规已下架${result ? `：${result}` : ''}`);
        audit(6, rp.object_id, 2, 2, result, req.admin);
      } else return; // 用户类工单用封禁处置
    }
    if (action === 3) {
      run('UPDATE t_user SET status=3, updated_at=? WHERE id=?', now(), rp.object_id);
      pushMessage(rp.object_id, 4, 3, null, 4, rp.object_id, `你的账号因违规已被封禁${result ? `：${result}` : ''}`);
      audit(4, rp.object_id, 2, 3, result, req.admin);
    }
    run('UPDATE t_report SET status=?, handler_id=?, result=?, handled_at=? WHERE id=?',
      action === 1 ? 3 : 2, req.admin.id, result || (action === 1 ? '举报不成立' : '已处置'), now(), rid);
    pushMessage(rp.reporter_id, 4, 5, null, rp.object_type, rp.object_id,
      action === 1 ? '你举报的内容经核实未发现违规，感谢监督' : '你举报的内容已处理完毕，感谢监督');
    audit(5, rid, 2, action, result, req.admin);
  });
  ok(res, { handled: true });
});

// ---- 用户管理（运营主管及以上）----
r.get('/admin/users', adminRequired, adminRole(2), (req, res) => {
  const kw = String(req.query.keyword || '').trim();
  const status = req.query.status !== undefined && req.query.status !== '' ? Number(req.query.status) : null;
  const limit = Math.min(Number(req.query.limit) || 30, 100);
  const offset = Number(req.query.offset) || 0;
  const cond = [], params = [];
  // 默认只看未删除账号；include_deleted=1 时查看全部（含已删除，便于恢复）
  if (req.query.include_deleted !== '1') cond.push('is_deleted=0');
  if (kw) { cond.push('(nickname LIKE ? OR user_no LIKE ? OR phone LIKE ?)'); params.push(`%${kw}%`, `%${kw}%`, `%${kw}%`); }
  if (status !== null) { cond.push('status=?'); params.push(status); }
  if (!cond.length) cond.push('1=1');
  const where = cond.join(' AND ');
  const rows = all(`SELECT * FROM t_user WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  const total = get(`SELECT COUNT(*) c FROM t_user WHERE ${where}`, ...params).c;
  ok(res, {
    total,
    list: rows.map(u => ({
      id: u.id, user_no: u.user_no, nickname: u.nickname, avatar_url: u.avatar_url, phone: u.phone,
      gender: u.gender, birth_date: u.birth_date, birth_year: u.birth_year, signature: u.signature,
      cloud_uid: u.cloud_uid, status: u.status, status_label: USER_STATUS[u.status], teen_mode: u.teen_mode,
      risk_flag: u.risk_flag, is_deleted: u.is_deleted,
      created_at: u.created_at, last_login_at: u.last_login_at, last_active_at: u.last_active_at,
    })),
  });
});

// 用户全量信息（运营主管及以上）：账号资料 + 设置 + 统计 + 内容量
function adminUserDetail(uid) {
  const u = get('SELECT * FROM t_user WHERE id=?', uid);
  if (!u) return null;
  const setting = get('SELECT * FROM t_user_setting WHERE user_id=?', uid) || {};
  const stats = get('SELECT * FROM t_user_stats WHERE user_id=?', uid) || {};
  return {
    ...u,
    status_label: USER_STATUS[u.status],
    age: exactAge(u.birth_date, u.birth_year),
    setting: {
      push_like: setting.push_like ?? 1, push_comment: setting.push_comment ?? 1,
      push_follow: setting.push_follow ?? 1, push_system: setting.push_system ?? 1,
      personalized_rec: setting.personalized_rec ?? 1, searchable_by_no: setting.searchable_by_no ?? 1,
      follow_list_visibility: setting.follow_list_visibility ?? 1,
    },
    stats: {
      post_count: stats.post_count || 0, record_count: stats.record_count || 0,
      like_received: stats.like_received || 0, comment_count: stats.comment_count || 0,
      location_count: stats.location_count || 0,
      following: get('SELECT COUNT(*) c FROM t_follow WHERE follower_id=?', uid).c,
      followers: get('SELECT COUNT(*) c FROM t_follow WHERE target_type=1 AND target_id=?', uid).c,
      animals: get('SELECT COUNT(*) c FROM t_animal WHERE creator_id=?', uid).c,
      adoptions: get('SELECT COUNT(*) c FROM t_adoption WHERE publisher_id=?', uid).c,
    },
  };
}

r.get('/admin/users/:id', adminRequired, adminRole(2), (req, res) => {
  const detail = adminUserDetail(Number(req.params.id));
  if (!detail) return fail(res, 40001, '用户不存在');
  ok(res, detail);
});

// 一键修改：可改账号全部业务字段 + 推送/隐私设置（单次提交，全部校验后事务落库）
r.patch('/admin/users/:id', adminRequired, adminRole(2), (req, res) => {
  const uid = Number(req.params.id);
  const b = req.body || {};
  const u = get('SELECT * FROM t_user WHERE id=?', uid);
  if (!u) return fail(res, 40001, '用户不存在');
  const sets = [], params = [], changed = [];
  const push = (col, val, label) => { sets.push(`${col}=?`); params.push(val); changed.push(label); };

  if (b.nickname !== undefined) {
    const v = requireStr(b.nickname, '昵称', 20, 2);
    if (v !== u.nickname) push('nickname', v, '昵称');
  }
  if (b.gender !== undefined) {
    const v = Number(b.gender);
    if (![1, 2, 3].includes(v)) return fail(res, 40001, '性别取值不合法（1男/2女/3保密）');
    if (v !== u.gender) push('gender', v, '性别');
  }
  if (b.birth_date !== undefined) {
    const s = String(b.birth_date || '');
    if (!s) { // 清空出生日期
      if (u.birth_date || u.birth_year) { sets.push('birth_date=NULL', 'birth_year=NULL', 'teen_mode=0'); changed.push('出生日期'); }
    } else {
      const p = parseBirthDate(s);
      if (p.error) return fail(res, 40001, p.error);
      if (p.date !== u.birth_date) { push('birth_date', p.date, '出生日期'); push('birth_year', p.year, '出生年份'); push('teen_mode', p.teen, '青少年模式'); }
    }
  }
  if (b.signature !== undefined) {
    if (strLen(b.signature) > 60) return fail(res, 40002, '个性签名上限60字');
    if (b.signature !== u.signature) push('signature', b.signature, '个性签名');
  }
  if (b.avatar_url !== undefined) {
    const v = String(b.avatar_url || '').slice(0, 255);
    if (v !== (u.avatar_url || '')) push('avatar_url', v || null, '头像');
  }
  if (b.phone !== undefined) {
    const v = String(b.phone || '').trim();
    if (!/^1\d{10}$/.test(v)) return fail(res, 40001, '手机号格式错误');
    if (v !== u.phone) {
      if (get('SELECT 1 FROM t_user WHERE phone=? AND id<>?', v, uid)) return fail(res, 40003, '该手机号已被其他账号占用');
      push('phone', v, '手机号'); push('phone_hash', phoneHash(v), '手机号索引');
    }
  }
  if (b.status !== undefined) {
    const v = Number(b.status);
    if (![0, 1, 2, 3, 4, 5].includes(v)) return fail(res, 40001, '状态取值不合法');
    if (v !== u.status) push('status', v, '账号状态');
  }
  if (b.teen_mode !== undefined) {
    const v = b.teen_mode ? 1 : 0;
    if (v !== u.teen_mode) push('teen_mode', v, '青少年模式');
  }
  if (b.risk_flag !== undefined) {
    const v = b.risk_flag ? 1 : 0;
    if (v !== u.risk_flag) push('risk_flag', v, '风险标记');
  }
  if (b.default_visibility !== undefined) {
    const v = Number(b.default_visibility);
    if (![1, 2, 3].includes(v)) return fail(res, 40001, '可见范围取值不合法');
    if (v !== u.default_visibility) push('default_visibility', v, '默认可见范围');
  }
  if (b.default_location_show !== undefined) {
    const v = b.default_location_show ? 1 : 0;
    if (v !== u.default_location_show) push('default_location_show', v, '默认位置展示');
  }
  if (b.is_deleted !== undefined) {
    const v = b.is_deleted ? 1 : 0;
    if (v !== u.is_deleted) push('is_deleted', v, v ? '删除账号' : '恢复账号');
  }
  // 设置项（t_user_setting）
  const sSets = [], sParams = [];
  for (const k of ['push_like', 'push_comment', 'push_follow', 'push_system', 'personalized_rec', 'searchable_by_no']) {
    if (b[k] !== undefined) { sSets.push(`${k}=?`); sParams.push(b[k] ? 1 : 0); changed.push(k); }
  }
  if (b.follow_list_visibility !== undefined) {
    const v = Number(b.follow_list_visibility);
    if (![1, 2, 3].includes(v)) return fail(res, 40001, '关注/粉丝列表可见范围取值不合法');
    sSets.push('follow_list_visibility=?'); sParams.push(v); changed.push('关注/粉丝列表可见范围');
  }
  if (!sets.length && !sSets.length) return fail(res, 40001, '没有需要修改的字段');

  const reason = b.reason ? requireStr(b.reason, '修改理由', 200) : null;
  tx(() => {
    if (sets.length) {
      sets.push('updated_at=?'); params.push(now());
      run(`UPDATE t_user SET ${sets.join(',')} WHERE id=?`, ...params, uid);
    }
    if (sSets.length) {
      run('INSERT OR IGNORE INTO t_user_setting(user_id,updated_at) VALUES(?,?)', uid, now());
      sSets.push('updated_at=?'); sParams.push(now());
      run(`UPDATE t_user_setting SET ${sSets.join(',')} WHERE user_id=?`, ...sParams, uid);
    }
    audit(4, uid, 2, 5, `${changed.join('、')}${reason ? `（${reason}）` : ''}`, req.admin);
    // 状态变化通知用户（其他资料修改不打扰）
    if (b.status !== undefined && Number(b.status) !== u.status) {
      const st = Number(b.status);
      pushMessage(uid, 4, 3, null, 4, uid, st === 0 ? '你的账号已恢复正常使用' : `你的账号状态已调整为「${USER_STATUS[st]}」${reason ? `：${reason}` : ''}`);
    }
  });
  ok(res, { changed, user: adminUserDetail(uid) });
});

// 账号处置：status 0 恢复正常 / 1 限制发布 / 2 禁言 / 3 封禁
r.post('/admin/users/:id/status', adminRequired, adminRole(2), (req, res) => {
  const uid = Number(req.params.id);
  const status = Number(req.body?.status);
  const reason = req.body?.reason ? requireStr(req.body.reason, '理由', 200) : null;
  if (![0, 1, 2, 3].includes(status)) return fail(res, 40001, '参数不合法');
  const u = get('SELECT * FROM t_user WHERE id=? AND is_deleted=0', uid);
  if (!u) return fail(res, 40001, '用户不存在');
  if (u.status === status) return fail(res, 40003, '状态未变化');
  tx(() => {
    run('UPDATE t_user SET status=?, updated_at=? WHERE id=?', status, now(), uid);
    audit(4, uid, 2, status, reason, req.admin);
    pushMessage(uid, 4, 3, null, 4, uid, status === 0
      ? '你的账号已恢复正常使用'
      : `你的账号已被${USER_STATUS[status]}${reason ? `：${reason}` : ''}`);
  });
  ok(res, { status });
});

// ---- 帖子全景管理：任意帖子可查、可改、可删 ----
r.get('/admin/posts', adminRequired, (req, res) => {
  const kw = String(req.query.keyword || '').trim();
  const authorId = Number(req.query.author_id) || 0;
  const status = req.query.status !== undefined && req.query.status !== '' ? Number(req.query.status) : null;
  const audit = req.query.audit !== undefined && req.query.audit !== '' ? Number(req.query.audit) : null;
  const limit = Math.min(Number(req.query.limit) || 30, 100);
  const offset = Number(req.query.offset) || 0;
  const cond = [], params = [];
  if (kw) { cond.push('(title LIKE ? OR content LIKE ?)'); params.push(`%${kw}%`, `%${kw}%`); }
  if (authorId) { cond.push('author_id=?'); params.push(authorId); }
  if (status !== null) { cond.push('status=?'); params.push(status); }
  if (audit !== null) { cond.push('audit_status=?'); params.push(audit); }
  const where = cond.length ? cond.join(' AND ') : '1=1';
  const rows = all(`SELECT * FROM t_post WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  const total = get(`SELECT COUNT(*) c FROM t_post WHERE ${where}`, ...params).c;
  ok(res, {
    total,
    list: rows.map(p => ({
      id: p.id, type: p.type, title: p.title, content: [...p.content].slice(0, 80).join(''),
      author: get('SELECT id,nickname FROM t_user WHERE id=?', p.author_id),
      animal_id: p.animal_id, visibility: p.visibility, status: p.status, audit_status: p.audit_status,
      like_count: p.like_count, comment_count: p.comment_count, publish_at: p.publish_at, created_at: p.created_at,
    })),
  });
});

// ---- 帖子回收站：7天冷却，期内可恢复，期满自动彻底清除 ----
// 注意：静态路径 recycle 必须先于 /admin/posts/:id 注册，否则被当作帖子 id
r.get('/admin/posts/recycle', adminRequired, (req, res) => {
  const rows = all('SELECT * FROM t_post WHERE status=3 AND deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 200');
  const deadline = RECYCLE_DAYS * 86400_000;
  ok(res, {
    recycle_days: RECYCLE_DAYS,
    total: rows.length,
    list: rows.map(p => ({
      id: p.id, type: p.type, title: p.title, content: [...p.content].slice(0, 80).join(''),
      author: get('SELECT id,nickname FROM t_user WHERE id=?', p.author_id),
      animal_id: p.animal_id, like_count: p.like_count, comment_count: p.comment_count,
      audit_status: p.audit_status, deleted_at: p.deleted_at, created_at: p.created_at,
      remain_ms: Math.max(0, p.deleted_at + deadline - now()),
      remain_days: Math.max(0, Math.ceil((p.deleted_at + deadline - now()) / 86400_000)),
    })),
  });
});

r.get('/admin/posts/:id', adminRequired, (req, res) => {
  const p = get('SELECT * FROM t_post WHERE id=?', Number(req.params.id));
  if (!p) return fail(res, 40001, '帖子不存在');
  ok(res, {
    ...p,
    author: get('SELECT id,nickname,avatar_url FROM t_user WHERE id=?', p.author_id),
    media: all('SELECT * FROM t_post_media WHERE post_id=? ORDER BY sort', p.id),
    tags: all('SELECT t.id,t.name FROM t_tag t JOIN t_post_tag pt ON pt.tag_id=t.id WHERE pt.post_id=?', p.id),
  });
});

// 管理员编辑任意帖子：内容/标题/可见范围/位置展示/审核状态/上下架
r.patch('/admin/posts/:id', adminRequired, (req, res) => {
  const p = get('SELECT * FROM t_post WHERE id=?', Number(req.params.id));
  if (!p) return fail(res, 40001, '帖子不存在');
  const b = req.body || {};
  const sets = [], params = [], changed = [];
  const push = (col, val, label) => { sets.push(`${col}=?`); params.push(val); changed.push(label); };
  if (b.title !== undefined) push('title', b.title ? requireStr(b.title, '标题', 30) : null, '标题');
  if (b.content !== undefined) push('content', requireStr(b.content, '正文', 1000), '正文');
  if (b.visibility !== undefined) {
    const v = Number(b.visibility);
    if (![1, 2, 3].includes(v)) return fail(res, 40001, '可见范围取值不合法');
    push('visibility', v, '可见范围'); push('rating_visible', v === 3 ? 1 : 0, '评分可见');
    run('UPDATE t_rating SET visible=? WHERE post_id=?', v === 3 ? 1 : 0, p.id);
  }
  if (b.location_show !== undefined) push('location_show', b.location_show ? 1 : 0, '位置展示');
  if (b.audit_status !== undefined) {
    const v = Number(b.audit_status);
    if (![0, 1, 2].includes(v)) return fail(res, 40001, '审核状态取值不合法');
    push('audit_status', v, '审核状态');
  }
  if (b.status !== undefined) {
    const v = Number(b.status);
    if (![0, 1, 3].includes(v)) return fail(res, 40001, '帖子状态取值不合法（0下架/1正常/3删除）');
    push('status', v, '帖子状态');
    // 删除进回收站记时间戳；从删除态改回展示则清时间戳（视为恢复）
    if (v === 3 && p.status !== 3) push('deleted_at', now(), '删除时间');
    if (v !== 3 && p.status === 3) push('deleted_at', null, '删除时间');
  }
  if (!sets.length) return fail(res, 40001, '没有需要修改的字段');
  const reason = b.reason ? requireStr(b.reason, '理由', 200) : null;
  tx(() => {
    sets.push('updated_at=?'); params.push(now());
    run(`UPDATE t_post SET ${sets.join(',')} WHERE id=?`, ...params, p.id);
    audit(1, p.id, 2, 5, `${changed.join('、')}${reason ? `（${reason}）` : ''}`, req.admin);
    if (b.status !== undefined && Number(b.status) !== p.status) {
      pushMessage(p.author_id, 4, 2, null, 1, p.id, Number(b.status) === 1 ? '你的帖子已恢复展示' : '你的帖子已被管理员调整展示状态');
    }
  });
  if (p.animal_id) { recomputeAnimalRating(p.animal_id); recomputeAnimalCounts(p.animal_id); refreshTemperHealth(p.animal_id); }
  refreshUserStats(p.author_id);
  ok(res, { changed, post: get('SELECT * FROM t_post WHERE id=?', p.id) });
});

// 删除帖子 → 进回收站（7天冷却期内可恢复，期满系统自动彻底清除）
r.delete('/admin/posts/:id', adminRequired, (req, res) => {
  const p = get('SELECT * FROM t_post WHERE id=? AND status!=3', Number(req.params.id));
  if (!p) return fail(res, 40001, '帖子不存在');
  const reason = req.body?.reason ? requireStr(req.body.reason, '理由', 200) : null;
  recyclePost(p, reason, req.admin);
  ok(res, { deleted: true, recycle_days: RECYCLE_DAYS });
});

// 恢复帖子：回到正常展示（审核曾拒绝的回到待审核），评分/共标/点赞/收藏原样保留
r.post('/admin/posts/:id/restore', adminRequired, (req, res) => {
  const p = get('SELECT * FROM t_post WHERE id=? AND status=3', Number(req.params.id));
  if (!p) return fail(res, 40001, '帖子不在回收站');
  const reason = req.body?.reason ? requireStr(req.body.reason, '理由', 200) : null;
  restorePost(p, reason, req.admin);
  ok(res, { restored: true });
});

// 彻底删除：立即清除帖子及全部关联，不可恢复（不等7天冷却）
r.delete('/admin/posts/:id/purge', adminRequired, (req, res) => {
  const p = get('SELECT * FROM t_post WHERE id=?', Number(req.params.id));
  if (!p) return fail(res, 40001, '帖子不存在');
  const reason = req.body?.reason ? requireStr(req.body.reason, '理由', 200) : null;
  purgePost(p, reason || '管理员彻底删除', req.admin.id);
  ok(res, { purged: true });
});

// ---- 评论管理 ----
r.get('/admin/comments', adminRequired, (req, res) => {
  const kw = String(req.query.keyword || '').trim();
  const authorId = Number(req.query.author_id) || 0;
  const limit = Math.min(Number(req.query.limit) || 30, 100);
  const offset = Number(req.query.offset) || 0;
  const cond = ['status=1'], params = [];
  if (kw) { cond.push('content LIKE ?'); params.push(`%${kw}%`); }
  if (authorId) { cond.push('author_id=?'); params.push(authorId); }
  const where = cond.join(' AND ');
  const rows = all(`SELECT * FROM t_comment WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  ok(res, {
    total: get(`SELECT COUNT(*) c FROM t_comment WHERE ${where}`, ...params).c,
    list: rows.map(c => ({
      ...c,
      author: get('SELECT id,nickname FROM t_user WHERE id=?', c.author_id),
      target: c.object_type === 1
        ? get('SELECT id,title FROM t_post WHERE id=?', c.object_id)
        : get('SELECT id,primary_name FROM t_animal WHERE id=?', c.object_id),
    })),
  });
});

r.delete('/admin/comments/:id', adminRequired, (req, res) => {
  const c = get('SELECT * FROM t_comment WHERE id=? AND status=1', Number(req.params.id));
  if (!c) return fail(res, 40001, '评论不存在');
  const reason = req.body?.reason ? requireStr(req.body.reason, '理由', 200) : null;
  const removed = get('SELECT COUNT(*) c FROM t_comment WHERE (id=? OR root_id=?) AND status=1 AND audit_status=1', c.id, c.id).c;
  tx(() => {
    run('UPDATE t_comment SET status=3 WHERE id=? OR root_id=?', c.id, c.id);
    const tt = c.object_type === 1 ? 't_post' : 't_animal';
    run(`UPDATE ${tt} SET comment_count=MAX(0,comment_count-?) WHERE id=?`, removed, c.object_id);
    audit(2, c.id, 2, 2, reason || '管理员删除', req.admin);
    pushMessage(c.author_id, 4, 2, null, 3, c.id, `你的评论已被管理员删除${reason ? `：${reason}` : ''}`);
  });
  refreshUserStats(c.author_id);
  ok(res, { deleted: true });
});

// ---- 领养/求助治理（审计 P1-26：全状态可检索、可下架）----
const ADOPTION_STATUS_LABEL = { 1: '待领养', 2: '沟通中', 3: '已领养', 4: '已关闭' };
const HELP_STATUS_LABEL = { 1: '待救助', 2: '救助中', 3: '已解决', 4: '已关闭' };
const AUDIT_LABEL = { 0: '待审核', 1: '已过审', 2: '审核未通过' };

r.get('/admin/adoptions', adminRequired, (req, res) => {
  const kw = String(req.query.keyword || '').trim();
  const status = req.query.status !== undefined && req.query.status !== '' ? Number(req.query.status) : null;
  const audit = req.query.audit !== undefined && req.query.audit !== '' ? Number(req.query.audit) : null;
  const limit = Math.min(Number(req.query.limit) || 20, 100);
  const offset = Number(req.query.offset) || 0;
  const cond = [], params = [];
  if (status !== null) { cond.push('a.status=?'); params.push(status); }
  if (audit !== null) { cond.push('a.audit_status=?'); params.push(audit); }
  if (kw) { cond.push('(a.requirement LIKE ? OR a.contact LIKE ? OR an.primary_name LIKE ?)'); params.push(`%${kw}%`, `%${kw}%`, `%${kw}%`); }
  const where = cond.length ? cond.join(' AND ') : '1=1';
  const join = 'FROM t_adoption a LEFT JOIN t_animal an ON an.id=a.animal_id';
  const rows = all(`SELECT a.*, an.primary_name animal_name ${join} WHERE ${where} ORDER BY a.created_at DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  ok(res, {
    total: get(`SELECT COUNT(*) c ${join} WHERE ${where}`, ...params).c,
    list: rows.map(a => ({
      id: a.id, animal_id: a.animal_id, animal_name: a.animal_name,
      status: a.status, status_label: ADOPTION_STATUS_LABEL[a.status],
      audit_status: a.audit_status, audit_label: AUDIT_LABEL[a.audit_status],
      requirement: a.requirement, contact: a.contact, contact_type: a.contact_type,
      gender: a.gender, age_range: a.age_range, same_city: a.same_city,
      publisher: get('SELECT id,nickname FROM t_user WHERE id=?', a.publisher_id),
      created_at: a.created_at, updated_at: a.updated_at, expire_at: a.expire_at,
    })),
  });
});

// 下架领养（status→4 已关闭），通知发布者
r.post('/admin/adoptions/:id/takedown', adminRequired, (req, res) => {
  const id = Number(req.params.id);
  const a = get('SELECT * FROM t_adoption WHERE id=?', id);
  if (!a) return fail(res, 40001, '领养信息不存在');
  if (a.status === 4) return fail(res, 40003, '该领养信息已关闭');
  const reason = req.body?.reason ? requireStr(req.body.reason, '理由', 200) : null;
  tx(() => {
    run('UPDATE t_adoption SET status=4, updated_at=? WHERE id=?', now(), id);
    pushMessage(a.publisher_id, 4, 2, null, 5, id, `你的领养信息已被管理员下架${reason ? `：${reason}` : ''}`);
    audit(5, id, 2, 2, reason || '管理员下架', req.admin);
    run(`UPDATE t_report SET status=2, handler_id=?, result=?, handled_at=? WHERE object_type=5 AND object_id=? AND status IN (0,1)`,
      req.admin.id, reason || '管理员下架', now(), id);
  });
  ok(res, { taken_down: true });
});

r.get('/admin/helps', adminRequired, (req, res) => {
  const kw = String(req.query.keyword || '').trim();
  const status = req.query.status !== undefined && req.query.status !== '' ? Number(req.query.status) : null;
  const audit = req.query.audit !== undefined && req.query.audit !== '' ? Number(req.query.audit) : null;
  const limit = Math.min(Number(req.query.limit) || 20, 100);
  const offset = Number(req.query.offset) || 0;
  const cond = [], params = [];
  if (status !== null) { cond.push('status=?'); params.push(status); }
  if (audit !== null) { cond.push('audit_status=?'); params.push(audit); }
  if (kw) { cond.push('(description LIKE ? OR address LIKE ? OR contact LIKE ?)'); params.push(`%${kw}%`, `%${kw}%`, `%${kw}%`); }
  const where = cond.length ? cond.join(' AND ') : '1=1';
  const rows = all(`SELECT * FROM t_help_request WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  ok(res, {
    total: get(`SELECT COUNT(*) c FROM t_help_request WHERE ${where}`, ...params).c,
    list: rows.map(h => ({
      id: h.id, urgency: h.urgency, description: h.description, address: h.address, contact: h.contact,
      status: h.status, status_label: HELP_STATUS_LABEL[h.status],
      audit_status: h.audit_status, audit_label: AUDIT_LABEL[h.audit_status],
      claimed_by: h.claimed_by ? get('SELECT id,nickname FROM t_user WHERE id=?', h.claimed_by) : null,
      user: get('SELECT id,nickname FROM t_user WHERE id=?', h.user_id),
      created_at: h.created_at, updated_at: h.updated_at,
    })),
  });
});

r.post('/admin/helps/:id/takedown', adminRequired, (req, res) => {
  const id = Number(req.params.id);
  const h = get('SELECT * FROM t_help_request WHERE id=?', id);
  if (!h) return fail(res, 40001, '求助不存在');
  if (h.status === 4) return fail(res, 40003, '该求助已关闭');
  const reason = req.body?.reason ? requireStr(req.body.reason, '理由', 200) : null;
  tx(() => {
    run('UPDATE t_help_request SET status=4, updated_at=? WHERE id=?', now(), id);
    pushMessage(h.user_id, 4, 2, null, 6, id, `你的求助已被管理员下架${reason ? `：${reason}` : ''}`);
    audit(6, id, 2, 2, reason || '管理员下架', req.admin);
    run(`UPDATE t_report SET status=2, handler_id=?, result=?, handled_at=? WHERE object_type=6 AND object_id=? AND status IN (0,1)`,
      req.admin.id, reason || '管理员下架', now(), id);
  });
  ok(res, { taken_down: true });
});

// ---- 动物档案全景管理 ----
r.get('/admin/animals', adminRequired, (req, res) => {
  const kw = String(req.query.keyword || '').trim();
  const creatorId = Number(req.query.creator_id) || 0;
  const status = req.query.status !== undefined && req.query.status !== '' ? Number(req.query.status) : null;
  const limit = Math.min(Number(req.query.limit) || 30, 100);
  const offset = Number(req.query.offset) || 0;
  const cond = [], params = [];
  if (kw) { cond.push('(primary_name LIKE ? OR animal_no LIKE ?)'); params.push(`%${kw}%`, `%${kw}%`); }
  if (creatorId) { cond.push('creator_id=?'); params.push(creatorId); }
  if (status !== null) { cond.push('status=?'); params.push(status); }
  const where = cond.length ? cond.join(' AND ') : '1=1';
  const rows = all(`SELECT * FROM t_animal WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  ok(res, {
    total: get(`SELECT COUNT(*) c FROM t_animal WHERE ${where}`, ...params).c,
    list: rows.map(a => ({
      id: a.id, animal_no: a.animal_no, primary_name: a.primary_name, category: a.category, cover_url: a.cover_url,
      lifecycle: a.lifecycle, status: a.status, merged_to: a.merged_to, rating_avg: a.rating_avg,
      post_count: a.post_count, creator: get('SELECT id,nickname FROM t_user WHERE id=?', a.creator_id),
      created_at: a.created_at,
    })),
  });
});

r.get('/admin/animals/:id', adminRequired, (req, res) => {
  const a = get('SELECT * FROM t_animal WHERE id=?', Number(req.params.id));
  if (!a) return fail(res, 40001, '档案不存在');
  ok(res, {
    ...a,
    creator: get('SELECT id,nickname FROM t_user WHERE id=?', a.creator_id),
    aliases: all('SELECT * FROM t_animal_name WHERE animal_id=?', a.id),
  });
});

// 管理员建档（creator 记为操作归属用户，缺省归 admin 关联的 1 号用户不存在时取首个用户）
r.post('/admin/animals', adminRequired, (req, res) => {
  const b = req.body || {};
  const name = requireStr(b.primary_name, '档案名称', 20);
  const category = Number(b.category);
  if (!category) return fail(res, 40001, '请选择类别');
  const creatorId = Number(b.creator_id) || get('SELECT id FROM t_user WHERE is_deleted=0 ORDER BY id LIMIT 1')?.id;
  if (!creatorId || !get('SELECT 1 FROM t_user WHERE id=?', creatorId)) return fail(res, 40001, '归属用户不存在');
  const cover = b.cover_url ? String(b.cover_url).slice(0, 255) : '';
  const locId = Number(b.location_id) || null;
  if (locId && !get('SELECT 1 FROM t_location WHERE id=?', locId)) return fail(res, 40001, '位置不存在');
  const info = run(`INSERT INTO t_animal(animal_no,category,custom_species,primary_name,cover_url,location_id,creator_id,
    first_record_at,last_record_at,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,1,?,?)`,
    genNo(), category, b.custom_species ? requireStr(b.custom_species, '物种', 20) : null, name, cover, locId, creatorId, now(), now(), now(), now());
  const aid = Number(info.lastInsertRowid);
  run('INSERT INTO t_animal_name(animal_id,name,user_id,is_primary,created_at) VALUES(?,?,?,1,?)', aid, name, creatorId, now());
  audit(3, aid, 2, 1, '管理员建档', req.admin);
  ok(res, { id: aid });
});

r.patch('/admin/animals/:id', adminRequired, (req, res) => {
  const a = get('SELECT * FROM t_animal WHERE id=?', Number(req.params.id));
  if (!a) return fail(res, 40001, '档案不存在');
  const b = req.body || {};
  const sets = [], params = [], changed = [];
  const push = (col, val, label) => { sets.push(`${col}=?`); params.push(val); changed.push(label); };
  if (b.primary_name !== undefined) {
    const v = requireStr(b.primary_name, '档案名称', 20);
    push('primary_name', v, '名称');
    run('UPDATE t_animal_name SET name=? WHERE animal_id=? AND is_primary=1', v, a.id);
  }
  if (b.category !== undefined && Number(b.category)) push('category', Number(b.category), '类别');
  if (b.custom_species !== undefined) push('custom_species', b.custom_species ? requireStr(b.custom_species, '物种', 20) : null, '物种');
  if (b.cover_url !== undefined) push('cover_url', String(b.cover_url || '').slice(0, 255), '封面');
  if (b.lifecycle !== undefined) {
    const v = Number(b.lifecycle);
    if (![1, 2, 3, 4, 5].includes(v)) return fail(res, 40001, '生命状态取值不合法');
    push('lifecycle', v, '生命状态');
  }
  if (b.is_neutered !== undefined) push('is_neutered', b.is_neutered ? 1 : 0, '绝育状态');
  if (b.dominant_temper !== undefined) push('dominant_temper', Number(b.dominant_temper), '亲人性');
  if (b.current_health !== undefined) push('current_health', Number(b.current_health), '健康度');
  if (b.location_id !== undefined) {
    const lid = Number(b.location_id) || null;
    if (lid && !get('SELECT 1 FROM t_location WHERE id=?', lid)) return fail(res, 40001, '位置不存在');
    push('location_id', lid, '常出没位置');
  }
  if (b.sensitive_level !== undefined) push('sensitive_level', Number(b.sensitive_level) ? 1 : 0, '敏感物种');
  if (b.status !== undefined) {
    const v = Number(b.status);
    if (![0, 1, 2, 3, 4].includes(v)) return fail(res, 40001, '档案状态取值不合法');
    push('status', v, '档案状态');
  }
  if (!sets.length) return fail(res, 40001, '没有需要修改的字段');
  const reason = b.reason ? requireStr(b.reason, '理由', 200) : null;
  sets.push('updated_at=?'); params.push(now());
  run(`UPDATE t_animal SET ${sets.join(',')} WHERE id=?`, ...params, a.id);
  audit(3, a.id, 2, 5, `${changed.join('、')}${reason ? `（${reason}）` : ''}`, req.admin);
  recomputeAnimalCounts(a.id);
  ok(res, { changed, animal: get('SELECT * FROM t_animal WHERE id=?', a.id) });
});

// 删除档案：软删除（status=4 封禁下架），保留历史数据可恢复
r.delete('/admin/animals/:id', adminRequired, (req, res) => {
  const a = get('SELECT * FROM t_animal WHERE id=?', Number(req.params.id));
  if (!a) return fail(res, 40001, '档案不存在');
  const reason = req.body?.reason ? requireStr(req.body.reason, '理由', 200) : null;
  run('UPDATE t_animal SET status=4, updated_at=? WHERE id=?', now(), a.id);
  audit(3, a.id, 2, 2, reason || '管理员下架档案', req.admin);
  if (a.creator_id) pushMessage(a.creator_id, 4, 2, null, 2, a.id, `你创建的档案「${a.primary_name}」已被管理员下架${reason ? `：${reason}` : ''}`);
  ok(res, { deleted: true });
});

// ---- 用户关系管理：关注/粉丝列表查看与增删 ----
function adminUserBrief(uid) {
  const u = get('SELECT id,user_no,nickname,avatar_url,status FROM t_user WHERE id=?', uid);
  return u ? { ...u, status_label: USER_STATUS[u.status] } : null;
}
r.get('/admin/users/:id/follows', adminRequired, adminRole(2), (req, res) => {
  const uid = Number(req.params.id);
  if (!get('SELECT 1 FROM t_user WHERE id=?', uid)) return fail(res, 40001, '用户不存在');
  const following = all('SELECT * FROM t_follow WHERE follower_id=? AND target_type=1 ORDER BY created_at DESC LIMIT 500', uid)
    .map(f => ({ ...adminUserBrief(f.target_id), is_mutual: f.is_mutual, followed_at: f.created_at })).filter(x => x.id);
  const followers = all('SELECT * FROM t_follow WHERE target_type=1 AND target_id=? ORDER BY created_at DESC LIMIT 500', uid)
    .map(f => ({ ...adminUserBrief(f.follower_id), is_mutual: f.is_mutual, followed_at: f.created_at })).filter(x => x.id);
  const animals = all(`SELECT a.id,a.primary_name,a.cover_url,f.created_at FROM t_follow f JOIN t_animal a ON a.id=f.target_id
    WHERE f.follower_id=? AND f.target_type=2 ORDER BY f.created_at DESC LIMIT 200`, uid);
  ok(res, { following, followers, animals });
});

// 管理员代建关注关系（target_id 关注对象）
r.post('/admin/users/:id/follows', adminRequired, adminRole(2), (req, res) => {
  const uid = Number(req.params.id);
  const tid = Number(req.body?.target_id);
  if (!tid || tid === uid) return fail(res, 40001, '参数不合法');
  if (!get('SELECT 1 FROM t_user WHERE id=? AND is_deleted=0', uid) || !get('SELECT 1 FROM t_user WHERE id=? AND is_deleted=0', tid))
    return fail(res, 40001, '用户不存在');
  if (get('SELECT 1 FROM t_follow WHERE follower_id=? AND target_type=1 AND target_id=?', uid, tid))
    return fail(res, 40003, '已关注');
  const reverse = get('SELECT 1 FROM t_follow WHERE follower_id=? AND target_type=1 AND target_id=?', tid, uid);
  const mutual = reverse ? 1 : 0;
  tx(() => {
    run('INSERT INTO t_follow(follower_id,target_type,target_id,is_mutual,created_at) VALUES(?,1,?,?,?)', uid, tid, mutual, now());
    if (mutual) run('UPDATE t_follow SET is_mutual=1 WHERE follower_id=? AND target_type=1 AND target_id=?', tid, uid);
    audit(4, uid, 2, 6, `代建关注：${uid} → ${tid}`, req.admin);
  });
  ok(res, { followed: true, is_mutual: mutual });
});

// 管理员解除关注关系：direction=out 解除「该用户关注对方」，in 解除「对方关注该用户」（移除粉丝）
r.delete('/admin/users/:id/follows', adminRequired, adminRole(2), (req, res) => {
  const uid = Number(req.params.id);
  const tid = Number(req.query.target_id);
  const direction = req.query.direction === 'in' ? 'in' : 'out';
  if (!tid) return fail(res, 40001, '参数不合法');
  const [fid, target] = direction === 'out' ? [uid, tid] : [tid, uid];
  const exist = get('SELECT * FROM t_follow WHERE follower_id=? AND target_type=1 AND target_id=?', fid, target);
  if (!exist) return fail(res, 40001, '关注关系不存在');
  tx(() => {
    run('DELETE FROM t_follow WHERE id=?', exist.id);
    run('UPDATE t_follow SET is_mutual=0 WHERE follower_id=? AND target_type=1 AND target_id=?', target, fid);
    audit(4, uid, 2, 7, `解除关注：${fid} → ${target}`, req.admin);
  });
  ok(res, { removed: true });
});

// ---- 用户创建（运营代建账号，无手机号本地账号）----
r.post('/admin/users', adminRequired, adminRole(2), (req, res) => {
  const b = req.body || {};
  const nickname = requireStr(b.nickname, '昵称', 20, 2);
  let phone = null, phash = null;
  if (b.phone) {
    phone = String(b.phone).trim();
    if (!/^1\d{10}$/.test(phone)) return fail(res, 40001, '手机号格式错误');
    if (get('SELECT 1 FROM t_user WHERE phone=?', phone)) return fail(res, 40003, '该手机号已被占用');
    phash = phoneHash(phone);
  }
  let birthDate = null, birthYear = null, teen = 0;
  if (b.birth_date) {
    const p = parseBirthDate(String(b.birth_date));
    if (p.error) return fail(res, 40001, p.error);
    birthDate = p.date; birthYear = p.year; teen = p.teen;
  }
  const gender = [1, 2, 3].includes(Number(b.gender)) ? Number(b.gender) : 3;
  const info = run(`INSERT INTO t_user(user_no,phone,phone_hash,nickname,gender,birth_date,birth_year,teen_mode,signature,status,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,0,?,?)`,
    genNo(), phone, phash, nickname, gender, birthDate, birthYear, teen, b.signature ? String(b.signature).slice(0, 60) : null, now(), now());
  const uid = Number(info.lastInsertRowid);
  run('INSERT INTO t_user_setting(user_id,updated_at) VALUES(?,?)', uid, now());
  run('INSERT INTO t_user_stats(user_id,updated_at) VALUES(?,?)', uid, now());
  audit(4, uid, 2, 1, '管理员创建账号', req.admin);
  ok(res, { id: uid, user: adminUserDetail(uid) });
});

// ---- 勋章成就管理：可增删改、启停 ----
r.get('/admin/badges', adminRequired, (req, res) => {
  ok(res, { list: all('SELECT * FROM t_badge ORDER BY sort, id'), metrics: BADGE_METRICS });
});

r.post('/admin/badges', adminRequired, (req, res) => {
  const b = req.body || {};
  const key = requireStr(b.key, '勋章标识', 32).replace(/\s+/g, '_');
  if (!/^[a-z0-9_]+$/.test(key)) return fail(res, 40001, '标识仅限小写字母/数字/下划线');
  if (get('SELECT 1 FROM t_badge WHERE key=?', key)) return fail(res, 40003, '标识已存在');
  const name = requireStr(b.name, '勋章名称', 20);
  const metric = String(b.metric || '');
  if (!BADGE_METRICS[metric]) return fail(res, 40001, '统计维度不合法');
  const threshold = Number(b.threshold);
  if (!threshold || threshold < 1) return fail(res, 40001, '阈值须为正整数');
  const iconUrl = b.icon_url ? String(b.icon_url).trim() : null;
  if (iconUrl && !/^\/uploads\/[\w.-]+$/.test(iconUrl)) return fail(res, 40001, '勋章图片须为本站上传地址');
  const info = run(`INSERT INTO t_badge(key,name,desc,icon,icon_url,category,metric,threshold,sort,status,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
    key, name, b.desc ? requireStr(b.desc, '描述', 60) : '', b.icon ? requireStr(b.icon, '图标', 32) : 'medal-o', iconUrl,
    b.category ? requireStr(b.category, '分类', 12) : '其他', metric, Math.floor(threshold), Number(b.sort) || 0, b.status === 0 ? 0 : 1, now(), now());
  audit(8, Number(info.lastInsertRowid), 2, 1, `新建勋章「${name}」`, req.admin);
  ok(res, { id: Number(info.lastInsertRowid) });
});

r.patch('/admin/badges/:id', adminRequired, (req, res) => {
  const badge = get('SELECT * FROM t_badge WHERE id=?', Number(req.params.id));
  if (!badge) return fail(res, 40001, '勋章不存在');
  const b = req.body || {};
  const sets = [], params = [];
  if (b.name !== undefined) { sets.push('name=?'); params.push(requireStr(b.name, '勋章名称', 20)); }
  if (b.desc !== undefined) { sets.push('desc=?'); params.push(b.desc ? requireStr(b.desc, '描述', 60) : ''); }
  if (b.icon !== undefined) { sets.push('icon=?'); params.push(requireStr(b.icon, '图标', 32)); }
  if (b.icon_url !== undefined) {
    const v = String(b.icon_url || '').trim();
    if (v && !/^\/uploads\/[\w.-]+$/.test(v)) return fail(res, 40001, '勋章图片须为本站上传地址');
    sets.push('icon_url=?'); params.push(v || null);
  }
  if (b.category !== undefined) { sets.push('category=?'); params.push(requireStr(b.category, '分类', 12)); }
  if (b.metric !== undefined) {
    if (!BADGE_METRICS[b.metric]) return fail(res, 40001, '统计维度不合法');
    sets.push('metric=?'); params.push(b.metric);
  }
  if (b.threshold !== undefined) {
    const v = Number(b.threshold);
    if (!v || v < 1) return fail(res, 40001, '阈值须为正整数');
    sets.push('threshold=?'); params.push(Math.floor(v));
  }
  if (b.sort !== undefined) { sets.push('sort=?'); params.push(Number(b.sort) || 0); }
  if (b.status !== undefined) { sets.push('status=?'); params.push(b.status ? 1 : 0); }
  if (!sets.length) return fail(res, 40001, '没有需要修改的字段');
  sets.push('updated_at=?'); params.push(now());
  run(`UPDATE t_badge SET ${sets.join(',')} WHERE id=?`, ...params, badge.id);
  // 停用/删除佩戴中的勋章时自动卸下，避免主页展示失效勋章
  if (b.status === 0) run("UPDATE t_user SET badge_worn='' WHERE badge_worn=?", badge.key);
  audit(8, badge.id, 2, 5, `修改勋章「${badge.name}」`, req.admin);
  ok(res, { updated: true });
});

r.delete('/admin/badges/:id', adminRequired, (req, res) => {
  const badge = get('SELECT * FROM t_badge WHERE id=?', Number(req.params.id));
  if (!badge) return fail(res, 40001, '勋章不存在');
  tx(() => {
    run('DELETE FROM t_badge WHERE id=?', badge.id);
    run("UPDATE t_user SET badge_worn='' WHERE badge_worn=?", badge.key);
    audit(8, badge.id, 2, 2, `删除勋章「${badge.name}」`, req.admin);
  });
  ok(res, { deleted: true });
});

// ---- 档案合并终审（PRD 4.6：用户申请 → 管理员执行）----
r.post('/admin/animals/:id/merge', adminRequired, adminRole(2), (req, res) => {
  const dupId = Number(req.params.id);
  const mainId = Number(req.body?.main_id);
  const reason = req.body?.reason ? requireStr(req.body.reason, '理由', 200) : null;
  if (!mainId || mainId === dupId) return fail(res, 40001, '参数不合法');
  const dup = get('SELECT * FROM t_animal WHERE id=?', dupId);
  const main = get('SELECT * FROM t_animal WHERE id=?', mainId);
  if (!dup || !main) return fail(res, 40001, '档案不存在');
  if (dup.merged_to) return fail(res, 40003, '该档案已合并');
  if (main.merged_to || main.status === 4) return fail(res, 40003, '主档案不可用');
  tx(() => {
    // 关联内容迁移
    run('UPDATE t_post SET animal_id=? WHERE animal_id=?', mainId, dupId);
    run('UPDATE t_sighting SET animal_id=? WHERE animal_id=?', mainId, dupId);
    run('UPDATE t_comment SET object_id=? WHERE object_type=2 AND object_id=?', mainId, dupId);
    run('UPDATE t_animal_location SET animal_id=? WHERE animal_id=?', mainId, dupId);
    // 点赞/收藏/关注：去重迁移，避免同一用户双份计数
    for (const [table, col] of [['t_like', 'object_type=2'], ['t_favorite', 'object_type=2'], ['t_follow', 'target_type=2']]) {
      const userCol = table === 't_follow' ? 'follower_id' : 'user_id';
      const idCol = table === 't_follow' ? 'target_id' : 'object_id';
      const rows = all(`SELECT * FROM ${table} WHERE ${col} AND ${idCol}=?`, dupId);
      for (const row of rows) {
        const dupRow = get(`SELECT 1 FROM ${table} WHERE ${col} AND ${idCol}=? AND ${userCol}=?`, mainId, row[userCol]);
        if (dupRow) run(`DELETE FROM ${table} WHERE id=?`, row.id);
        else run(`UPDATE ${table} SET ${idCol}=? WHERE id=?`, mainId, row.id);
      }
    }
    // 评分迁移：同一用户两边都评过时保留主档案评分；post_id 唯一冲突的附言评分删除
    const ratings = all('SELECT * FROM t_rating WHERE animal_id=?', dupId);
    for (const rt of ratings) {
      const exist = get('SELECT 1 FROM t_rating WHERE animal_id=? AND user_id=?', mainId, rt.user_id);
      const postClash = rt.post_id && get('SELECT 1 FROM t_rating WHERE post_id=? AND animal_id<>?', rt.post_id, dupId);
      if (exist || postClash) {
        // 被丢弃评分收到的附言点赞改指向保留评分，无保留则清除
        const keep = get('SELECT id FROM t_rating WHERE animal_id=? AND user_id=?', mainId, rt.user_id);
        if (keep) run('UPDATE t_like SET object_id=? WHERE object_type=4 AND object_id=?', keep.id, rt.id);
        else run('DELETE FROM t_like WHERE object_type=4 AND object_id=?', rt.id);
        run('DELETE FROM t_rating WHERE id=?', rt.id);
      } else {
        run('UPDATE t_rating SET animal_id=? WHERE id=?', mainId, rt.id);
      }
    }
    // 别名迁移（去重）
    const names = all('SELECT * FROM t_animal_name WHERE animal_id=?', dupId);
    for (const n of names) {
      if (get('SELECT 1 FROM t_animal_name WHERE animal_id=? AND name=?', mainId, n.name)) run('DELETE FROM t_animal_name WHERE id=?', n.id);
      else run('UPDATE t_animal_name SET animal_id=?, is_primary=0 WHERE id=?', mainId, n.id);
    }
    // 重复档案标记已合并，保留只读跳转
    run('UPDATE t_animal SET status=3, merged_to=?, updated_at=? WHERE id=?', mainId, now(), dupId);
    // 关联的合并申请工单办结
    run(`UPDATE t_report SET status=2, handler_id=?, result=?, handled_at=? WHERE object_type=3 AND object_id=? AND status IN (0,1)`,
      req.admin.id, `已合并至档案#${mainId}`, now(), dupId);
    audit(3, dupId, 2, 4, reason || `合并至档案#${mainId}`, req.admin);
  });
  recomputeAnimalRating(mainId);
  recomputeAnimalCounts(mainId);
  refreshUserStats(dup.creator_id);
  refreshUserStats(main.creator_id);
  ok(res, { merged: true, main_id: mainId });
});

// ---- 位置标签审核（PRD 5.6：用户自建地点人工核验）----
r.get('/admin/locations', adminRequired, (req, res) => {
  const status = Number(req.query.status ?? 0);
  const rows = all('SELECT * FROM t_location WHERE audit_status=? ORDER BY created_at DESC LIMIT 100', status);
  ok(res, {
    list: rows.map(l => ({
      id: l.id, name: l.name, level: l.level, parent_id: l.parent_id, lng: l.lng, lat: l.lat,
      source: l.source, audit_status: l.audit_status, animal_count: l.animal_count, created_at: l.created_at,
      post_count: get('SELECT COUNT(*) c FROM t_post WHERE location_id=?', l.id).c,
    })),
  });
});

r.post('/admin/locations/:id/review', adminRequired, (req, res) => {
  const lid = Number(req.params.id);
  const action = Number(req.body?.action);
  const reason = req.body?.reason ? requireStr(req.body.reason, '理由', 200) : null;
  if (![1, 2].includes(action)) return fail(res, 40001, '参数不合法');
  const l = get('SELECT * FROM t_location WHERE id=?', lid);
  if (!l) return fail(res, 40001, '位置不存在');
  if (l.audit_status !== 0) return fail(res, 40003, '该位置已审核');
  tx(() => {
    run('UPDATE t_location SET audit_status=? WHERE id=?', action, lid);
    audit(6, lid, 2, action, reason, req.admin);
  });
  ok(res, { reviewed: true });
});

// ---- 救助机构名录维护（运营主管及以上）----
r.get('/admin/rescue-orgs', adminRequired, (req, res) => {
  const rows = all('SELECT * FROM t_rescue_org ORDER BY created_at DESC LIMIT 200');
  ok(res, { list: rows });
});

r.post('/admin/rescue-orgs', adminRequired, adminRole(2), (req, res) => {
  const b = req.body || {};
  const name = requireStr(b.name, '机构名称', 64);
  const cityCode = requireStr(b.city_code, '城市编码', 12);
  if (!get('SELECT 1 FROM t_location WHERE adcode=? AND level=2', cityCode)) return fail(res, 40001, '城市编码不存在');
  const phone = b.phone ? requireStr(b.phone, '联系电话', 20) : null;
  const address = b.address ? requireStr(b.address, '地址', 120) : null;
  const scope = b.scope ? requireStr(b.scope, '救助范围', 100) : null;
  const info = run('INSERT INTO t_rescue_org(name,city_id,phone,address,scope,verified,status,created_at) VALUES(?,?,?,?,?,0,1,?)',
    name, cityCode, phone, address, scope, now());
  ok(res, { id: Number(info.lastInsertRowid) });
});

r.patch('/admin/rescue-orgs/:id', adminRequired, adminRole(2), (req, res) => {
  const id = Number(req.params.id);
  const o = get('SELECT * FROM t_rescue_org WHERE id=?', id);
  if (!o) return fail(res, 40001, '机构不存在');
  const b = req.body || {};
  const fields = [], params = [];
  if (b.name !== undefined) { fields.push('name=?'); params.push(requireStr(b.name, '机构名称', 64)); }
  // 审计 P2-13：机构城市可修改
  if (b.city_code !== undefined) {
    const cc = requireStr(b.city_code, '城市编码', 12);
    if (!get('SELECT 1 FROM t_location WHERE adcode=? AND level=2', cc)) return fail(res, 40001, '城市编码不存在');
    fields.push('city_id=?'); params.push(cc);
  }
  if (b.phone !== undefined) { fields.push('phone=?'); params.push(b.phone ? requireStr(b.phone, '联系电话', 20) : null); }
  if (b.address !== undefined) { fields.push('address=?'); params.push(b.address ? requireStr(b.address, '地址', 120) : null); }
  if (b.scope !== undefined) { fields.push('scope=?'); params.push(b.scope ? requireStr(b.scope, '救助范围', 100) : null); }
  if (b.verified !== undefined) { fields.push('verified=?'); params.push(b.verified ? 1 : 0); }
  if (b.status !== undefined) { fields.push('status=?'); params.push(b.status ? 1 : 0); }
  if (!fields.length) return fail(res, 40001, '无修改内容');
  run(`UPDATE t_rescue_org SET ${fields.join(',')} WHERE id=?`, ...params, id);
  ok(res, { updated: true });
});

r.delete('/admin/rescue-orgs/:id', adminRequired, adminRole(2), (req, res) => {
  const id = Number(req.params.id);
  if (!get('SELECT 1 FROM t_rescue_org WHERE id=?', id)) return fail(res, 40001, '机构不存在');
  run('DELETE FROM t_rescue_org WHERE id=?', id);
  ok(res, { deleted: true });
});

// 城市下拉选项（运营位定向投放用）：全部地级市
r.get('/admin/cities', adminRequired, (req, res) => {
  ok(res, { list: all('SELECT id, name, adcode FROM t_location WHERE level=2 ORDER BY name') });
});

// ---- 运营位管理（运营主管及以上）----
r.get('/admin/banners', adminRequired, (req, res) => {
  ok(res, { list: all('SELECT * FROM t_banner ORDER BY slot ASC, sort ASC, id DESC LIMIT 200') });
});

r.post('/admin/banners', adminRequired, adminRole(2), (req, res) => {
  const b = req.body || {};
  const slot = Number(b.slot);
  if (![1, 2, 3].includes(slot)) return fail(res, 40001, '运营位类型不合法');
  const title = requireStr(b.title, '标题', 60);
  const imageUrl = b.image_url ? requireStr(b.image_url, '图片', 255) : null;
  const linkType = Number(b.link_type);
  if (![1, 2, 3, 4].includes(linkType)) return fail(res, 40001, '跳转类型不合法');
  const linkValue = b.link_value ? requireStr(b.link_value, '跳转目标', 255) : null;
  const startAt = Number(b.start_at) || now();
  const endAt = Number(b.end_at);
  if (!endAt || endAt <= startAt) return fail(res, 40001, '请填写有效的生效时间');
  const cityId = Number(b.city_id) || null;
  const sort = Number(b.sort) || 0;
  const info = run(`INSERT INTO t_banner(slot,title,image_url,link_type,link_value,city_id,sort,status,start_at,end_at,created_at)
    VALUES(?,?,?,?,?,?,?,1,?,?,?)`, slot, title, imageUrl, linkType, linkValue, cityId, sort, startAt, endAt, now());
  ok(res, { id: Number(info.lastInsertRowid) });
});

r.patch('/admin/banners/:id', adminRequired, adminRole(2), (req, res) => {
  const id = Number(req.params.id);
  const row = get('SELECT * FROM t_banner WHERE id=?', id);
  if (!row) return fail(res, 40001, '运营位不存在');
  const b = req.body || {};
  const fields = [], params = [];
  if (b.title !== undefined) { fields.push('title=?'); params.push(requireStr(b.title, '标题', 60)); }
  if (b.image_url !== undefined) { fields.push('image_url=?'); params.push(b.image_url ? requireStr(b.image_url, '图片', 255) : null); }
  if (b.link_type !== undefined) {
    if (![1, 2, 3, 4].includes(Number(b.link_type))) return fail(res, 40001, '跳转类型不合法');
    fields.push('link_type=?'); params.push(Number(b.link_type));
  }
  if (b.link_value !== undefined) { fields.push('link_value=?'); params.push(b.link_value ? requireStr(b.link_value, '跳转目标', 255) : null); }
  if (b.sort !== undefined) { fields.push('sort=?'); params.push(Number(b.sort) || 0); }
  if (b.city_id !== undefined) { fields.push('city_id=?'); params.push(Number(b.city_id) || null); }
  if (b.status !== undefined) { fields.push('status=?'); params.push(b.status ? 1 : 0); }
  if (b.start_at !== undefined) { fields.push('start_at=?'); params.push(Number(b.start_at)); }
  if (b.end_at !== undefined) { fields.push('end_at=?'); params.push(Number(b.end_at)); }
  if (!fields.length) return fail(res, 40001, '无修改内容');
  run(`UPDATE t_banner SET ${fields.join(',')} WHERE id=?`, ...params, id);
  ok(res, { updated: true });
});

r.delete('/admin/banners/:id', adminRequired, adminRole(2), (req, res) => {
  const id = Number(req.params.id);
  if (!get('SELECT 1 FROM t_banner WHERE id=?', id)) return fail(res, 40001, '运营位不存在');
  run('DELETE FROM t_banner WHERE id=?', id);
  ok(res, { deleted: true });
});

// ---- 处置日志（PRD 5.5：保留不少于 6 个月）----
r.get('/admin/audit-logs', adminRequired, (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 50, 200);
  const offset = Number(req.query.offset) || 0;
  const rows = all('SELECT * FROM t_audit_record ORDER BY created_at DESC LIMIT ? OFFSET ?', limit, offset);
  ok(res, {
    list: rows.map(x => ({
      ...x,
      operator: x.operator_type === 2 ? get('SELECT id,username,real_name FROM t_admin_user WHERE id=?', x.operator_id) : null,
    })),
  });
});

// 意见反馈查阅（审计 P2-6）
r.get('/admin/feedback', adminRequired, (req, res) => {
  const rows = all('SELECT * FROM t_feedback ORDER BY created_at DESC LIMIT 200');
  ok(res, {
    list: rows.map(f => ({
      id: f.id, content: f.content, created_at: f.created_at,
      user: get('SELECT id,nickname FROM t_user WHERE id=?', f.user_id),
    })),
  });
});

export default r;
