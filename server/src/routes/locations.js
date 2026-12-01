import { Router } from 'express';
import { get, all, run, now } from '../db.js';
import { ok, fail, authRequired, authOptional, requireStr, strLen, hitSensitive, geohashEncode, distanceMeters, wrap } from '../util.js';

const r = Router();

// ---- 高德 Web 服务代理（真实小区/街道搜索与逆编码）----
// Key 仅存服务端，不下发前端；未配置时接口返回空列表，前端回退站内标签，不报错。
// 与前端地图 JS API Key 同为用户自有配置（amap-config.js），此处为 Web服务类型 Key。
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../db.js';
function loadAmapKey() {
  if (process.env.AMAP_WEB_KEY) return process.env.AMAP_WEB_KEY;
  try { return fs.readFileSync(path.join(DATA_DIR, '.amap_web_key'), 'utf8').trim(); } catch { /* 未配置 */ }
  return '43016b6e7579c1ee47bbd0cf5e30fabf';
}
const AMAP_WEB_KEY = loadAmapKey();
async function amapFetch(path, params) {
  const qs = new URLSearchParams({ ...params, key: AMAP_WEB_KEY }).toString();
  const resp = await fetch(`https://restapi.amap.com${path}?${qs}`, { signal: AbortSignal.timeout(8000) });
  const data = await resp.json().catch(() => null);
  if (!data || data.status !== '1') throw new Error(data?.info || 'AMAP_ERROR');
  return data;
}
// adcode → 站内城市/区县节点。种子数据有少量挂在省下的旧片区（北京 L1>朝阳区 L3），
// 与行政区划导入的标准链（省>市>区）adcode 重复，须优先选父级为市(level2)的标准节点，
// 否则 findCity/locationLabel 断链、四级标签缺市名。
// 同 adcode 多节点时（如种子「滨江片区」与导入「滨江区」）优先名称与高德官方区县名一致者。
function matchDistrict(adcode, cityName, districtName, provinceName) {
  if (adcode) {
    const byCode = get(`SELECT l.* FROM t_location l LEFT JOIN t_location p ON p.id=l.parent_id
      WHERE l.adcode=? AND l.level IN (2,3) AND l.audit_status=1
      ORDER BY (l.name=?) DESC, (l.level=3 AND p.level=2) DESC, l.level DESC LIMIT 1`, String(adcode), districtName || '');
    if (byCode) return byCode;
  }
  // 直辖市兜底：高德 cityname 常为空数组/空串，pname 即城市名（如"北京市"）。
  // 先按普通地级市（L2）匹配；匹配不到再按省级直辖市（L1，其下直接挂区县）匹配。
  const bare = cityName ? cityName.replace(/市$/, '') : '';
  let city = cityName ? get("SELECT * FROM t_location WHERE level=2 AND audit_status=1 AND (name=? OR name=?)", cityName, bare) : null;
  if (!city && cityName) city = get("SELECT * FROM t_location WHERE level=1 AND audit_status=1 AND (name=? OR name=?)", cityName, bare);
  if (city && districtName) {
    const d = get('SELECT * FROM t_location WHERE parent_id=? AND level=3 AND audit_status=1 AND name=?', city.id, districtName);
    if (d) return d;
  }
  if (city) return city;
  // 数据缺口兜底：按高德返回的省/市/区名就地补建行政链，保证 POI 永远有所属区县
  if (provinceName || cityName || districtName) return ensureAdminChain(provinceName, cityName, districtName, adcode);
  return null;
}

