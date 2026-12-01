import { Router } from 'express';
import { get, all, run, now } from '../db.js';
import { ok, fail, authRequired, authOptional, distanceMeters, isFriend } from '../util.js';
import { shapePostCard, findCity } from './users.js';

const r = Router();

// 运营位（PRD 6.10 t_banner）：slot 1 首页横幅／2 今日观察位／3 图鉴入口；生效时间+城市定向
r.get('/banners', (req, res) => {
  const slot = Number(req.query.slot) || 1;
  const cityId = Number(req.query.city_id) || 0;
  const t = now();
  const rows = all(`SELECT * FROM t_banner WHERE slot=? AND status=1 AND start_at<=? AND end_at>=?
    AND (city_id IS NULL OR city_id=?) ORDER BY sort ASC, id ASC LIMIT 20`, slot, t, t, cityId);
  ok(res, {
    list: rows.map(b => ({ id: b.id, title: b.title, image_url: b.image_url, link_type: b.link_type, link_value: b.link_value })),
  });
});

// 推荐流：冷启动 地理优先+时间+互动 混合；关闭个性化→时间倒序（PRD 4.2 / 4.17）
r.get('/feed/recommend', authOptional, (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 10, 20);
  const offset = Number(req.query.cursor) || 0;
  const lng = Number(req.query.lng) || null, lat = Number(req.query.lat) || null;
  const personalized = req.user
    ? (get('SELECT personalized_rec FROM t_user_setting WHERE user_id=?', req.user.id)?.personalized_rec ?? 1)
    : 1;

  // 审计 P2-16：非个性化直接 SQL 分页（不再固定取 300 条内存切片）；
  // 个性化打分窗口扩到 1000 条并只取候选列，深翻页仍可继续
  if (!personalized) {
    const rows = all(`SELECT * FROM t_post WHERE visibility=3 AND status=1 AND audit_status=1
      ORDER BY publish_at DESC LIMIT ? OFFSET ?`, limit + 1, offset);
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    return ok(res, { list: page.map(shapePostCard), next_cursor: hasMore ? offset + limit : null });
  }
  const rows = all(`SELECT id, author_id, animal_id, location_id, location_show, lng, lat, type, title, content,
    like_count, comment_count, favorite_count, visibility, publish_at
    FROM t_post WHERE visibility=3 AND status=1 AND audit_status=1
    ORDER BY publish_at DESC LIMIT 1000`);
  const nowMs = now();
  const scored = rows.map(p => {
    const ageHours = Math.max(1, (nowMs - p.publish_at) / 3600_000);
    let score = 100 / Math.pow(ageHours + 2, 0.8);
    score += Math.log2(1 + p.like_count * 2 + p.comment_count * 3 + p.favorite_count * 2);
    if (lng && lat && p.lng && p.lat && p.location_show === 1) {
      const d = distanceMeters(lng, lat, p.lng, p.lat);
      if (d < 1000) score += 30; else if (d < 3000) score += 20; else if (d < 10000) score += 10;
    }
    if (req.user && p.author_id === req.user.id) score -= 5;
    return { p, score };
  });
  scored.sort((a, b) => b.score - a.score);
  const list = scored.map(s => s.p);
  const page = list.slice(offset, offset + limit);
  ok(res, { list: page.map(shapePostCard), next_cursor: offset + limit < list.length ? offset + limit : null });
});

