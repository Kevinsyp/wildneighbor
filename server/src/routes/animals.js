import { Router } from 'express';
import { get, all, run, now, tx } from '../db.js';
import { ok, fail, ApiError, authRequired, authOptional, requireStr, strLen, genNo, geohashEncode, distanceMeters, hitSensitive, canViewPost, pushMessage, checkPublish } from '../util.js';
import { locationLabel, findCity } from './locations.js';
import { shapePostCard } from './users.js';
import { recomputeAnimalRating, recomputeAnimalCounts, refreshTemperHealth, ratingDistribution, freshness } from '../aggregate.js';

const r = Router();

const TEMPER_TIPS = {
  1: '可能主动接近人，可在保持安静的前提下短时观察，避免多人围观',
  2: '请保持距离，不要追赶或大声呼喊，让其自行离开',
  3: '活动范围较大，注意周边环境，避免在车道附近投喂',
  4: '不要强行接近或触摸，远距离拍摄即可',
  5: '请勿靠近、勿触摸、勿投喂，携宠用户请绕行',
  6: '情况不明时按谨慎处理，保持安全距离并观察',
};
const HEALTH_TIPS = {
  1: '状态良好，观察时请勿过度打扰', 2: '疑似受伤，请勿擅自处置，可联系本地救助机构',
  3: '体型偏瘦，可酌情科学投喂，避免过量', 4: '疑似怀孕，请勿追逐惊吓，保持距离',
  5: '有幼崽随行，母兽警惕性高，请勿靠近或触碰幼崽', 6: '状态不明，请保持距离并持续观察',
};

// 附近同物种候选：500米→1公里（PRD 4.3.5）
r.get('/animals/candidates', authRequired, (req, res) => {
  const lng = Number(req.query.lng), lat = Number(req.query.lat), category = Number(req.query.category);
  if (!lng || !lat || !category) return fail(res, 40001, '缺少坐标或类别');
  const rows = all(`SELECT * FROM t_animal WHERE category=? AND status IN (0,1) AND lifecycle NOT IN (5)
    AND lng IS NOT NULL AND geohash LIKE ?`, category, geohashEncode(lng, lat, 5).slice(0, 4) + '%');
  // geohash 前缀仅作粗过滤，边界情况全量兜底
  const pool = rows.length ? rows : all(`SELECT * FROM t_animal WHERE category=? AND status IN (0,1) AND lifecycle!=5 AND lng IS NOT NULL`, category);
  const withDist = pool.map(a => ({ a, d: distanceMeters(lng, lat, a.lng, a.lat) })).sort((x, y) => x.d - y.d);
  let radius = 500;
  let list = withDist.filter(x => x.d <= 500);
  if (!list.length) { radius = 1000; list = withDist.filter(x => x.d <= 1000); }
  ok(res, {
    radius, list: list.slice(0, 10).map(({ a, d }) => ({
      id: a.id, primary_name: a.primary_name, cover_url: a.cover_url, category: a.category,
      dominant_temper: a.dominant_temper, last_record_at: a.last_record_at,
      rating_avg: a.rating_avg, distance: Math.round(d),
    })),
  });
});

