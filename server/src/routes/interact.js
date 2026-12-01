import { Router } from 'express';
import { get, all, run, now, tx } from '../db.js';
import { ok, fail, authRequired, authOptional, requireStr, hitSensitive, pushMessage, isFriend, checkSpeak, canViewPost } from '../util.js';
import { recomputeAnimalRating, refreshUserStats } from '../aggregate.js';

const r = Router();

// object_type: 1帖子 2档案 3评论 4评分附言
const LIKE_TABLE = { 1: 't_post', 2: 't_animal', 3: 't_comment', 4: 't_rating' };
function objectAuthor(objectType, objectId) {
  if (objectType === 1) return get('SELECT author_id FROM t_post WHERE id=? AND status=1', objectId)?.author_id;
  if (objectType === 2) return get('SELECT creator_id FROM t_animal WHERE id=? AND status IN (0,1)', objectId)?.creator_id;
  if (objectType === 3) return get('SELECT author_id FROM t_comment WHERE id=? AND status=1 AND audit_status=1', objectId)?.author_id;
  if (objectType === 4) return get('SELECT user_id FROM t_rating WHERE id=? AND visible=1', objectId)?.user_id;
  return null;
}

// 审计 P1-27：互动/评论统一走可见性校验，私密/未过审/软删内容不可互动
function interactTarget(ot, oid, viewer) {
  if (ot === 1) {
    const p = get('SELECT * FROM t_post WHERE id=?', oid);
    if (!p || !canViewPost(p, viewer)) return null;
    return { authorId: p.author_id };
  }
  if (ot === 2) {
    const a = get('SELECT creator_id FROM t_animal WHERE id=? AND status IN (0,1)', oid);
    return a ? { authorId: a.creator_id } : null;
  }
  if (ot === 3) {
    const c = get('SELECT * FROM t_comment WHERE id=? AND status=1 AND audit_status=1', oid);
    if (!c) return null;
    const parent = interactTarget(c.object_type, c.object_id, viewer);
    return parent ? { authorId: c.author_id } : null;
  }
  if (ot === 4) {
    const rt = get('SELECT * FROM t_rating WHERE id=? AND visible=1', oid);
    if (!rt) return null;
    if (!get('SELECT 1 FROM t_animal WHERE id=? AND status IN (0,1)', rt.animal_id)) return null;
    return { authorId: rt.user_id };
  }
  return null;
}
function bumpCount(objectType, objectId, col, delta) {
  // MAX(0, ...) 兜底：审核未通过的评论不计数，删除时若按行数扣减会出现负数
  run(`UPDATE ${LIKE_TABLE[objectType]} SET ${col}=MAX(0, ${col}+?) WHERE id=?`, delta, objectId);
}

// 点赞核心：所有入口共用，统一以 t_like 去重，避免多路径重复计数
function toggleLike(user, ot, oid) {
  const authorId = objectAuthor(ot, oid);
  if (!authorId) return null;
  const exist = get('SELECT * FROM t_like WHERE user_id=? AND object_type=? AND object_id=?', user.id, ot, oid);
  const isAuthor = authorId === user.id ? 1 : 0;
  const liked = !exist;
  tx(() => {
    if (exist) run('DELETE FROM t_like WHERE id=?', exist.id);
    else run('INSERT INTO t_like(user_id,object_type,object_id,is_author,created_at) VALUES(?,?,?,?,?)', user.id, ot, oid, isAuthor, now());
    bumpCount(ot, oid, 'like_count', liked ? 1 : -1);
    if (ot === 3 && (exist ? exist.is_author : isAuthor)) run('UPDATE t_comment SET author_liked=? WHERE id=?', liked ? 1 : 0, oid);
  });
  if (liked && !isAuthor) {
    pushMessage(authorId, 1, 1, user.id, ot, oid, `${user.nickname} 赞了你的${{ 1: '帖子', 2: '档案', 3: '评论', 4: '评价' }[ot]}`);
  }
  refreshUserStats(authorId);
  return { liked, like_count: get(`SELECT like_count FROM ${LIKE_TABLE[ot]} WHERE id=?`, oid).like_count };
}

