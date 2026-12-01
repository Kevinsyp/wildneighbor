import { Router } from 'express';
import { get, all, run, now, tx } from '../db.js';
import { ok, fail, authRequired, authOptional, requireStr, strLen, geohashEncode, hitSensitive, canViewPost, pushMessage, isFriend, teenBlocked, distanceMeters, checkPublish } from '../util.js';
import { locationLabel, findCity } from './locations.js';
import { createAnimalCore } from './animals.js';
import { recomputeAnimalRating, recomputeAnimalCounts, refreshTemperHealth, refreshUserStats } from '../aggregate.js';

const r = Router();

function dayStart() { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }

// 发布频率（PRD 5.6）：记录Ta 20/日、同档案 3/日、随手记 10/日；受处罚账号减半。
// status：0 正常／1 限制发布／2 禁言／3 封禁／4 注销冷静期／5 已注销
function checkRate(user, type, animalId) {
  if (user.status === 2) throw Object.assign(new Error('账号已被禁言，暂不能发布'), { code: 40301 });
  if (user.status === 4) throw Object.assign(new Error('账号处于注销冷静期，请先登录撤销注销'), { code: 40003 });
  const half = user.status === 1 ? 0.5 : 1;
  const dayCnt = get('SELECT COUNT(*) c FROM t_post WHERE author_id=? AND type=? AND created_at>=? AND status!=3', user.id, type, dayStart()).c;
  const limit = Math.floor((type === 1 ? 20 : 10) * half);
  if (dayCnt >= limit) throw Object.assign(new Error(type === 1 ? '今日记录Ta已达上限' : '今日随手记已达上限'), { code: 42901 });
  if (type === 1 && animalId) {
    const ac = get('SELECT COUNT(*) c FROM t_post WHERE author_id=? AND animal_id=? AND created_at>=? AND status!=3', user.id, animalId, dayStart()).c;
    if (ac >= Math.floor(3 * half)) throw Object.assign(new Error('同一档案每日最多3条记录，可合并为一次记录'), { code: 42901 });
  }
}

// 重复内容检测（PRD 5.6-2）：同档案同位置、正文相似度>85% 的连续提交需二次确认。
// 用字符二元组 Dice 系数近似相似度，避免引入外部分词依赖。
function bigrams(s) {
  const t = [...String(s || '').replace(/\s+/g, '')];
  const set = new Map();
  for (let i = 0; i < t.length - 1; i++) {
    const g = t[i] + t[i + 1];
    set.set(g, (set.get(g) || 0) + 1);
  }
  return set;
}
function similarity(a, b) {
  const A = bigrams(a), B = bigrams(b);
  let inter = 0, na = 0, nb = 0;
  for (const v of A.values()) na += v;
  for (const v of B.values()) nb += v;
  if (!na || !nb) return 0;
  for (const [g, v] of A) inter += Math.min(v, B.get(g) || 0);
  return (2 * inter) / (na + nb);
}
function findDuplicateContent(user, animalId, locationId, content, media) {
  const recent = all(`SELECT id,content,location_id,animal_id FROM t_post
    WHERE author_id=? AND status!=3 AND created_at>=? ORDER BY id DESC LIMIT 10`,
    user.id, now() - 3600_000);
  for (const p of recent) {
    const sameTarget = (animalId || null) === (p.animal_id || null);
    const sameLoc = (locationId || null) === (p.location_id || null);
    if (sameTarget && sameLoc && similarity(content, p.content) > 0.85) {
      return { post_id: p.id, reason: 'content' };
    }
  }
  // 同一图片 1 小时内重复使用
  const urls = (media || []).map(m => m.url).filter(Boolean);
  for (const u of urls) {
    const hit = get(`SELECT m.post_id FROM t_post_media m JOIN t_post p ON p.id=m.post_id
      WHERE m.url=? AND p.author_id=? AND p.status!=3 AND p.created_at>=? LIMIT 1`, u, user.id, now() - 3600_000);
    if (hit) return { post_id: hit.post_id, reason: 'image' };
  }
  return null;
}