// 建档核心（审计 P1-8）：独立建档与发帖事务内建档共用同一实现，失败整体回滚不留孤儿档案。
// 校验失败抛带 code 的 Error；调用方自行包 tx。
function createAnimalCore(user, b) {
  const category = Number(b.category);
  if (![1, 2, 3, 4, 5].includes(category)) throw Object.assign(new Error('请选择它是谁'), { code: 40001 });
  let custom = null;
  if (category === 5) custom = requireStr(b.custom_species, '物种名称', 12);
  const name = requireStr(b.name, '名字', 12);
  if (hitSensitive(name + (custom || ''))) throw Object.assign(new Error('内容含违规词，请修改'), { code: 60001 });
  const cover = requireStr(b.cover_url, '证件照', 255);
  const loc = get('SELECT * FROM t_location WHERE id=?', Number(b.location_id));
  if (!loc) throw Object.assign(new Error('请选择它来自哪里'), { code: 40001 });
  const temper = [1, 2, 3, 4, 5, 6].includes(Number(b.temper)) ? Number(b.temper) : 6;
  const health = [1, 2, 3, 4, 5, 6].includes(Number(b.health)) ? Number(b.health) : 6;
  let lng = b.lng != null ? Number(b.lng) : loc.lng;
  let lat = b.lat != null ? Number(b.lat) : loc.lat;

  // 敏感物种：位置强制降级城市级（PRD 4.13）
  let sensitiveLevel = 0;
  if (custom) {
    const sp = all('SELECT * FROM t_protected_species WHERE status=1');
    for (const s of sp) {
      const kws = [s.name, ...(s.keywords || '').split(',')].filter(Boolean);
      if (kws.some(k => custom.includes(k))) { sensitiveLevel = s.level; break; }
    }
  }
  if (sensitiveLevel > 0) {
    const city = findCity(loc);
    if (city) { lng = city.lng + 0.01; lat = city.lat + 0.01; }
  }

  const info = run(`INSERT INTO t_animal(animal_no,category,custom_species,primary_name,dominant_temper,current_health,
    cover_url,location_id,lng,lat,geohash,creator_id,first_record_at,last_record_at,status,sensitive_level,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`,
    genNo(), category, custom, name, temper, health, cover, loc.id, lng, lat,
    lng != null ? geohashEncode(lng, lat) : null, user.id, now(), now(), sensitiveLevel, now(), now());
  const aid = Number(info.lastInsertRowid);
  run('INSERT INTO t_animal_name(animal_id,name,user_id,is_primary,use_count,created_at) VALUES(?,?,?,1,1,?)', aid, name, user.id, now());
  run('INSERT INTO t_animal_location(animal_id,location_id,lng,lat,record_count,last_record_at) VALUES(?,?,?,?,1,?)', aid, loc.id, lng, lat, now());
  run('INSERT INTO t_animal_status_log(animal_id,dim,from_value,to_value,operator_type,operator_id,reason,created_at) VALUES(?,1,NULL,1,1,?, ?,?)',
    aid, user.id, '首次建档', now());
  run('UPDATE t_location SET animal_count=animal_count+1 WHERE id=?', loc.id);
  return aid;
}

// 首次建档
r.post('/animals', authRequired, (req, res) => {
  const pubErr = checkPublish(req.user);
  if (pubErr) return fail(res, 40103, pubErr);
  let animalId;
  try { animalId = tx(() => createAnimalCore(req.user, req.body || {})); }
  catch (e) { return fail(res, e.code || 50001, e.message); }
  ok(res, get('SELECT * FROM t_animal WHERE id=?', animalId));
});

function animalDetail(a, viewer) {
  const names = all('SELECT name,is_primary,use_count FROM t_animal_name WHERE animal_id=? ORDER BY is_primary DESC, use_count DESC', a.id);
  const { dist, total } = ratingDistribution(a.id);
  const myRating = viewer ? get('SELECT score,content FROM t_rating WHERE animal_id=? AND user_id=? ORDER BY created_at DESC LIMIT 1', a.id, viewer.id) : null;
  const creator = get('SELECT id,nickname,avatar_url FROM t_user WHERE id=?', a.creator_id);
  const loc = a.location_id ? get('SELECT * FROM t_location WHERE id=?', a.location_id) : null;
  let locLabel = loc ? locationLabel(loc.id) : null;
  if (loc && a.sensitive_level > 0) { const c = findCity(loc); locLabel = c ? c.name : locLabel; }
  const lastDays = Math.floor((now() - a.last_record_at) / 86400_000);
  return {
    id: a.id, animal_no: a.animal_no, category: a.category, custom_species: a.custom_species,
    primary_name: a.primary_name, aliases: names.filter(n => !n.is_primary).map(n => n.name),
    dominant_temper: a.dominant_temper, temper_tip: TEMPER_TIPS[a.dominant_temper],
    current_health: a.current_health, health_tip: HEALTH_TIPS[a.current_health],
    lifecycle: a.lifecycle, is_neutered: a.is_neutered,
    cover_url: a.cover_url, location_label: locLabel, location_id: a.location_id,
    lng: a.sensitive_level > 0 ? null : a.lng, lat: a.sensitive_level > 0 ? null : a.lat,
    sensitive_level: a.sensitive_level,
    creator, first_record_at: a.first_record_at, last_record_at: a.last_record_at,
    last_record_days: lastDays, freshness: freshness(a.last_record_at),
    post_count: a.post_count, media_count: a.media_count,
    rating_avg: a.rating_avg, rating_count: a.rating_count,
    rating_low_sample: a.rating_count < 3, rating_dist: dist, rating_dist_total: total,
    my_rating: myRating, comment_count: a.comment_count,
    like_count: a.like_count, favorite_count: a.favorite_count, follower_count: a.follower_count,
    is_liked: viewer ? !!get('SELECT 1 FROM t_like WHERE user_id=? AND object_type=2 AND object_id=?', viewer.id, a.id) : false,
    is_favorited: viewer ? !!get('SELECT 1 FROM t_favorite WHERE user_id=? AND object_type=2 AND object_id=?', viewer.id, a.id) : false,
    is_followed: viewer ? !!get('SELECT 1 FROM t_follow WHERE follower_id=? AND target_type=2 AND target_id=?', viewer.id, a.id) : false,
    status: a.status, merged_to: a.merged_to,
  };
}