// 点赞（toggle）
r.post('/likes', authRequired, (req, res) => {
  const ot = Number(req.body?.object_type), oid = Number(req.body?.object_id);
  if (!LIKE_TABLE[ot] || !oid) return fail(res, 40001, '参数不合法');
  if (!interactTarget(ot, oid, req.user)) return fail(res, 40001, '对象不存在或不可互动');
  const r2 = toggleLike(req.user, ot, oid);
  if (!r2) return fail(res, 40001, '对象不存在');
  ok(res, r2);
});

// 收藏（toggle）
r.post('/favorites', authRequired, (req, res) => {
  const ot = Number(req.body?.object_type), oid = Number(req.body?.object_id);
  if (![1, 2].includes(ot) || !oid) return fail(res, 40001, '参数不合法');
  if (!interactTarget(ot, oid, req.user)) return fail(res, 40001, '对象不存在或不可互动');
  const exist = get('SELECT * FROM t_favorite WHERE user_id=? AND object_type=? AND object_id=?', req.user.id, ot, oid);
  if (exist) {
    run('DELETE FROM t_favorite WHERE id=?', exist.id);
    bumpCount(ot, oid, 'favorite_count', -1);
    return ok(res, { favorited: false });
  }
  run('INSERT INTO t_favorite(user_id,object_type,object_id,created_at) VALUES(?,?,?,?)', req.user.id, ot, oid, now());
  bumpCount(ot, oid, 'favorite_count', 1);
  const authorId = objectAuthor(ot, oid);
  pushMessage(authorId, 1, 2, req.user.id, ot, oid, `${req.user.nickname} 收藏了你的${ot === 1 ? '帖子' : '档案'}`);
  ok(res, { favorited: true });
});

// 我的收藏列表
r.get('/favorites', authRequired, (req, res) => {
  const ot = Number(req.query.object_type) || 0;
  const rows = all(`SELECT * FROM t_favorite WHERE user_id=? ${ot ? 'AND object_type=?' : ''} ORDER BY created_at DESC LIMIT 50`,
    req.user.id, ...(ot ? [ot] : []));
  const list = rows.map(f => {
    if (f.object_type === 1) {
      const p = get('SELECT * FROM t_post WHERE id=? AND status=1 AND audit_status=1', f.object_id);
      if (!p) return null;
      const media = get('SELECT url,cover_url FROM t_post_media WHERE post_id=? ORDER BY sort LIMIT 1', p.id);
      const author = get('SELECT id,nickname,avatar_url FROM t_user WHERE id=?', p.author_id);
      return { object_type: 1, id: p.id, title: p.title || [...p.content].slice(0, 20).join(''), cover: media?.cover_url || media?.url || null, author, like_count: p.like_count };
    }
    const a = get('SELECT * FROM t_animal WHERE id=?', f.object_id);
    if (!a) return null;
    return { object_type: 2, id: a.id, title: a.primary_name, cover: a.cover_url, rating_avg: a.rating_avg, category: a.category };
  }).filter(Boolean);
  ok(res, { list });
});

// 我的点赞列表（PRD 4.12 内容管理）：帖子/档案/评论，按点赞时间倒序
r.get('/likes', authRequired, (req, res) => {
  const ot = Number(req.query.object_type) || 0;
  const rows = all(`SELECT * FROM t_like WHERE user_id=? ${ot ? 'AND object_type=?' : ''} ORDER BY created_at DESC LIMIT 100`,
    req.user.id, ...(ot ? [ot] : []));
  const list = rows.map(l => {
    if (l.object_type === 1) {
      const p = get('SELECT * FROM t_post WHERE id=? AND status=1 AND audit_status=1', l.object_id);
      if (!p) return null;
      const media = get('SELECT url,cover_url FROM t_post_media WHERE post_id=? ORDER BY sort LIMIT 1', p.id);
      const author = get('SELECT id,nickname,avatar_url FROM t_user WHERE id=?', p.author_id);
      return { object_type: 1, id: p.id, title: p.title || [...p.content].slice(0, 20).join(''), cover: media?.cover_url || media?.url || null, author, like_count: p.like_count, liked_at: l.created_at };
    }
    if (l.object_type === 2) {
      const a = get('SELECT * FROM t_animal WHERE id=?', l.object_id);
      if (!a) return null;
      return { object_type: 2, id: a.id, title: a.primary_name, cover: a.cover_url, rating_avg: a.rating_avg, category: a.category, liked_at: l.created_at };
    }
    if (l.object_type === 3) {
      const c = get('SELECT * FROM t_comment WHERE id=? AND status=1 AND audit_status=1', l.object_id);
      if (!c) return null;
      const author = get('SELECT id,nickname,avatar_url FROM t_user WHERE id=?', c.author_id);
      return { object_type: 3, id: c.id, content: c.content, author, object_id: c.object_id, target_type: c.object_type, like_count: c.like_count, liked_at: l.created_at };
    }
    return null;
  }).filter(Boolean);
  ok(res, { list });
});