function validateBody(b) {
  const type = Number(b.type);
  if (![1, 2].includes(type)) throw Object.assign(new Error('帖子类型不合法'), { code: 40001 });
  const content = requireStr(b.content, '正文', 1000);
  let title = null;
  if (b.title) title = requireStr(b.title, '标题', 30);
  const visibility = [1, 2, 3].includes(Number(b.visibility)) ? Number(b.visibility) : 3;
  const media = Array.isArray(b.media) ? b.media : [];
  const images = media.filter(m => m.media_type === 1);
  const videos = media.filter(m => m.media_type === 2);
  if (images.length > 20) throw Object.assign(new Error('图片最多20张'), { code: 40002 });
  if (videos.length > 1) throw Object.assign(new Error('视频最多1条'), { code: 40002 });
  const tags = Array.isArray(b.tags) ? b.tags.slice(0, 5).map(t => requireStr(String(t), '标签', 12)) : [];
  return { type, content, title, visibility, media, tags };
}

function attachTags(postId, tags) {
  for (const name of tags) {
    if (hitSensitive(name)) throw Object.assign(new Error(`标签「${name}」含违规词`), { code: 60001 });
    let tag = get('SELECT * FROM t_tag WHERE name=?', name);
    if (!tag) {
      const info = run('INSERT INTO t_tag(name,type,use_count,status,created_at) VALUES(?,2,0,1,?)', name, now());
      tag = get('SELECT * FROM t_tag WHERE id=?', Number(info.lastInsertRowid));
    }
    if (tag.status === 2) throw Object.assign(new Error(`标签「${name}」不可用`), { code: 60001 });
    run('INSERT OR IGNORE INTO t_post_tag(post_id,tag_id,created_at) VALUES(?,?,?)', postId, tag.id, now());
    run('UPDATE t_tag SET use_count=use_count+1 WHERE id=?', tag.id);
  }
}

function linkAnimal(post, animalId, rating, ratingContent, health, temper) {
  const a = get('SELECT * FROM t_animal WHERE id=?', animalId);
  if (!a) throw Object.assign(new Error('档案不存在'), { code: 40001 });
  if (a.status === 2 || a.status === 3 || a.merged_to) throw Object.assign(new Error('档案已被合并，请重新选择'), { code: 40902 });
  if (a.status === 4) throw Object.assign(new Error('档案已封禁'), { code: 40301 });
  if (a.lifecycle === 5) throw Object.assign(new Error('它已离开，纪念页不接受新记录'), { code: 40003 });
  run('UPDATE t_post SET animal_id=? WHERE id=?', animalId, post.id);
  if (rating != null) {
    run(`INSERT INTO t_rating(post_id,animal_id,user_id,score,content,visible,is_counted,created_at,updated_at)
      VALUES(?,?,?,?,?,?,1,?,?)`,
      post.id, animalId, post.author_id, rating, ratingContent || null, post.visibility === 3 ? 1 : 0, now(), now());
  }
  if (post.visibility === 3 && post.audit_status === 1) {
    run('UPDATE t_animal SET last_record_at=?, lifecycle=CASE WHEN lifecycle IN (2,3) THEN 1 ELSE lifecycle END, updated_at=? WHERE id=?', now(), now(), animalId);
    if (post.location_id) {
      run(`INSERT INTO t_animal_location(animal_id,location_id,lng,lat,record_count,last_record_at) VALUES(?,?,?,?,1,?)
        ON CONFLICT(animal_id,location_id) DO UPDATE SET record_count=record_count+1, last_record_at=excluded.last_record_at`,
        animalId, post.location_id, post.lng, post.lat, now());
    }
    recomputeAnimalCounts(animalId);
    refreshTemperHealth(animalId);
    // 订阅者聚合通知：每档案每日至多1条
    const subs = all('SELECT follower_id FROM t_follow WHERE target_type=2 AND target_id=?', animalId);
    for (const s of subs) {
      const today = get(`SELECT 1 FROM t_message WHERE receiver_id=? AND type=2 AND object_type=2 AND object_id=? AND created_at>=?`, s.follower_id, animalId, dayStart());
      if (!today) pushMessage(s.follower_id, 1, 6, post.author_id, 2, animalId, `你订阅的「${a.primary_name}」有新记录`);
    }
  }
  recomputeAnimalRating(animalId);
}