r.get('/animals/:id', authOptional, (req, res) => {
  let a = get('SELECT * FROM t_animal WHERE id=?', Number(req.params.id));
  if (!a) return fail(res, 40001, '档案不存在');
  if (a.merged_to) {
    const main = get('SELECT * FROM t_animal WHERE id=?', a.merged_to);
    if (main) return ok(res, { ...animalDetail(main, req.user), redirected_from: a.id });
  }
  if (a.status === 4) return fail(res, 40301, '档案已封禁');
  ok(res, animalDetail(a, req.user));
});

r.get('/animals/:id/posts', authOptional, (req, res) => {
  const aid = Number(req.params.id);
  const rows = all(`SELECT * FROM t_post WHERE animal_id=? AND visibility=3 AND status=1 AND audit_status=1
    ORDER BY publish_at DESC LIMIT ? OFFSET ?`, aid,
    Math.min(Number(req.query.limit) || 20, 50), Number(req.query.offset) || 0);
  ok(res, { list: rows.map(shapePostCard) });
});

r.get('/animals/:id/media', authOptional, (req, res) => {
  const aid = Number(req.params.id);
  const rows = all(`SELECT m.id,m.media_type,m.url,m.cover_url,m.width,m.height,m.post_id,p.publish_at
    FROM t_post_media m JOIN t_post p ON p.id=m.post_id
    WHERE p.animal_id=? AND p.visibility=3 AND p.status=1 AND p.audit_status=1
    ORDER BY p.publish_at DESC, m.sort LIMIT ? OFFSET ?`, aid,
    Math.min(Number(req.query.limit) || 30, 60), Number(req.query.offset) || 0);
  // 同框标注图片（注明来源帖子，不计帖子数）
  const cotags = all(`SELECT m.id,m.media_type,m.url,m.cover_url,m.post_id,p.publish_at
    FROM t_post_cotag c JOIN t_post_media m ON m.post_id=c.post_id JOIN t_post p ON p.id=c.post_id
    WHERE c.animal_id=? AND p.visibility=3 AND p.status=1 AND p.audit_status=1
    ORDER BY p.publish_at DESC LIMIT 20`, aid);
  ok(res, { list: rows, cotag_list: cotags.map(c => ({ ...c, is_cotag: true })) });
});

// 时间线：记录 + 偶遇合并倒序。下发末级地名与照片标记，供前端压缩单条高度并按天分组
r.get('/animals/:id/timeline', authOptional, (req, res) => {
  const aid = Number(req.params.id);
  const posts = all(`SELECT p.id,p.publish_at ts,p.location_id,u.id uid,u.nickname,u.avatar_url,
    (SELECT COUNT(*) FROM t_post_media m WHERE m.post_id=p.id) media_count
    FROM t_post p JOIN t_user u ON u.id=p.author_id
    WHERE p.animal_id=? AND p.visibility=3 AND p.status=1 AND p.audit_status=1 ORDER BY p.publish_at DESC LIMIT 200`, aid);
  const sights = all(`SELECT s.id,s.created_at ts,u.id uid,u.nickname,u.avatar_url
    FROM t_sighting s JOIN t_user u ON u.id=s.user_id
    WHERE s.animal_id=? AND s.type=1 AND s.valid=1 ORDER BY s.created_at DESC LIMIT 200`, aid);
  const items = [
    ...posts.map(p => ({
      kind: 'post', id: p.id, ts: p.ts, location_id: p.location_id,
      user: { id: p.uid, nickname: p.nickname, avatar_url: p.avatar_url },
      place: p.location_id ? get('SELECT name FROM t_location WHERE id=?', p.location_id)?.name || null : null,
      has_photo: p.media_count > 0,
    })),
    ...sights.map(s => ({
      kind: 'sighting', id: s.id, ts: s.ts, location_id: null,
      user: { id: s.uid, nickname: s.nickname, avatar_url: s.avatar_url },
      place: null, has_photo: false,
    })),
  ].sort((a, b) => b.ts - a.ts || b.id - a.id);
  ok(res, {
    list: items,
    post_count: posts.length,
    sighting_count: sights.length,
  });
});