// 我的评论列表（PRD 4.12 内容管理）：含所属对象信息，便于跳回原帖/档案
r.get('/comments/mine', authRequired, (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 20, 50);
  const offset = Number(req.query.offset) || 0;
  const rows = all(`SELECT * FROM t_comment WHERE author_id=? AND status=1 AND audit_status=1
    ORDER BY created_at DESC LIMIT ? OFFSET ?`, req.user.id, limit, offset);
  const list = rows.map(c => {
    let target = null;
    if (c.object_type === 1) {
      const p = get('SELECT id,title,content,status FROM t_post WHERE id=?', c.object_id);
      if (p && p.status === 1) {
        const media = get('SELECT url,cover_url FROM t_post_media WHERE post_id=? ORDER BY sort LIMIT 1', p.id);
        target = { type: 1, id: p.id, title: p.title || [...p.content].slice(0, 20).join(''), cover: media?.cover_url || media?.url || null };
      }
    } else if (c.object_type === 2) {
      const a = get('SELECT id,primary_name,cover_url FROM t_animal WHERE id=?', c.object_id);
      if (a) target = { type: 2, id: a.id, title: a.primary_name, cover: a.cover_url };
    }
    return {
      id: c.id, content: c.content, like_count: c.like_count, created_at: c.created_at,
      is_reply: !!c.root_id, object_type: c.object_type, object_id: c.object_id, target,
    };
  });
  const total = get('SELECT COUNT(*) c FROM t_comment WHERE author_id=? AND status=1 AND audit_status=1', req.user.id).c;
  ok(res, { list, total });
});

// 档案页直接评分：每人每档案一次有效评分，可改（PRD 4.5.5）
r.post('/ratings', authRequired, (req, res) => {
  const speakErr = checkSpeak(req.user);
  if (speakErr) return fail(res, 40103, speakErr);
  const aid = Number(req.body?.animal_id);
  const a = get('SELECT * FROM t_animal WHERE id=? AND status IN (0,1)', aid);
  if (!a) return fail(res, 40001, '档案不存在');
  if (a.lifecycle === 5) return fail(res, 40003, '纪念页不接受评分');
  const score = Number(req.body?.score);
  if (isNaN(score) || score < 0 || score > 5 || Math.round(score * 2) !== score * 2) return fail(res, 40001, '评分0—5分，0.5步进');
  const content = req.body?.content || null;
  if (content && [...content].length > 200) return fail(res, 40002, '评价上限200字');
  if (hitSensitive(content || '')) return fail(res, 60001, '评价含违规词');
  const direct = get('SELECT * FROM t_rating WHERE animal_id=? AND user_id=? AND post_id IS NULL', aid, req.user.id);
  if (direct) {
    run('UPDATE t_rating SET score=?, content=?, updated_at=? WHERE id=?', score, content, now(), direct.id);
  } else {
    run(`INSERT INTO t_rating(post_id,animal_id,user_id,score,content,visible,is_counted,created_at,updated_at)
      VALUES(NULL,?,?,?,?,1,1,?,?)`, aid, req.user.id, score, content, now(), now());
  }
  recomputeAnimalRating(aid);
  const updated = get('SELECT rating_avg,rating_count FROM t_animal WHERE id=?', aid);
  ok(res, { score, ...updated });
});

