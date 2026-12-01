import { Router } from 'express';
import { get, all, run, now } from '../db.js';
import { ok, fail, authRequired, authOptional } from '../util.js';
import { shapePostCard } from './users.js';

const r = Router();

r.get('/search', authOptional, (req, res) => {
  const q = (req.query.q || '').trim();
  const type = req.query.type || 'all';
  if (!q) return ok(res, { posts: [], animals: [], users: [], tags: [] });
  if (req.user) {
    run('INSERT INTO t_search_history(user_id,keyword,created_at) VALUES(?,?,?)', req.user.id, q.slice(0, 30), now());
    run(`DELETE FROM t_search_history WHERE user_id=? AND id NOT IN (
      SELECT id FROM t_search_history WHERE user_id=? ORDER BY created_at DESC LIMIT 10)`, req.user.id, req.user.id);
  }
  // 审计 P2-9：返回真实 total（tab 计数不再失真），支持按 type+offset 翻页
  const like = `%${q}%`;
  const limit = Math.min(Number(req.query.limit) || 20, 50);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const result = {};
  const totals = {};
  const POST_W = 'visibility=3 AND status=1 AND audit_status=1 AND (title LIKE ? OR content LIKE ?)';
  const ANIMAL_W = `a.status IN (0,1) AND a.lifecycle!=5 AND (a.primary_name LIKE ? OR a.custom_species LIKE ? OR n.name LIKE ?)`;
  const byNo = /^[\w]{10}$/.test(q);
  const USER_W = 'u.is_deleted=0 AND u.status NOT IN (3,5) AND (u.nickname LIKE ? OR (u.user_no=? AND COALESCE(s.searchable_by_no,1)=1))';
  const TAG_W = 'name LIKE ? AND status=1';
  if (type === 'all' || type === 'posts') {
    totals.posts = get(`SELECT COUNT(*) c FROM t_post WHERE ${POST_W}`, like, like).c;
    result.posts = all(`SELECT * FROM t_post WHERE ${POST_W} ORDER BY publish_at DESC LIMIT ? OFFSET ?`, like, like, limit, offset).map(shapePostCard);
  }
  if (type === 'all' || type === 'animals') {
    totals.animals = get(`SELECT COUNT(DISTINCT a.id) c FROM t_animal a LEFT JOIN t_animal_name n ON n.animal_id=a.id WHERE ${ANIMAL_W}`, like, like, like).c;
    result.animals = all(`SELECT DISTINCT a.* FROM t_animal a LEFT JOIN t_animal_name n ON n.animal_id=a.id
      WHERE ${ANIMAL_W} ORDER BY a.last_record_at DESC LIMIT ? OFFSET ?`, like, like, like, limit, offset).map(a => ({
        id: a.id, primary_name: a.primary_name, cover_url: a.cover_url, category: a.category,
        rating_avg: a.rating_avg, rating_count: a.rating_count, post_count: a.post_count, last_record_at: a.last_record_at,
      }));
  }
  if (type === 'all' || type === 'users') {
    totals.users = get(`SELECT COUNT(*) c FROM t_user u LEFT JOIN t_user_setting s ON s.user_id=u.id WHERE ${USER_W}`, like, byNo ? q : '').c;
    result.users = all(`SELECT u.* FROM t_user u LEFT JOIN t_user_setting s ON s.user_id=u.id
      WHERE ${USER_W} LIMIT ? OFFSET ?`, like, byNo ? q : '', limit, offset).map(u => ({ id: u.id, user_no: u.user_no, nickname: u.nickname, avatar_url: u.avatar_url, signature: u.signature }));
  }
  if (type === 'all' || type === 'tags') {
    totals.tags = get(`SELECT COUNT(*) c FROM t_tag WHERE ${TAG_W}`, like).c;
    result.tags = all(`SELECT * FROM t_tag WHERE ${TAG_W} ORDER BY use_count DESC LIMIT ? OFFSET ?`, like, limit, offset);
  }
  ok(res, { ...result, totals });
});

r.get('/search/suggest', authOptional, (req, res) => {
  const history = req.user
    ? all('SELECT DISTINCT keyword FROM t_search_history WHERE user_id=? ORDER BY created_at DESC LIMIT 8', req.user.id).map(x => x.keyword)
    : [];
  const hotTags = all('SELECT name FROM t_tag WHERE status=1 ORDER BY use_count DESC LIMIT 8').map(x => x.name);
  const hotAnimals = all(`SELECT id,primary_name FROM t_animal WHERE status IN (0,1) AND lifecycle=1 AND post_count>0
    ORDER BY last_record_at DESC LIMIT 5`);
  ok(res, { history, hot_tags: hotTags, hot_animals: hotAnimals });
});

r.delete('/search/history', authRequired, (req, res) => {
  run('DELETE FROM t_search_history WHERE user_id=?', req.user.id);
  ok(res, { cleared: true });
});

// 标签下的帖子
r.get('/tags/:name/posts', authOptional, (req, res) => {
  const tag = get('SELECT * FROM t_tag WHERE name=? AND status=1', req.params.name);
  if (!tag) return ok(res, { list: [], next_cursor: null });
  const limit = Math.min(Number(req.query.limit) || 10, 20);
  const offset = Number(req.query.cursor) || 0;
  const rows = all(`SELECT p.* FROM t_post p JOIN t_post_tag pt ON pt.post_id=p.id
    WHERE pt.tag_id=? AND p.visibility=3 AND p.status=1 AND p.audit_status=1
    ORDER BY p.publish_at DESC LIMIT ? OFFSET ?`, tag.id, limit, offset);
  ok(res, { tag, list: rows.map(shapePostCard), next_cursor: rows.length === limit ? offset + limit : null });
});

export default r;