// 评价流：评分附言 + 档案评论混排，按时间倒序（对齐豆瓣短评区）
r.get('/animals/:id/reviews', authOptional, (req, res) => {
  const aid = Number(req.params.id);
  const limit = Math.min(Number(req.query.limit) || 20, 50);
  const offset = Number(req.query.offset) || 0;
  const uid = req.user?.id;
  const ratings = all(`SELECT r.id,r.score,r.content,r.created_at,r.like_count,u.id uid,u.nickname,u.avatar_url
    FROM t_rating r JOIN t_user u ON u.id=r.user_id
    WHERE r.animal_id=? AND r.is_counted=1 AND r.content IS NOT NULL AND r.content!=''`, aid)
    .map(r => ({ kind: 'rating', ot: 4, id: r.id, score: r.score, content: r.content, created_at: r.created_at, like_count: r.like_count, user: { id: r.uid, nickname: r.nickname, avatar_url: r.avatar_url } }));
  const comments = all(`SELECT c.id,c.content,c.created_at,c.like_count,u.id uid,u.nickname,u.avatar_url
    FROM t_comment c JOIN t_user u ON u.id=c.author_id
    WHERE c.object_type=2 AND c.object_id=? AND c.status=1 AND c.audit_status=1`, aid)
    .map(c => ({ kind: 'comment', ot: 3, id: c.id, score: null, content: c.content, created_at: c.created_at, like_count: c.like_count, user: { id: c.uid, nickname: c.nickname, avatar_url: c.avatar_url }, can_delete: uid === c.uid }));
  const merged = [...ratings, ...comments].sort((a, b) => b.created_at - a.created_at);
  const page = merged.slice(offset, offset + limit);
  // 一次批量取点赞态，避免逐条查询
  const mine = new Set(uid ? all(`SELECT object_type ot,object_id oid FROM t_like WHERE user_id=? AND object_type IN (3,4)`, uid).map(l => `${l.ot}:${l.oid}`) : []);
  ok(res, {
    list: page.map(({ ot, ...r }) => ({ ...r, is_liked: mine.has(`${ot}:${r.id}`) })),
    total: merged.length,
  });
});

// 追加别名（重复自动合并，上限10个按频次保留）
r.post('/animals/:id/names', authRequired, (req, res) => {
  const aid = Number(req.params.id);
  const a = get('SELECT * FROM t_animal WHERE id=? AND status IN (0,1)', aid);
  if (!a) return fail(res, 40001, '档案不存在');
  if (a.lifecycle === 5) return fail(res, 40003, '纪念页不接受新记录');
  const name = requireStr(req.body?.name, '别名', 12);
  if (hitSensitive(name)) return fail(res, 60001, '名称含违规词');
  const dup = get('SELECT * FROM t_animal_name WHERE animal_id=? AND name=?', aid, name);
  if (dup) {
    run('UPDATE t_animal_name SET use_count=use_count+1 WHERE id=?', dup.id);
    return ok(res, { merged: true });
  }
  const cnt = get('SELECT COUNT(*) c FROM t_animal_name WHERE animal_id=?', aid).c;
  if (cnt >= 10) {
    const weakest = get('SELECT * FROM t_animal_name WHERE animal_id=? AND is_primary=0 ORDER BY use_count ASC LIMIT 1', aid);
    if (!weakest || weakest.use_count >= 1) return ok(res, { merged: false, full: true, message: '名称已达上限' });
    run('DELETE FROM t_animal_name WHERE id=?', weakest.id);
  }
  run('INSERT INTO t_animal_name(animal_id,name,user_id,is_primary,use_count,created_at) VALUES(?,?,?,0,1,?)', aid, name, req.user.id, now());
  ok(res, { merged: false });
});