// 评论（二级回复）
r.post('/comments', authRequired, (req, res) => {
  const speakErr = checkSpeak(req.user);
  if (speakErr) return fail(res, 40103, speakErr);
  const ot = Number(req.body?.object_type), oid = Number(req.body?.object_id);
  if (![1, 2].includes(ot) || !oid) return fail(res, 40001, '参数不合法');
  // 审计 P1-27：评论同样校验目标可见性
  const target = interactTarget(ot, oid, req.user);
  if (!target) return fail(res, 40001, '对象不存在或不可互动');
  const authorId = target.authorId;
  if (get('SELECT 1 FROM t_block WHERE user_id=? AND blocked_user_id=?', authorId, req.user.id)) return fail(res, 40301, '无法评论');
  const content = requireStr(req.body?.content, '评论', 300);
  const sensitive = hitSensitive(content);
  let rootId = null, parentId = null, replyToUser = null;
  if (req.body?.parent_id) {
    const parent = get('SELECT * FROM t_comment WHERE id=? AND status=1', Number(req.body.parent_id));
    if (!parent || parent.object_type !== ot || parent.object_id !== oid) return fail(res, 40001, '父评论不存在');
    parentId = parent.id; rootId = parent.root_id || parent.id; replyToUser = parent.author_id;
  }
  const info = run(`INSERT INTO t_comment(object_type,object_id,author_id,root_id,parent_id,content,audit_status,status,created_at)
    VALUES(?,?,?,?,?,?,?,1,?)`, ot, oid, req.user.id, rootId, parentId, content, sensitive ? 0 : 1, now());
  const cid = Number(info.lastInsertRowid);
  if (!sensitive) {
    bumpCount(ot, oid, 'comment_count', 1);
    if (parentId && replyToUser) pushMessage(replyToUser, 1, 3, req.user.id, 3, cid, `${req.user.nickname} 回复了你：${[...content].slice(0, 40).join('')}`);
    else pushMessage(authorId, 1, 3, req.user.id, ot, oid, `${req.user.nickname} 评论了你：${[...content].slice(0, 40).join('')}`);
    refreshUserStats(req.user.id);
  }
  ok(res, { id: cid, under_review: !!sensitive });
});

r.get('/comments', authOptional, (req, res) => {
  const ot = Number(req.query.object_type), oid = Number(req.query.object_id);
  if (![1, 2, 3].includes(ot) || !oid) return fail(res, 40001, '参数不合法');
  // 审计 P1-27：不可见目标的评论返回空，软删返回空
  if (!interactTarget(ot, oid, req.user)) return ok(res, { list: [], total: 0 });
  const limit = Math.min(Number(req.query.limit) || 20, 50);
  const offset = Number(req.query.offset) || 0;
  const tops = all(`SELECT * FROM t_comment WHERE object_type=? AND object_id=? AND root_id IS NULL AND status=1 AND audit_status=1
    ORDER BY like_count DESC, created_at DESC LIMIT ? OFFSET ?`, ot, oid, limit, offset);
  const shape = (c) => {
    const u = get('SELECT id,nickname,avatar_url FROM t_user WHERE id=?', c.author_id);
    return {
      id: c.id, content: c.content, author: u, like_count: c.like_count, author_liked: c.author_liked,
      parent_id: c.parent_id, created_at: c.created_at,
      is_liked: req.user ? !!get('SELECT 1 FROM t_like WHERE user_id=? AND object_type=3 AND object_id=?', req.user.id, c.id) : false,
    };
  };
  const list = tops.map(t => {
    const replies = all(`SELECT * FROM t_comment WHERE root_id=? AND status=1 AND audit_status=1 ORDER BY created_at LIMIT 20`, t.id);
    return {
      ...shape(t),
      replies: replies.map(rp => {
        const parent = rp.parent_id && rp.parent_id !== t.id ? get('SELECT author_id FROM t_comment WHERE id=?', rp.parent_id) : null;
        const replyTo = parent ? get('SELECT id,nickname FROM t_user WHERE id=?', parent.author_id) : null;
        return { ...shape(rp), reply_to: replyTo };
      }),
      reply_count: get('SELECT COUNT(*) c FROM t_comment WHERE root_id=? AND status=1', t.id).c,
    };
  });
  const total = get('SELECT COUNT(*) c FROM t_comment WHERE object_type=? AND object_id=? AND root_id IS NULL AND status=1 AND audit_status=1', ot, oid).c;
  ok(res, { list, total });
});