// 按名称幂等补建行政节点（仅数据缺口时触发；坐标留空，下级 POI 自带坐标）
function upsertAdmin(level, name, parentId, adcode) {
  if (!name) return null;
  // 直辖市 adcode 省级=市级（如110000），已有省级同名节点直接复用，不再造「省>同名市」重复链
  if (level === 2 && parentId != null) {
    const prov = get('SELECT * FROM t_location WHERE id=?', parentId);
    if (prov?.level === 1 && prov.name === name) return prov;
  }
  const exist = parentId == null
    ? get('SELECT * FROM t_location WHERE parent_id IS NULL AND level=? AND name=?', level, name)
    : get('SELECT * FROM t_location WHERE parent_id=? AND level=? AND name=?', parentId, level, name);
  if (exist) {
    if (adcode && !exist.adcode) run('UPDATE t_location SET adcode=? WHERE id=?', adcode, exist.id);
    return exist;
  }
  const info = run(`INSERT INTO t_location(parent_id,level,name,adcode,lng,lat,geohash,source,audit_status,created_at)
    VALUES(?,?,?,?,NULL,NULL,NULL,1,1,?)`, parentId, level, name, adcode || null, now());
  return get('SELECT * FROM t_location WHERE id=?', Number(info.lastInsertRowid));
}
function ensureAdminChain(provinceName, cityName, districtName, adcode) {
  const code = adcode ? String(adcode) : '';
  const prov = upsertAdmin(1, provinceName || cityName, null, code ? code.slice(0, 2) + '0000' : null);
  const city = upsertAdmin(2, cityName || provinceName, prov?.id ?? null, code ? code.slice(0, 4) + '00' : null);
  if (!districtName) return city;
  return upsertAdmin(3, districtName, city?.id ?? null, code || null) || city;
}
// 高德空字段常为 [] 而非空串，统一转字符串
const amapStr = (v) => (typeof v === 'string' ? v : '');
function poiItem(p, parent) {
  const [lng, lat] = String(p.location || '').split(',').map(Number);
  const parts = [amapStr(p.pname), amapStr(p.cityname), amapStr(p.adname)].filter(Boolean);
  // 直辖市 pname=cityname 时去重
  const uniq = parts.filter((v, i) => parts.indexOf(v) === i);
  return {
    amap_id: p.id, name: p.name, address: amapStr(p.address), type: amapStr(p.type),
    lng: lng || null, lat: lat || null,
    district_id: parent?.id || null,
    label: [...uniq, p.name].join(' · '),
  };
}

// 关键字搜真实小区/街道/地标：优先当前城市，全国兜底
r.get('/locations/poi', authOptional, wrap(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q || strLen(q) > 32) return ok(res, { list: [], configured: !!AMAP_WEB_KEY });
  if (!AMAP_WEB_KEY) return ok(res, { list: [], configured: false });
  try {
    const city = req.query.city ? String(req.query.city) : '';
    // extensions=all 才返回 adcode（base 模式无此字段，区县匹配会失败）
    let data = await amapFetch('/v3/place/text', { keywords: q, city, citylimit: city ? 'true' : 'false', offset: 15, page: 1, extensions: 'all' });
    if (!data.pois?.length && city) data = await amapFetch('/v3/place/text', { keywords: q, citylimit: 'false', offset: 15, page: 1, extensions: 'all' });
    const list = (data.pois || []).filter(p => p.location && p.name).map(p => {
      const parent = matchDistrict(amapStr(p.adcode), amapStr(p.cityname) || amapStr(p.pname), amapStr(p.adname), amapStr(p.pname));
      return poiItem(p, parent);
    });
    ok(res, { list, configured: true });
  } catch { ok(res, { list: [], configured: true }); }
}));

// 坐标逆编码：返回附近真实小区/街道/地标（含 township 街道名）
r.get('/locations/poi-reverse', authOptional, wrap(async (req, res) => {
  const lng = Number(req.query.lng), lat = Number(req.query.lat);
  if (!lng || !lat || lng < 73 || lng > 136 || lat < 3 || lat > 54) return fail(res, 40001, '坐标不合法');
  if (!AMAP_WEB_KEY) return ok(res, { list: [], township: null, configured: false });
  try {
    const data = await amapFetch('/v3/geocode/regeo', { location: `${lng.toFixed(6)},${lat.toFixed(6)}`, extensions: 'all', radius: 1000 });
    const rc = data.regeocode || {};
    const ac = rc.addressComponent || {};
    const parent = matchDistrict(amapStr(ac.adcode), amapStr(ac.city) || amapStr(ac.province), amapStr(ac.district), amapStr(ac.province));
    const pois = (rc.pois || []).filter(p => p.location && p.name)
      .sort((a, b) => Number(a.distance || 0) - Number(b.distance || 0)).slice(0, 10)
      .map(p => ({ ...poiItem(p, parent), distance: Math.round(Number(p.distance || 0)) }));
    // aois（面状区域，小区/园区本体）比点状 POI 更能代表"所在小区"
    const aois = (rc.aois || []).filter(a => a.location && a.name).slice(0, 3)
      .map(a => ({ ...poiItem({ ...a, cityname: amapStr(ac.city) || amapStr(ac.province), adname: amapStr(ac.district), pname: amapStr(ac.province) }, parent), distance: 0, is_aoi: true }));
    const seen = new Set(); const list = [];
    for (const p of [...aois, ...pois]) { if (!seen.has(p.name)) { seen.add(p.name); list.push(p); } }
    // 高德无结果时用逆编码地址本身兜底一条「当前位置」，保证定位后总有可选项
    if (!list.length && parent && rc.formatted_address) {
      list.push({
        amap_id: null, name: amapStr(ac.township) || amapStr(rc.formatted_address),
        address: amapStr(rc.formatted_address), type: '',
        lng, lat, district_id: parent.id,
        label: [...[amapStr(ac.province), amapStr(ac.city), amapStr(ac.district)].filter(Boolean), amapStr(ac.township)].filter(Boolean).join(' · '),
        distance: 0,
      });
    }
    ok(res, { list: list.slice(0, 10), township: amapStr(ac.township) || null, configured: true });
  } catch { ok(res, { list: [], township: null, configured: true }); }
}));