// 打卡与失效上报（PRD 5.5）
r.post('/animals/:id/sightings', authRequired, (req, res) => {
  const aid = Number(req.params.id);
  const a = get('SELECT * FROM t_animal WHERE id=? AND status IN (0,1)', aid);
  if (!a) return fail(res, 40001, '档案不存在');
  const type = Number(req.body?.type);
  if (![1, 2, 3].includes(type)) return fail(res, 40001, '上报类型不合法');
  if (a.lifecycle === 5) return fail(res, 40003, '纪念页不接受上报');
  const recent = get('SELECT created_at FROM t_sighting WHERE animal_id=? AND user_id=? AND type=? ORDER BY id DESC LIMIT 1', aid, req.user.id, type);
  if (recent && now() - recent.created_at < 3600_000) return fail(res, 42902, '1小时内请勿重复上报');
  // valid 语义统一（审计 P1-13）：1=有效计数（偶遇/已不在这里），2=待运营核实（疑似离世）。
  // 「已不在这里」2 人确认即降级；「疑似离世」不直接改状态，单独进运营核实队列。
  const valid = type === 3 ? 2 : 1;
  run(`INSERT INTO t_sighting(animal_id,user_id,type,location_id,lng,lat,valid,source,created_at)
    VALUES(?,?,?,?,?,?,?,?,?)`, aid, req.user.id, type, a.location_id,
    req.body?.lng ?? null, req.body?.lat ?? null, valid, type === 1 ? 1 : 2, now());
  if (type === 1) {
    run('UPDATE t_animal SET last_record_at=?, lifecycle=CASE WHEN lifecycle IN (2,3) THEN 1 ELSE lifecycle END, updated_at=? WHERE id=?', now(), now(), aid);
    recomputeAnimalCounts(aid);
  } else if (type === 2) {
    // 30天内2位不同用户有效上报「已不在这里」→ 降级已离开
    const c = get(`SELECT COUNT(DISTINCT user_id) c FROM t_sighting WHERE animal_id=? AND type=2 AND valid=1 AND created_at>=?`, aid, now() - 30 * 86400_000).c;
    if (c >= 2 && a.lifecycle === 1) {
      run('UPDATE t_animal SET lifecycle=3, updated_at=? WHERE id=?', now(), aid);
      run('INSERT INTO t_animal_status_log(animal_id,dim,from_value,to_value,operator_type,confirm_count,reason,created_at) VALUES(?,1,1,3,3,?, ?,?)',
        aid, c, '30天内2位用户上报不在', now());
    }
  } else {
    // 疑似离世：仅记录待核实，推送运营（管理员站内系统消息），不改生命周期
    run('INSERT INTO t_animal_status_log(animal_id,dim,from_value,to_value,operator_type,operator_id,confirm_count,reason,created_at) VALUES(?,1,?,5,1,?,1,?,?)',
      aid, a.lifecycle, req.user.id, '用户上报疑似离世，待运营核实', now());
    const admins = all('SELECT id FROM t_admin_user WHERE status=1');
    for (const ad of admins) pushMessage(ad.id, 4, 5, null, 2, aid, `档案「${a.primary_name}」(#${aid}) 收到疑似离世上报，请核实`);
  }
  ok(res, { type, valid, need_review: type === 3 });
});

// 生命周期上报（需3名贡献者确认；已离世仅运营，这里拒绝）
r.post('/animals/:id/status', authRequired, (req, res) => {
  const aid = Number(req.params.id);
  const a = get('SELECT * FROM t_animal WHERE id=? AND status IN (0,1)', aid);
  if (!a) return fail(res, 40001, '档案不存在');
  const to = Number(req.body?.lifecycle);
  if (![3, 4].includes(to)) return fail(res, 40003, '该状态需运营核实，请走举报通道');
  run('INSERT INTO t_animal_status_log(animal_id,dim,from_value,to_value,operator_type,operator_id,confirm_count,reason,evidence_url,created_at) VALUES(?,1,?,?,?,?,1,?,?,?)',
    aid, a.lifecycle, to, 1, req.user.id, req.body?.reason || null, req.body?.evidence_url || null, now());
  const confirmers = get(`SELECT COUNT(DISTINCT operator_id) c FROM t_animal_status_log
    WHERE animal_id=? AND dim=1 AND to_value=? AND operator_type=1 AND created_at>=?`, aid, to, now() - 30 * 86400_000).c;
  if (confirmers >= 3) {
    run('UPDATE t_animal SET lifecycle=?, updated_at=? WHERE id=?', to, now(), aid);
    return ok(res, { changed: true, lifecycle: to });
  }
  ok(res, { changed: false, confirm_count: confirmers, need: 3 });
});

// 疑似重复举报入口
r.post('/animals/:id/merge-apply', authRequired, (req, res) => {
  const aid = Number(req.params.id);
  const dupId = Number(req.body?.duplicate_of);
  if (!get('SELECT 1 FROM t_animal WHERE id=?', dupId)) return fail(res, 40001, '目标档案不存在');
  run(`INSERT INTO t_report(reporter_id,object_type,object_id,reason_type,description,priority,status,created_at)
    VALUES(?,3,?,4,?,1,0,?)`, req.user.id, aid, `疑似与档案#${dupId}重复`, now());
  ok(res, { submitted: true });
});

export { animalDetail, TEMPER_TIPS, HEALTH_TIPS, createAnimalCore };
export default r;