r.delete('/comments/:id', authRequired, (req, res) => {
  const c = get('SELECT * FROM t_comment WHERE id=? AND status=1', Number(req.params.id));
  if (!c) return fail(res, 40001, '评论不存在');
  const objAuthor = objectAuthor(c.object_type, c.object_id);
  if (c.author_id !== req.user.id && objAuthor !== req.user.id) return fail(res, 40302, '无权删除');
  // 只扣减此前真正计入过的评论（audit_status=1 且 status=1），避免计数变负
  const removed = get(`SELECT COUNT(*) c FROM t_comment
    WHERE (id=? OR root_id=?) AND status=1 AND audit_status=1`, c.id, c.id).c;
  tx(() => {
    run('UPDATE t_comment SET status=3 WHERE id=? OR root_id=?', c.id, c.id);
    bumpCount(c.object_type, c.object_id, 'comment_count', -removed);
  });
  refreshUserStats(c.author_id);
  ok(res, { deleted: true });
});

// 评论点赞（PRD 7.2 专用路径）：复用通用逻辑，保证与 /likes 计数一致
r.post('/comments/:id/like', authRequired, (req, res) => {
  const cid = Number(req.params.id);
  if (!interactTarget(3, cid, req.user)) return fail(res, 40001, '评论不存在或不可互动');
  const r2 = toggleLike(req.user, 3, cid);
  if (!r2) return fail(res, 40001, '评论不存在');
  ok(res, r2);
});

// ---- 关注 / 订阅 ----
r.post('/follows', authRequired, (req, res) => {
  const tt = Number(req.body?.target_type), tid = Number(req.body?.target_id);
  if (![1, 2].includes(tt) || !tid) return fail(res, 40001, '参数不合法');
  if (tt === 1 && tid === req.user.id) return fail(res, 40001, '不能关注自己');
  if (tt === 1) {
    const target = get('SELECT id FROM t_user WHERE id=? AND is_deleted=0 AND status NOT IN (3,4,5)', tid);
    if (!target) return fail(res, 40001, '用户不存在');
    // 审计 P1-19：双向任一拉黑都不可关注
    if (get('SELECT 1 FROM t_block WHERE (user_id=? AND blocked_user_id=?) OR (user_id=? AND blocked_user_id=?)', tid, req.user.id, req.user.id, tid)) return fail(res, 40301, '无法关注');
  } else if (!get('SELECT 1 FROM t_animal WHERE id=? AND status IN (0,1)', tid)) return fail(res, 40001, '档案不存在');
  const exist = get('SELECT * FROM t_follow WHERE follower_id=? AND target_type=? AND target_id=?', req.user.id, tt, tid);
  if (exist) {
    run('DELETE FROM t_follow WHERE id=?', exist.id);
    if (tt === 1) run('UPDATE t_follow SET is_mutual=0 WHERE follower_id=? AND target_type=1 AND target_id=?', tid, req.user.id);
    else run('UPDATE t_animal SET follower_count=MAX(follower_count-1,0) WHERE id=?', tid);
    return ok(res, { followed: false });
  }
  const cnt = get('SELECT COUNT(*) c FROM t_follow WHERE follower_id=? AND target_type=1', req.user.id).c;
  if (tt === 1 && cnt >= 2000) return fail(res, 42901, '关注上限2000');
  const reverse = tt === 1 ? get('SELECT 1 FROM t_follow WHERE follower_id=? AND target_type=1 AND target_id=?', tid, req.user.id) : null;
  const mutual = reverse ? 1 : 0;
  run('INSERT INTO t_follow(follower_id,target_type,target_id,is_mutual,created_at) VALUES(?,?,?,?,?)', req.user.id, tt, tid, mutual, now());
  if (mutual) run('UPDATE t_follow SET is_mutual=1 WHERE follower_id=? AND target_type=1 AND target_id=?', tid, req.user.id);
  if (tt === 2) run('UPDATE t_animal SET follower_count=follower_count+1 WHERE id=?', tid);
  pushMessage(tt === 1 ? tid : null, 2, 1, req.user.id, 1, req.user.id, `${req.user.nickname} 关注了你`);
  ok(res, { followed: true, is_mutual: mutual });
});