// 坐标 → 省/市/区县行政节点（定位按钮用）：高德逆编码 + 站内行政链匹配/补建
r.get('/locations/geo-admin', authOptional, wrap(async (req, res) => {
  const lng = Number(req.query.lng), lat = Number(req.query.lat);
  if (!lng || !lat || lng < 73 || lng > 136 || lat < 3 || lat > 54) return fail(res, 40001, '坐标不合法');
  if (!AMAP_WEB_KEY) return ok(res, { province: null, city: null, district: null, township: null });
  try {
    const data = await amapFetch('/v3/geocode/regeo', { location: `${lng.toFixed(6)},${lat.toFixed(6)}`, extensions: 'base' });
    const ac = data.regeocode?.addressComponent || {};
    const node = matchDistrict(amapStr(ac.adcode), amapStr(ac.city) || amapStr(ac.province), amapStr(ac.district), amapStr(ac.province));
    const chain = node ? locationChain(node.id) : [];
    const pick = lv => { const n = chain.find(c => c.level === lv); return n ? { id: n.id, name: n.name } : null; };
    // 直辖市链为 省L1>区L3（无L2），城市上下文回退省级，与前端城市选择器口径一致
    ok(res, { province: pick(1), city: pick(2) || pick(1), district: pick(3), township: amapStr(ac.township) || null });
  } catch { ok(res, { province: null, city: null, district: null, township: null }); }
}));