// 发布帖子（幂等）
r.post('/posts', authRequired, (req, res) => {
  const b = req.body || {};
  const uuid = String(b.uuid || '').replace(/-/g, '').slice(0, 32);
  if (!uuid) return fail(res, 40001, '缺少幂等号');
  const dup = get('SELECT * FROM t_post WHERE uuid=?', uuid);
  if (dup) return ok(res, { id: dup.id, duplicate: true });

  const pubErr = checkPublish(req.user);
  if (pubErr) return fail(res, 40103, pubErr);
  const teenMsg = teenBlocked(req.user, 'night');
  if (teenMsg) return fail(res, 40301, teenMsg);

  let v;
  try {
    v = validateBody(b);
    checkRate(req.user, v.type, Number(b.animal_id) || null);
  } catch (e) { return fail(res, e.code || 40001, e.message); }

  let loc = null, lng = null, lat = null;
  if (b.location_id) {
    loc = get('SELECT * FROM t_location WHERE id=?', Number(b.location_id));
    if (!loc) return fail(res, 40001, '位置不存在');
    lng = b.lng != null ? Number(b.lng) : loc.lng;
    lat = b.lat != null ? Number(b.lat) : loc.lat;
  }
  if (v.type === 1) {
    if (!loc) return fail(res, 40001, '记录Ta必须选择位置');
    if (!b.animal_id && !b.new_animal) return fail(res, 40001, '记录Ta必须关联档案');
    const rating = Number(b.rating);
    if (b.rating == null || isNaN(rating) || rating < 0 || rating > 5 || Math.round(rating * 2) !== rating * 2)
      return fail(res, 40001, '评分必填，0—5分，0.5步进');
    if (b.rating_content && strLen(b.rating_content) > 200) return fail(res, 40002, '评价上限200字');
  }

  // 重复内容需二次确认（PRD 5.6-2），客户端带 confirm_duplicate=1 重试同一幂等号
  if (!b.confirm_duplicate) {
    const dupContent = findDuplicateContent(req.user, Number(b.animal_id) || null, loc?.id || null, v.content, v.media);
    if (dupContent) {
      return fail(res, 40901, dupContent.reason === 'image'
        ? '这张图片1小时内已用过，确认继续发布吗？'
        : '内容与刚才发布的记录高度相似，确认继续发布吗？');
    }
  }

  // 定位可信度（PRD 5.6-3）：手动选点与设备定位偏差>5km 打标降权，不拦截
  let locationTrusted = 1;
  if (b.device_lng != null && b.device_lat != null && lng != null && lat != null) {
    if (distanceMeters(Number(b.device_lng), Number(b.device_lat), lng, lat) > 5000) locationTrusted = 0;
  }

  const sensitive = hitSensitive(v.content) || hitSensitive(v.title || '');
  const auditStatus = sensitive ? 0 : 1; // 命中风险先发后审，仅本人可见
  const locationShow = b.location_show === undefined ? req.user.default_location_show : (b.location_show ? 1 : 0);

  let postId;
  try {
    postId = tx(() => {
      const info = run(`INSERT INTO t_post(uuid,author_id,type,title,content,location_id,location_show,lng,lat,geohash,
        visibility,rating,animal_health,animal_temper,rating_visible,location_trusted,audit_status,status,publish_at,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`,
        uuid, req.user.id, v.type, v.title, v.content, loc?.id || null, locationShow, lng, lat,
        lng != null && lat != null ? geohashEncode(lng, lat) : null,
        v.visibility, v.type === 1 ? Number(b.rating) : null,
        b.animal_health ? Number(b.animal_health) : null, b.animal_temper ? Number(b.animal_temper) : null,
        v.visibility === 3 ? 1 : 0, locationTrusted, auditStatus, now(), now(), now());
      const pid = Number(info.lastInsertRowid);
      v.media.forEach((m, i) => {
        run(`INSERT INTO t_post_media(post_id,media_type,url,cover_url,width,height,duration,size,sort,audit_status,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,1,?)`,
          pid, m.media_type === 2 ? 2 : 1, String(m.url).slice(0, 255), m.cover_url || null,
          m.width || null, m.height || null, m.duration || null, m.size || null, i + 1, now());
      });
      attachTags(pid, v.tags);
      if (v.type === 1) {
        // P1-8：新档案在同一事务内创建，发帖失败整体回滚，不留孤儿档案；
        // 建档查重：同位置50米内同类同名档案直接复用，避免重试/重复提交建出重复档案
        let animalId = Number(b.animal_id) || null;
        if (!animalId && b.new_animal) {
          const na = b.new_animal;
          const near = all(`SELECT * FROM t_animal WHERE creator_id=? AND category=? AND primary_name=? AND status IN (0,1)`,
            req.user.id, Number(na.category), String(na.name || '').trim());
          const reuse = near.find(x => x.lng != null && lng != null && distanceMeters(lng, lat, x.lng, x.lat) <= 50);
          animalId = reuse ? reuse.id : createAnimalCore(req.user, na);
        }
        linkAnimal({ id: pid, author_id: req.user.id, visibility: v.visibility, audit_status: auditStatus, location_id: loc.id, lng, lat },
          animalId, Number(b.rating), b.rating_content, b.animal_health, b.animal_temper);
        const cotags = Array.isArray(b.cotags) ? b.cotags.slice(0, 3) : [];
        cotags.forEach((cid, i) => {
          if (Number(cid) !== animalId && get('SELECT 1 FROM t_animal WHERE id=? AND status IN (0,1)', Number(cid)))
            run('INSERT OR IGNORE INTO t_post_cotag(post_id,animal_id,sort,created_at) VALUES(?,?,?,?)', pid, Number(cid), i + 1, now());
        });
      }
      if (sensitive) {
        run(`INSERT INTO t_audit_record(object_type,object_id,source,action,reason,operator_type,created_at)
          VALUES(?,1,1,2,?,1,?)`, pid, `命中敏感词：${sensitive}`, now());
      }
      return pid;
    });
  } catch (e) { return fail(res, e.code || 50001, e.message); }
  if (b.draft_id) run('DELETE FROM t_draft WHERE id=? AND user_id=?', Number(b.draft_id), req.user.id);
  refreshUserStats(req.user.id);
  ok(res, { id: postId, audit_status: auditStatus, under_review: auditStatus === 0 });
});