function userList(rows, idKey, viewerId) {
  return rows.map(row => {
    const u = get('SELECT id,user_no,nickname,avatar_url,signature FROM t_user WHERE id=? AND is_deleted=0', row[idKey]);
    if (!u) return null;
    return { ...u, is_followed: !!get('SELECT 1 FROM t_follow WHERE follower_id=? AND target_type=1 AND target_id=?', viewerId, u.id), is_friend: isFriend(viewerId, u.id) };
  }).filter(Boolean);
}
r.get('/follows/following', authRequired, (req, res) => {
  const rows = all('SELECT * FROM t_follow WHERE follower_id=? AND target_type=1 ORDER BY created_at DESC LIMIT 100', req.user.id);
  const animals = all(`SELECT a.id,a.primary_name,a.cover_url,a.category,a.last_record_at FROM t_follow f JOIN t_animal a ON a.id=f.target_id
    WHERE f.follower_id=? AND f.target_type=2 ORDER BY f.created_at DESC LIMIT 100`, req.user.id);
  ok(res, { users: userList(rows, 'target_id', req.user.id), animals });
});
r.get('/follows/followers', authRequired, (req, res) => {
  const rows = all('SELECT * FROM t_follow WHERE target_type=1 AND target_id=? ORDER BY created_at DESC LIMIT 100', req.user.id);
  ok(res, { list: userList(rows, 'follower_id', req.user.id) });
});
// 移除粉丝（PRD 4.12 关系管理）：删除对方对我的关注，并解除互关标记
r.post('/follows/remove-follower', authRequired, (req, res) => {
  const tid = Number(req.body?.user_id);
  if (!tid || tid === req.user.id) return fail(res, 40001, '参数不合法');
  const exist = get('SELECT * FROM t_follow WHERE follower_id=? AND target_type=1 AND target_id=?', tid, req.user.id);
  if (!exist) return fail(res, 40001, '对方未关注你');
  tx(() => {
    run('DELETE FROM t_follow WHERE id=?', exist.id);
    run('UPDATE t_follow SET is_mutual=0 WHERE follower_id=? AND target_type=1 AND target_id=?', req.user.id, tid);
  });
  ok(res, { removed: true });
});
// 关注/粉丝列表可见性：1仅自己 2好友 3所有人（默认仅自己，陌生人不可查看）
function canViewFollowList(ownerId, viewerId) {
  if (viewerId && viewerId === ownerId) return true;
  const vis = get('SELECT follow_list_visibility FROM t_user_setting WHERE user_id=?', ownerId)?.follow_list_visibility ?? 1;
  if (vis === 3) return true;
  if (vis === 2 && viewerId && isFriend(viewerId, ownerId)) return true;
  return false;
}
r.get('/users/:id/following', authOptional, (req, res) => {
  const uid = Number(req.params.id);
  if (!canViewFollowList(uid, req.user?.id)) return fail(res, 40301, '对方未公开关注列表');
  const rows = all('SELECT * FROM t_follow WHERE follower_id=? AND target_type=1 ORDER BY created_at DESC LIMIT 100', uid);
  ok(res, { list: userList(rows, 'target_id', req.user?.id) });
});
r.get('/users/:id/followers', authOptional, (req, res) => {
  const uid = Number(req.params.id);
  if (!canViewFollowList(uid, req.user?.id)) return fail(res, 40301, '对方未公开粉丝列表');
  const rows = all('SELECT * FROM t_follow WHERE target_type=1 AND target_id=? ORDER BY created_at DESC LIMIT 100', uid);
  ok(res, { list: userList(rows, 'follower_id', req.user?.id) });
});