// 浏览器定位不可用时的兜底：按请求来源 IP 经高德 IP 定位到市（无区县精度）
r.get('/locations/ip-city', authOptional, wrap(async (req, res) => {
  if (!AMAP_WEB_KEY) return ok(res, { city: null });
  const ip = String(req.query.ip || req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || '';
  try {
    const data = await amapFetch('/v3/ip', ip ? { ip } : {});
    const province = amapStr(data.province), city = amapStr(data.city);
    if (!province && !city) return ok(res, { city: null });
    const node = matchDistrict(amapStr(data.adcode), city || province, '', province);
    const chain = node ? locationChain(node.id) : [];
    const c = chain.find(x => x.level === 2) || chain.find(x => x.level === 1);
    ok(res, { city: c ? { id: c.id, name: c.name } : null });
  } catch { ok(res, { city: null }); }
}));

export function locationChain(id) {
  const chain = [];
  let cur = get('SELECT * FROM t_location WHERE id=?', id);
  while (cur) { chain.unshift(cur); cur = cur.parent_id ? get('SELECT * FROM t_location WHERE id=?', cur.parent_id) : null; }
  return chain;
}
export function locationLabel(id) {
  return locationChain(id).map(l => l.name).join(' · ');
}

export function findCity(loc) {
  let cur = loc;
  while (cur && cur.level > 2) cur = get('SELECT * FROM t_location WHERE id=?', cur.parent_id);
  if (!cur) return null;
  // 直辖市标准链为 省L1>区L3（无L2），城市上下文回退省级，与 geo-admin/前端选择器口径一致
  return cur.level === 2 || cur.level === 1 ? cur : null;
}

r.get('/locations/search', authOptional, (req, res) => {
  const q = (req.query.q || '').trim();
  if (!q) return ok(res, { list: [] });
  // 小区/地标级（level4）优先，其次片区，避免同名行政区淹没精细结果
  const rows = all(`SELECT * FROM t_location WHERE name LIKE ? AND audit_status=1
    ORDER BY (level=4) DESC, level DESC, animal_count DESC LIMIT 20`, `%${q}%`);
  ok(res, { list: rows.map(l => ({ ...l, label: locationLabel(l.id) })) });
});

// 公开城市列表（审计 P1-24/P2-13）：求助/机构按城市筛选的数据源，不再前端硬编码
r.get('/locations/cities', (req, res) => {
  const rows = all(`SELECT id,name,adcode FROM t_location WHERE level=2 AND audit_status=1 ORDER BY animal_count DESC, id ASC LIMIT 100`);
  ok(res, { list: rows });
});

r.get('/locations/children', authOptional, (req, res) => {
  const pid = req.query.parent_id ? Number(req.query.parent_id) : null;
  const rows = pid
    ? all('SELECT * FROM t_location WHERE parent_id=? AND audit_status=1 ORDER BY name', pid)
    : all('SELECT * FROM t_location WHERE level=1 AND audit_status=1 ORDER BY name');
  ok(res, { list: rows });
});

r.get('/locations/reverse', authOptional, (req, res) => {
  const lng = Number(req.query.lng), lat = Number(req.query.lat);
  if (!lng || !lat || lng < 73 || lng > 136 || lat < 3 || lat > 54) return fail(res, 40001, '坐标不合法');
  const candidates = all('SELECT * FROM t_location WHERE level>=3 AND audit_status=1 AND lng IS NOT NULL');
  let best = null, bestD = Infinity;
  for (const c of candidates) {
    const d = distanceMeters(lng, lat, c.lng, c.lat);
    if (d < bestD) { bestD = d; best = c; }
  }
  if (best && bestD <= 3000) return ok(res, { location: { ...best, label: locationLabel(best.id) }, distance: Math.round(bestD) });
  const cities = all('SELECT * FROM t_location WHERE level=2 AND lng IS NOT NULL');
  let city = null, cd = Infinity;
  for (const c of cities) {
    const d = distanceMeters(lng, lat, c.lng, c.lat);
    if (d < cd) { cd = d; city = c; }
  }
  ok(res, { location: city ? { ...city, label: locationLabel(city.id) } : null, distance: city ? Math.round(cd) : null });
});

r.post('/locations', authRequired, (req, res) => {
  const b = req.body || {};
  const name = requireStr(b.name, '位置名称', 64, 2);
  if (hitSensitive(name)) return fail(res, 60001, '位置名称含违规词，请修改');
  const parent = get('SELECT * FROM t_location WHERE id=? AND audit_status=1', Number(b.parent_id));
  if (!parent || parent.level >= 4) return fail(res, 40001, '请选择合法的上级位置');
  const amapId = b.amap_id ? String(b.amap_id).slice(0, 32) : null;
  // 去重：同一高德 POI 或同父同名直接复用，避免同义标签膨胀（PRD 5.2）
  const dup = (amapId && get('SELECT * FROM t_location WHERE amap_id=?', amapId))
    || get('SELECT * FROM t_location WHERE parent_id=? AND name=?', parent.id, name);
  let lng = b.lng != null ? Number(b.lng) : parent.lng;
  let lat = b.lat != null ? Number(b.lat) : parent.lat;
  if (lng != null && lat != null && (isNaN(lng) || isNaN(lat) || lng < 73 || lng > 136 || lat < 3 || lat > 54))
    return fail(res, 40001, '坐标不合法');
  if (dup) {
    // 复用已有标签时回填更精确的坐标（历史手输标签可能无坐标）；
    // amap_id 仅高德 POI 回填并转正审核，逆编码兜底项（无 amap_id）不得把待审标签直接转正
    if (dup.lng == null && lng != null) run('UPDATE t_location SET lng=?, lat=?, geohash=? WHERE id=?', lng, lat, geohashEncode(lng, lat), dup.id);
    if (!dup.amap_id && amapId) run('UPDATE t_location SET amap_id=?, audit_status=1 WHERE id=?', amapId, dup.id);
    const fresh = get('SELECT * FROM t_location WHERE id=?', dup.id);
    return ok(res, { location: { ...fresh, label: locationLabel(fresh.id) }, existed: true });
  }
  // 高德 POI（官方数据）直接过审可用；纯手输标签保留待审标记，48小时任务自动通过（开发环境代运营）
  const audit = amapId ? 1 : 0;
  const info = run(`INSERT INTO t_location(parent_id,level,name,adcode,lng,lat,geohash,source,audit_status,amap_id,created_at)
    VALUES(?,?,?,?,?,?,?,2,?,?,?)`,
    parent.id, parent.level + 1, name, parent.adcode, lng, lat,
    lng != null && lat != null ? geohashEncode(lng, lat) : null, audit, amapId, now());
  const loc = get('SELECT * FROM t_location WHERE id=?', Number(info.lastInsertRowid));
  ok(res, { location: { ...loc, label: locationLabel(loc.id) }, pending_review: !audit });
});

r.get('/locations/:id', authOptional, (req, res) => {
  const l = get('SELECT * FROM t_location WHERE id=?', Number(req.params.id));
  if (!l) return fail(res, 40001, '位置不存在');
  ok(res, { ...l, label: locationLabel(l.id), chain: locationChain(l.id) });
});

export default r;