function postDetail(p, viewer) {
  const author = get('SELECT id,user_no,nickname,avatar_url,signature FROM t_user WHERE id=?', p.author_id);
  const media = all('SELECT id,media_type,url,cover_url,width,height,duration,sort FROM t_post_media WHERE post_id=? ORDER BY sort', p.id);
  const tags = all('SELECT t.id,t.name FROM t_tag t JOIN t_post_tag pt ON pt.tag_id=t.id WHERE pt.post_id=?', p.id);
  let animal = null;
  if (p.animal_id) {
    const a = get('SELECT * FROM t_animal WHERE id=?', p.animal_id);
    if (a) animal = {
      id: a.id, primary_name: a.primary_name, category: a.category, cover_url: a.cover_url,
      rating_avg: a.rating_avg, rating_count: a.rating_count, dominant_temper: a.dominant_temper,
      current_health: a.current_health, lifecycle: a.lifecycle, last_record_at: a.last_record_at,
    };
  }
  const cotags = all(`SELECT a.id,a.primary_name,a.cover_url FROM t_post_cotag c JOIN t_animal a ON a.id=c.animal_id WHERE c.post_id=? ORDER BY c.sort`, p.id);
  const loc = p.location_id ? get('SELECT * FROM t_location WHERE id=?', p.location_id) : null;
  let locLabel = null, locCity = null;
  if (loc) {
    const city = findCity(loc);
    locCity = city?.name || null;
    locLabel = p.location_show === 0 ? locCity : locationLabel(loc.id);
  }
  const isAuthor = viewer?.id === p.author_id;
  return {
    id: p.id, type: p.type, title: p.title, content: p.content,
    author: { ...author, is_followed: viewer ? !!get('SELECT 1 FROM t_follow WHERE follower_id=? AND target_type=1 AND target_id=?', viewer.id, p.author_id) : false },
    media, tags, animal, cotags,
    location_id: p.location_id, location_label: locLabel, location_city: locCity, location_show: p.location_show,
    visibility: p.visibility, rating: p.rating, animal_health: p.animal_health, animal_temper: p.animal_temper,
    audit_status: p.audit_status, status: p.status,
    like_count: p.like_count, comment_count: p.comment_count, favorite_count: p.favorite_count, view_count: p.view_count,
    is_liked: viewer ? !!get('SELECT 1 FROM t_like WHERE user_id=? AND object_type=1 AND object_id=?', viewer.id, p.id) : false,
    is_favorited: viewer ? !!get('SELECT 1 FROM t_favorite WHERE user_id=? AND object_type=1 AND object_id=?', viewer.id, p.id) : false,
    can_edit: isAuthor && p.status === 1,
    is_author: isAuthor, publish_at: p.publish_at, created_at: p.created_at,
  };
}