// ---- 黑名单（审计 P1-19）----
// POST /blocks 幂等拉黑（重复调用不再误解除）；解除走 DELETE /blocks/:uid。
// 拉黑即双向断开关注；双向任一拉黑在查看/关注/私信处均拦截。
r.post('/blocks', authRequired, (req, res) => {
  const tid = Number(req.body?.user_id);
  if (!tid || tid === req.user.id) return fail(res, 40001, '参数不合法');
  if (!get('SELECT id FROM t_user WHERE id=? AND is_deleted=0', tid)) return fail(res, 40001, '用户不存在');
  const exist = get('SELECT * FROM t_block WHERE user_id=? AND blocked_user_id=?', req.user.id, tid);
  if (exist) return ok(res, { blocked: true });
  tx(() => {
    run('INSERT INTO t_block(user_id,blocked_user_id,created_at) VALUES(?,?,?)', req.user.id, tid, now());
    run('DELETE FROM t_follow WHERE (follower_id=? AND target_type=1 AND target_id=?) OR (follower_id=? AND target_type=1 AND target_id=?)', req.user.id, tid, tid, req.user.id);
    run('UPDATE t_follow SET is_mutual=0 WHERE (follower_id=? AND target_id=?) OR (follower_id=? AND target_id=?)', req.user.id, tid, tid, req.user.id);
  });
  ok(res, { blocked: true });
});
r.delete('/blocks/:uid', authRequired, (req, res) => {
  const tid = Number(req.params.uid);
  if (!tid || tid === req.user.id) return fail(res, 40001, '参数不合法');
  run('DELETE FROM t_block WHERE user_id=? AND blocked_user_id=?', req.user.id, tid);
  ok(res, { blocked: false });
});
r.get('/blocks', authRequired, (req, res) => {
  const rows = all('SELECT * FROM t_block WHERE user_id=? ORDER BY created_at DESC', req.user.id);
  ok(res, { list: userList(rows, 'blocked_user_id', req.user.id) });
});