// 关注流：关注用户公开/好友帖 + 订阅档案新记录
r.get('/feed/following', authRequired, (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 10, 20);
  const offset = Number(req.query.cursor) || 0;
  const followed = all('SELECT target_id FROM t_follow WHERE follower_id=? AND target_type=1', req.user.id).map(x => x.target_id);
  const subs = all('SELECT target_id FROM t_follow WHERE follower_id=? AND target_type=2', req.user.id).map(x => x.target_id);
  if (!followed.length && !subs.length) return ok(res, { list: [], next_cursor: null });
  let rows = [];
  if (followed.length) {
    const ph = followed.map(() => '?').join(',');
    rows = all(`SELECT * FROM t_post WHERE author_id IN (${ph}) AND status=1 AND audit_status=1
      AND (visibility=3 OR (visibility=2 AND author_id IN (
        SELECT a.target_id FROM t_follow a JOIN t_follow b ON a.follower_id=b.target_id AND a.target_id=b.follower_id
        WHERE a.follower_id=? AND a.target_type=1 AND b.target_type=1)))
      ORDER BY publish_at DESC LIMIT 200`, ...followed, req.user.id);
  }
  if (subs.length) {
    const ph = subs.map(() => '?').join(',');
    const subPosts = all(`SELECT * FROM t_post WHERE animal_id IN (${ph}) AND visibility=3 AND status=1 AND audit_status=1
      ORDER BY publish_at DESC LIMIT 100`, ...subs);
    const ids = new Set(rows.map(x => x.id));
    rows = rows.concat(subPosts.filter(x => !ids.has(x.id)));
  }
  rows.sort((a, b) => b.publish_at - a.publish_at);
  const page = rows.slice(offset, offset + limit);
  ok(res, { list: page.map(shapePostCard), next_cursor: offset + limit < rows.length ? offset + limit : null });
});

// 今日观察：本城市近7天记录增长快的档案
r.get('/feed/today', authOptional, (req, res) => {
  const cityId = Number(req.query.city_id) || null;
  const weekAgo = now() - 7 * 86400_000;
  let animals = all(`SELECT a.*, (SELECT COUNT(*) FROM t_post p WHERE p.animal_id=a.id AND p.visibility=3
    AND p.status=1 AND p.audit_status=1 AND p.publish_at>=?) recent_cnt
    FROM t_animal a WHERE a.status IN (0,1) AND a.lifecycle IN (1,2) AND a.post_count>0`, weekAgo);
  if (cityId) {
    animals = animals.filter(a => {
      const loc = a.location_id ? get('SELECT * FROM t_location WHERE id=?', a.location_id) : null;
      return loc && findCity(loc)?.id === cityId;
    });
  }
  animals.sort((a, b) => b.recent_cnt - a.recent_cnt || b.last_record_at - a.last_record_at);
  ok(res, {
    list: animals.slice(0, 6).map(a => ({
      id: a.id, primary_name: a.primary_name, cover_url: a.cover_url, category: a.category,
      recent_cnt: a.recent_cnt, rating_avg: a.rating_avg, last_record_at: a.last_record_at,
    })),
  });
});

// 论坛：分类+排序，不做个性化（PRD 4.6）
r.get('/forum/posts', authOptional, (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 10, 20);
  const offset = Number(req.query.cursor) || 0;
  const category = req.query.category || 'all';
  const sort = req.query.sort || (category === 'hot' ? 'hot' : 'new');
  // 审计 P2-16：分页下推 SQL，不再固定 300 条内存切片
  const tagCategories = { science: '科普', help: '求助', adoption: '领养' };
  const order = `${sort === 'hot' ? 'like_count DESC,' : ''} publish_at DESC`;
  let rows;
  if (tagCategories[category]) {
    rows = all(`SELECT p.* FROM t_post p
      JOIN t_post_tag pt ON pt.post_id=p.id JOIN t_tag t ON t.id=pt.tag_id
      WHERE t.name=? AND p.visibility=3 AND p.status=1 AND p.audit_status=1
      ORDER BY ${sort === 'hot' ? 'p.like_count DESC,' : ''} p.publish_at DESC LIMIT ? OFFSET ?`,
      tagCategories[category], limit + 1, offset);
  } else {
    rows = all(`SELECT * FROM t_post WHERE visibility=3 AND status=1 AND audit_status=1
      ORDER BY ${order} LIMIT ? OFFSET ?`, limit + 1, offset);
  }
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  ok(res, { list: page.map(shapePostCard), next_cursor: hasMore ? offset + limit : null });
});

export default r;