r.get('/posts/:id', authOptional, (req, res) => {
  const p = get('SELECT * FROM t_post WHERE id=?', Number(req.params.id));
  if (!p || p.status === 3) return fail(res, 40001, '帖子不存在');
  if (!canViewPost(p, req.user)) return fail(res, 40301, '无权查看该内容');
  run('UPDATE t_post SET view_count=view_count+1 WHERE id=?', p.id);
  ok(res, postDetail(p, req.user));
});

// 帖子编辑：标题/正文/标签/位置随时可改（改动内容重新过审）；补挂档案、可见范围等随时可改
r.patch('/posts/:id', authRequired, (req, res) => {
  const p = get('SELECT * FROM t_post WHERE id=? AND status=1', Number(req.params.id));
  if (!p) return fail(res, 40001, '帖子不存在');
  if (p.author_id !== req.user.id) return fail(res, 40302, '非作者不可编辑');
  const b = req.body || {};
  const oldAnimal = p.animal_id;

  // 内容编辑：标题/正文/标签/位置，命中敏感词转入待审（仅本人可见）
  const contentChanged = b.content !== undefined && String(b.content) !== p.content;
  const titleChanged = b.title !== undefined && (b.title || null) !== p.title;
  if (contentChanged || titleChanged || b.tags !== undefined || b.location_id !== undefined) {
    const content = contentChanged ? requireStr(b.content, '正文', 1000) : p.content;
    const title = titleChanged ? (b.title ? requireStr(b.title, '标题', 30) : null) : p.title;
    let loc = p.location_id ? get('SELECT * FROM t_location WHERE id=?', p.location_id) : null;
    if (b.location_id !== undefined) {
      if (b.location_id) {
        loc = get('SELECT * FROM t_location WHERE id=?', Number(b.location_id));
        if (!loc) return fail(res, 40001, '位置不存在');
      } else if (p.type === 1) return fail(res, 40001, '记录Ta必须选择位置');
      else loc = null;
    }
    const lng = loc ? (b.lng != null ? Number(b.lng) : loc.lng) : null;
    const lat = loc ? (b.lat != null ? Number(b.lat) : loc.lat) : null;
    const sensitive = hitSensitive(content) || hitSensitive(title || '');
    // 待审核(0)/被拒(2)的帖子编辑后不自动过审，仍需管理员复核
    const auditStatus = sensitive || p.audit_status !== 1 ? 0 : 1;
    const tags = Array.isArray(b.tags) ? b.tags.slice(0, 5).map(t => requireStr(String(t), '标签', 12)) : null;
    try {
      tx(() => {
        run(`UPDATE t_post SET title=?, content=?, location_id=?, lng=?, lat=?, geohash=?, audit_status=?, updated_at=? WHERE id=?`,
          title, content, loc?.id || null, lng, lat, lng != null && lat != null ? geohashEncode(lng, lat) : null,
          auditStatus, now(), p.id);
        if (tags) {
          const oldTags = all('SELECT tag_id FROM t_post_tag WHERE post_id=?', p.id);
          run('DELETE FROM t_post_tag WHERE post_id=?', p.id);
          for (const t of oldTags) run('UPDATE t_tag SET use_count=MAX(use_count-1,0) WHERE id=?', t.tag_id);
          attachTags(p.id, tags);
        }
        if (sensitive) {
          run(`INSERT INTO t_audit_record(object_type,object_id,source,action,reason,operator_type,operator_id,created_at)
            VALUES(?,1,3,2,?,2,?,?)`, p.id, `编辑后命中敏感词：${sensitive}`, req.user.id, now());
        }
      });
      if (p.animal_id) { recomputeAnimalCounts(p.animal_id); refreshTemperHealth(p.animal_id); }
    } catch (e) { return fail(res, e.code || 50001, e.message); }
  }

  if (b.animal_id !== undefined && Number(b.animal_id) !== p.animal_id) {
    if (p.type !== 1) return fail(res, 40003, '随手记不支持关联档案');
    if (now() - p.publish_at >= 24 * 3600_000) return fail(res, 40003, '超过24小时，请走举报—信息有误由运营处理');
    const newId = Number(b.animal_id);
    try {
      tx(() => {
        run('DELETE FROM t_rating WHERE post_id=?', p.id);
        run('DELETE FROM t_post_cotag WHERE post_id=?', p.id);
        const rating = b.rating != null ? Number(b.rating) : p.rating;
        linkAnimal({ ...p, animal_id: newId }, newId, rating, b.rating_content ?? null, p.animal_health, p.animal_temper);
        run('UPDATE t_post SET rating=? WHERE id=?', rating, p.id);
        run(`INSERT INTO t_audit_record(object_type,object_id,source,action,reason,operator_type,operator_id,created_at)
          VALUES(?,1,3,1,?,2,?,?)`, p.id, `补挂档案：${oldAnimal || '无'} → ${newId}`, req.user.id, now());
      });
      if (oldAnimal) { recomputeAnimalRating(oldAnimal); recomputeAnimalCounts(oldAnimal); refreshTemperHealth(oldAnimal); }
    } catch (e) { return fail(res, e.code || 50001, e.message); }
  }

  if (b.visibility !== undefined && [1, 2, 3].includes(Number(b.visibility)) && Number(b.visibility) !== p.visibility) {
    const nv = Number(b.visibility);
    run('UPDATE t_post SET visibility=?, rating_visible=?, updated_at=? WHERE id=?', nv, nv === 3 ? 1 : 0, now(), p.id);
    run('UPDATE t_rating SET visible=? WHERE post_id=?', nv === 3 ? 1 : 0, p.id);
    if (p.animal_id) { recomputeAnimalRating(p.animal_id); recomputeAnimalCounts(p.animal_id); refreshTemperHealth(p.animal_id); }
  }
  if (b.location_show !== undefined) {
    run('UPDATE t_post SET location_show=?, updated_at=? WHERE id=?', b.location_show ? 1 : 0, now(), p.id);
  }
  ok(res, postDetail(get('SELECT * FROM t_post WHERE id=?', p.id), req.user));
});

