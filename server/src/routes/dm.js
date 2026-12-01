import { Router } from 'express';
import { get, all, run, now } from '../db.js';
import { ok, fail, authRequired, requireStr, isFriend, pushMessage } from '../util.js';

const r = Router();

// 审计 P1-16：私信未读统一以 t_dm 为准。读私信时同步清对应 t_message(type=3) 通知，
// 避免「我的」红点清不掉。object_type=5、object_id=dm.id 由发送侧写入。
function syncDmReadMessages(receiverId, senderId) {
  run(`UPDATE t_message SET is_read=1 WHERE receiver_id=? AND type=3 AND actor_id=? AND is_read=0`, receiverId, senderId);
}

// 审计 P1-23：领养/求助场景联系申请被同意后，双方可私信（免互关门槛）
function hasApprovedContact(a, b) {
  return !!get(`SELECT 1 FROM t_contact_request WHERE status=1 AND
    ((requester_id=? AND target_id=?) OR (requester_id=? AND target_id=?))`, a, b, b, a);
}
// 审计 P1-25：求助认领关系双方可直接私信协调救助（无需互关）
function hasHelpRelation(a, b) {
  return !!get(`SELECT 1 FROM t_help_request WHERE audit_status=1 AND
    ((user_id=? AND claimed_by=?) OR (user_id=? AND claimed_by=?))`, a, b, b, a);
}
export function canDm(a, b) {
  return isFriend(a, b) || hasApprovedContact(a, b) || hasHelpRelation(a, b);
}

// 私信前置校验（PRD 4.11/4.14）：互关好友或已同意的场景联系、双向无拉黑、双方非青少年
function dmGuard(me, otherId) {
  if (!otherId || otherId === me.id) return '参数不合法';
  const other = get('SELECT id,nickname,teen_mode FROM t_user WHERE id=? AND is_deleted=0 AND status NOT IN (3,4,5)', otherId);
  if (!other) return '用户不存在';
  if (me.teen_mode || other.teen_mode) return '青少年模式下私信不可用';
  if (get('SELECT 1 FROM t_block WHERE (user_id=? AND blocked_user_id=?) OR (user_id=? AND blocked_user_id=?)', me.id, otherId, otherId, me.id))
    return '无法发送私信';
  if (!canDm(me.id, otherId)) return '互相关注成为好友后才能私信';
  return null;
}

// 会话列表：按最近一条消息聚合
r.get('/dm/conversations', authRequired, (req, res) => {
  const rows = all(`SELECT m.* FROM t_dm m
    JOIN (SELECT MAX(id) mid FROM t_dm WHERE (sender_id=? OR receiver_id=?) AND status=1 GROUP BY
      CASE WHEN sender_id=? THEN receiver_id ELSE sender_id END) t ON t.mid=m.id
    ORDER BY m.created_at DESC LIMIT 100`, req.user.id, req.user.id, req.user.id);
  const list = rows.map(m => {
    const otherId = m.sender_id === req.user.id ? m.receiver_id : m.sender_id;
    const u = get('SELECT id,nickname,avatar_url FROM t_user WHERE id=? AND is_deleted=0', otherId);
    if (!u) return null;
    const unread = get('SELECT COUNT(*) c FROM t_dm WHERE sender_id=? AND receiver_id=? AND is_read=0 AND status=1', otherId, req.user.id).c;
    return { user: u, last: { content: m.content, created_at: m.created_at, from_me: m.sender_id === req.user.id }, unread };
  }).filter(Boolean);
  const totalUnread = get('SELECT COUNT(*) c FROM t_dm WHERE receiver_id=? AND is_read=0 AND status=1', req.user.id).c;
  ok(res, { list, unread: totalUnread });
});

// 聊天记录（游标分页）+ 进入即已读；after_id>0 时为增量轮询，只返回新消息
r.get('/dm/:uid', authRequired, (req, res) => {
  const otherId = Number(req.params.uid);
  const other = get('SELECT id,nickname,avatar_url,teen_mode FROM t_user WHERE id=? AND is_deleted=0 AND status NOT IN (3,4,5)', otherId);
  if (!other) return fail(res, 40001, '用户不存在');
  const afterId = Number(req.query.after_id) || 0;
  const shape = m => ({ id: m.id, content: m.content, from_me: m.sender_id === req.user.id, created_at: m.created_at });
  // 增量轮询：只拉 id>after_id 的新消息并置已读，不动历史游标
  if (afterId > 0) {
    const fresh = all(`SELECT * FROM t_dm WHERE status=1 AND id>? AND
      ((sender_id=? AND receiver_id=?) OR (sender_id=? AND receiver_id=?)) ORDER BY id ASC LIMIT 200`,
      afterId, req.user.id, otherId, otherId, req.user.id);
    if (fresh.length) {
      run('UPDATE t_dm SET is_read=1 WHERE sender_id=? AND receiver_id=? AND is_read=0', otherId, req.user.id);
      syncDmReadMessages(req.user.id, otherId);
    }
    return ok(res, { list: fresh.map(shape) });
  }
  const limit = Math.min(Number(req.query.limit) || 30, 50);
  const cursor = Number(req.query.cursor) || 0;
  const rows = all(`SELECT * FROM t_dm WHERE status=1 AND
    ((sender_id=? AND receiver_id=?) OR (sender_id=? AND receiver_id=?)) ${cursor ? 'AND id<?' : ''}
    ORDER BY id DESC LIMIT ?`, req.user.id, otherId, otherId, req.user.id, ...(cursor ? [cursor] : []), limit);
  run('UPDATE t_dm SET is_read=1 WHERE sender_id=? AND receiver_id=? AND is_read=0', otherId, req.user.id);
  syncDmReadMessages(req.user.id, otherId);
  const blocked = !!get('SELECT 1 FROM t_block WHERE (user_id=? AND blocked_user_id=?) OR (user_id=? AND blocked_user_id=?)', req.user.id, otherId, otherId, req.user.id);
  ok(res, {
    list: rows.reverse().map(shape),
    next_cursor: rows.length === limit ? rows[0].id : null,
    peer: { id: other.id, nickname: other.nickname, avatar_url: other.avatar_url },
    can_send: !blocked && !req.user.teen_mode && !other.teen_mode && canDm(req.user.id, otherId),
    is_friend: isFriend(req.user.id, otherId),
  });
});

// 发送私信
r.post('/dm/:uid', authRequired, (req, res) => {
  const otherId = Number(req.params.uid);
  const err = dmGuard(req.user, otherId);
  if (err) return fail(res, 40301, err);
  const content = requireStr(req.body?.content, '私信内容', 500, 1);
  // 频控：每分钟最多 20 条
  const cnt = get('SELECT COUNT(*) c FROM t_dm WHERE sender_id=? AND created_at>?', req.user.id, now() - 60_000).c;
  if (cnt >= 20) return fail(res, 42901, '发送太频繁，请稍后再试');
  const info = run('INSERT INTO t_dm(sender_id,receiver_id,content,created_at) VALUES(?,?,?,?)', req.user.id, otherId, content, now());
  pushMessage(otherId, 3, null, req.user.id, 5, Number(info.lastInsertRowid), `${req.user.nickname}：${[...content].slice(0, 40).join('')}`);
  ok(res, { id: Number(info.lastInsertRowid), created_at: now() });
});

export default r;