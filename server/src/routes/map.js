import { Router } from 'express';
import { get, all } from '../db.js';
import { ok, fail, authOptional, distanceMeters } from '../util.js';
import { findCity, locationChain } from './locations.js';
import { freshness } from '../aggregate.js';

const r = Router();

// 地图点位（PRD 4.4 / 5.5）：默认新鲜+一般；隐私降级城市中心偏移；陈旧需开关；>180天隐藏
function queryPoints(q) {
  const lng = Number(q.lng), lat = Number(q.lat);
  const radius = Number(q.radius) || 0; // 0=全城
  const cats = (q.categories || '').split(',').map(Number).filter(c => [1, 2, 3, 4, 5].includes(c));
  const time = q.time || 'all';
  const includeStale = q.include_stale === '1';
  const cityId = Number(q.city_id) || null;
  const districtId = Number(q.district_id) || null;

  // 审计 P2-11：无坐标档案也参与城市筛选，坐标回退所属位置（区县级→城市级）中心
  // 审计 P2-16：SQL 下推类别/时间过滤；位置与首帖批量预取，消除逐行 N+1
  const nowMs = Date.now();
  const timeLimit = time === 'day' ? nowMs - 86400_000 : time === 'week' ? nowMs - 7 * 86400_000 : 0;
  const staleLimit = nowMs - 90 * 86400_000; // freshness: >90天 stale，>180天 expired（与 aggregate.freshness 一致）
  const expiredLimit = nowMs - 180 * 86400_000;
  const conds = ['status IN (0,1)', 'lifecycle!=5', 'post_count>0', 'last_record_at>=?'];
  const params = [includeStale ? expiredLimit : staleLimit];
  if (cats.length) { conds.push(`category IN (${cats.join(',')})`); }
  if (timeLimit) { conds.push('last_record_at>=?'); params.push(timeLimit); }
  let animals = all(`SELECT * FROM t_animal WHERE ${conds.join(' AND ')}`, ...params);

  // 批量预取：位置全表（几千行，一次）+ 各档案首帖 location_show（窗口函数一次）
  const locMap = new Map(all('SELECT * FROM t_location').map(l => [l.id, l]));
  const chainCache = new Map();
  const chainOf = (loc) => {
    const chain = [];
    let cur = loc;
    while (cur) { chain.push(cur); cur = cur.parent_id ? locMap.get(cur.parent_id) : null; }
    return chain;
  };
  const cityOf = (loc) => {
    if (!loc) return null;
    const chain = chainCache.get(loc.id) || chainOf(loc);
    chainCache.set(loc.id, chain);
    const c = chain.find(l => l.level === 2) || chain.find(l => l.level === 1);
    return c || null;
  };
  const firstShow = new Map(all(`SELECT animal_id, location_show FROM (
      SELECT animal_id, location_show, ROW_NUMBER() OVER (PARTITION BY animal_id ORDER BY publish_at) rn
      FROM t_post WHERE visibility=3 AND status=1 AND audit_status=1 AND animal_id IS NOT NULL
    ) WHERE rn=1`).map(x => [x.animal_id, x.location_show]));

  const points = [];
  for (const a of animals) {
    const fresh = freshness(a.last_record_at);
    if (fresh === 'expired') continue;
    if (fresh === 'stale' && !includeStale) continue;

    // 城市筛选对所有点位生效（此前仅降级点校验，导致选任何城市都返回全国点位）
    const loc = a.location_id ? locMap.get(a.location_id) : null;
    const city = cityOf(loc);
    if (cityId && (!city || city.id !== cityId)) continue;
    // 选中区县时「全城」收敛为「全区」：点位行政链须包含该区县
    if (districtId && (!loc || !(chainCache.get(loc.id) || chainOf(loc)).some(l => l.id === districtId))) continue;

    // 审计 P2-11：档案无精确坐标时回退位置中心（区县优先，其次城市），标记为大致位置
    const noCoord = !(Number.isFinite(a.lng) && Number.isFinite(a.lat));
    if (noCoord && !loc && !city) continue; // 无任何位置信息，无法上图

    // 隐私判定：建档首帖位置开关 / 敏感物种 / 无坐标 → 大致位置点
    const degraded = noCoord || a.sensitive_level > 0 || firstShow.get(a.id) === 0;
    let plng = a.lng, plat = a.lat;
    if (noCoord) {
      // 无坐标：直接用所属位置中心（findCity 已兜底），不做随机偏移
      const anchor = (loc && Number.isFinite(loc.lng) && Number.isFinite(loc.lat)) ? loc : city;
      if (!anchor || !Number.isFinite(anchor.lng)) continue;
      plng = anchor.lng; plat = anchor.lat;
    } else if (degraded) {
      if (!city) continue;
      // 确定性偏移，避免同档案点位跳动
      const seed = (a.id * 2654435761 % 1000) / 1000;
      plng = city.lng + (seed - 0.5) * 0.04;
      plat = city.lat + ((a.id * 40503 % 1000) / 1000 - 0.5) * 0.04;
    }
    let dist = null;
    if (lng && lat) {
      dist = Math.round(distanceMeters(lng, lat, plng, plat));
      if (radius > 0) {
        if (degraded) continue; // 降级点不参与半径筛选
        if (dist > radius) continue;
      }
    } else if (radius > 0) continue;
    points.push({
      id: a.id, primary_name: a.primary_name, cover_url: a.cover_url, category: a.category,
      dominant_temper: a.dominant_temper, lifecycle: a.lifecycle,
      lng: plng, lat: plat, degraded, freshness: fresh,
      last_record_at: a.last_record_at, last_record_days: Math.floor((nowMs - a.last_record_at) / 86400_000),
      rating_avg: a.rating_avg, post_count: a.post_count, distance: dist,
    });
  }
  points.sort((x, y) => (x.distance ?? 1e12) - (y.distance ?? 1e12));
  return points;
}

r.get('/map/animals', authOptional, (req, res) => {
  ok(res, { list: queryPoints(req.query) });
});
r.get('/map/animals/nearby', authOptional, (req, res) => {
  const list = queryPoints(req.query);
  ok(res, { list: list.slice(0, Number(req.query.limit) || 50) });
});

export default r;