r.delete('/posts/:id', authRequired, (req, res) => {
  const p = get('SELECT * FROM t_post WHERE id=? AND status!=3', Number(req.params.id));
  if (!p) return fail(res, 40001, '帖子不存在');
  if (p.author_id !== req.user.id) return fail(res, 40302, '非作者不可删除');
  tx(() => {
    run('UPDATE t_post SET status=3, updated_at=? WHERE id=?', now(), p.id);
    run('DELETE FROM t_rating WHERE post_id=?', p.id);
    run('DELETE FROM t_post_cotag WHERE post_id=?', p.id);
  });
  if (p.animal_id) { recomputeAnimalRating(p.animal_id); recomputeAnimalCounts(p.animal_id); refreshTemperHealth(p.animal_id); }
  refreshUserStats(req.user.id);
  ok(res, { deleted: true });
});

// ---- 草稿 ----
r.get('/drafts', authRequired, (req, res) => {
  const rows = all('SELECT * FROM t_draft WHERE user_id=? AND expire_at>? ORDER BY updated_at DESC', req.user.id, now());
  ok(res, { list: rows.map(d => ({ ...d, payload: JSON.parse(d.payload) })) });
});
r.post('/drafts', authRequired, (req, res) => {
  const b = req.body || {};
  const type = [1, 2].includes(Number(b.type)) ? Number(b.type) : 2;
  const payload = JSON.stringify(b.payload || {});
  if (b.id) {
    const d = get('SELECT * FROM t_draft WHERE id=? AND user_id=?', Number(b.id), req.user.id);
    if (d) {
      run('UPDATE t_draft SET payload=?, animal_id=?, updated_at=?, expire_at=? WHERE id=?',
        payload, b.animal_id || null, now(), now() + 7 * 86400_000, d.id);
      return ok(res, { id: d.id });
    }
  }
  const info = run('INSERT INTO t_draft(user_id,type,payload,animal_id,updated_at,expire_at) VALUES(?,?,?,?,?,?)',
    req.user.id, type, payload, b.animal_id || null, now(), now() + 7 * 86400_000);
  ok(res, { id: Number(info.lastInsertRowid) });
});
r.delete('/drafts/:id', authRequired, (req, res) => {
  run('DELETE FROM t_draft WHERE id=? AND user_id=?', Number(req.params.id), req.user.id);
  ok(res, { deleted: true });
});

export { postDetail };
export default r;