// ---- 消息 ----
// 消息对象导航信息：点击消息可跳回原帖/档案/评论所属内容
function messageTarget(m) {
  if (m.object_type === 1) {
    const p = get('SELECT id,title,content FROM t_post WHERE id=? AND status=1', m.object_id);
    return p ? { type: 1, id: p.id, title: p.title || [...p.content].slice(0, 20).join('') } : null;
  }
  if (m.object_type === 2) {
    const a = get('SELECT id,primary_name FROM t_animal WHERE id=?', m.object_id);
    return a ? { type: 2, id: a.id, title: a.primary_name } : null;
  }
  if (m.object_type === 3) {
    const c = get('SELECT object_type,object_id FROM t_comment WHERE id=? AND status=1', m.object_id);
    return c ? messageTarget({ object_type: c.object_type, object_id: c.object_id }) : null;
  }
  // 审计 P1-23/25：领养/求助消息可点击跳转到对应详情
  if (m.object_type === 5) {
    const a = get('SELECT id,animal_id FROM t_adoption WHERE id=?', m.object_id);
    if (!a) return null;
    const an = get('SELECT primary_name FROM t_animal WHERE id=?', a.animal_id);
    return { type: 5, id: a.id, title: an ? `领养：${an.primary_name}` : '领养信息' };
  }
  if (m.object_type === 6) {
    const h = get('SELECT id,description FROM t_help_request WHERE id=?', m.object_id);
    return h ? { type: 6, id: h.id, title: [...h.description].slice(0, 20).join('') } : null;
  }
  return null;
}
const MSG_VERB = { 1: '赞了', 2: '收藏了' };
const OBJ_NAME = { 1: '帖子', 2: '档案', 3: '评论', 4: '评价' };
// 点赞/收藏同类合并（PRD 4.11）：同一对象同一动作的多条消息合并为「××等N人赞了你的帖子」
function mergeInteractions(rows) {
  const groups = new Map();
  const singles = [];
  for (const m of rows) {
    if (m.type === 1 && (m.sub_type === 1 || m.sub_type === 2)) {
      const key = `${m.sub_type}|${m.object_type}|${m.object_id}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(m);
    } else singles.push(m);
  }
  const merged = [];
  for (const arr of groups.values()) {
    arr.sort((a, b) => b.created_at - a.created_at);
    const head = arr[0];
    const actors = [];
    for (const m of arr) {
      if (m.actor_id && !actors.some(a => a.id === m.actor_id)) {
        const u = get('SELECT id,nickname,avatar_url FROM t_user WHERE id=?', m.actor_id);
        if (u) actors.push(u);
      }
    }
    const latest = arr[0].created_at;
    const text = `${actors[0]?.nickname || '有人'}${arr.length > 1 ? ` 等${arr.length}人` : ''} ${MSG_VERB[head.sub_type]}你的${OBJ_NAME[head.object_type] || '内容'}`;
    merged.push({
      id: head.id, type: 1, sub_type: head.sub_type, merged: arr.length > 1, count: arr.length,
      actors, actor: actors[0] || null, object_type: head.object_type, object_id: head.object_id,
      content: text, target: messageTarget(head), is_read: arr.every(m => m.is_read) ? 1 : 0,
      created_at: latest, ids: arr.map(m => m.id),
    });
  }
  return [...merged, ...singles.map(m => ({
    ...m, merged: false, count: 1, actor: m.actor_id ? get('SELECT id,nickname,avatar_url FROM t_user WHERE id=?', m.actor_id) : null,
    actors: m.actor_id ? [get('SELECT id,nickname,avatar_url FROM t_user WHERE id=?', m.actor_id)].filter(Boolean) : [],
    target: messageTarget(m), ids: [m.id],
  }))].sort((a, b) => b.created_at - a.created_at);
}
r.get('/messages', authRequired, (req, res) => {
  const type = Number(req.query.type) || 0;
  const limit = Math.min(Number(req.query.limit) || 20, 50);
  // 审计 P2-16：复合游标 created_at:id——同毫秒多条消息不再被 created_at<? 整批跳过
  let cAt = 0, cId = 0;
  const raw = String(req.query.cursor || '');
  if (raw.includes(':')) { [cAt, cId] = raw.split(':').map(Number); }
  else cAt = Number(raw) || 0; // 兼容旧纯时间戳游标
  const cursorCond = cAt ? (cId ? 'AND (created_at<? OR (created_at=? AND id<?))' : 'AND created_at<?') : '';
  const cursorParams = cAt ? (cId ? [cAt, cAt, cId] : [cAt]) : [];
  // 合并会压缩条数，故按游标取原始行，合并后截取 limit 条
  const rows = all(`SELECT * FROM t_message WHERE receiver_id=? ${type ? 'AND type=?' : ''} ${cursorCond}
    ORDER BY created_at DESC, id DESC LIMIT 300`, req.user.id, ...(type ? [type] : []), ...cursorParams);
  const merged = mergeInteractions(rows).sort((a, b) => b.created_at - a.created_at || b.id - a.id);
  const list = merged.slice(0, limit);
  const last = list[list.length - 1];
  const next_cursor = merged.length > limit && last ? `${last.created_at}:${last.id}` : null;
  const unread = all('SELECT type, COUNT(*) c FROM t_message WHERE receiver_id=? AND is_read=0 AND type!=3 GROUP BY type', req.user.id);
  const map = Object.fromEntries(unread.map(u => [u.type, u.c]));
  // 审计 P1-16：私信未读统一以 t_dm 为准（聊天已读即清，红点口径一致）
  map[3] = get('SELECT COUNT(*) c FROM t_dm WHERE receiver_id=? AND is_read=0 AND status=1', req.user.id).c;
  ok(res, { list, next_cursor, unread: map });
});
r.post('/messages/read', authRequired, (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Boolean).slice(0, 100) : [];
  const type = Number(req.body?.type) || 0;
  if (ids.length) {
    run(`UPDATE t_message SET is_read=1 WHERE receiver_id=? AND id IN (${ids.map(() => '?').join(',')})`, req.user.id, ...ids);
  } else if (type) run('UPDATE t_message SET is_read=1 WHERE receiver_id=? AND type=?', req.user.id, type);
  else run('UPDATE t_message SET is_read=1 WHERE receiver_id=?', req.user.id);
  ok(res, { read: true });
});

export default r;