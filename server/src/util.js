import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import { get, run, now, DATA_DIR } from './db.js';

// ---- 密钥管理 ----
// 生产必须由环境变量注入；开发环境首次启动生成随机密钥并落盘（不入库、不进版本库），
// 避免硬编码常量导致任何人可伪造 token。
const IS_PROD = process.env.NODE_ENV === 'production';
function loadSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (IS_PROD) {
    console.error('[FATAL] 生产环境必须设置 JWT_SECRET 环境变量');
    process.exit(1);
  }
  const f = path.join(DATA_DIR, '.jwt_secret');
  try {
    const s = fs.readFileSync(f, 'utf8').trim();
    if (s.length >= 32) return s;
  } catch { /* 首次启动 */ }
  const s = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(f, s, { mode: 0o600 });
  return s;
}
const JWT_SECRET = loadSecret();

// ---- 统一响应与错误码（PRD 7.1 / 7.3）----
export class ApiError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
export const ok = (res, data = null) =>
  res.json({ code: 0, message: 'ok', data, trace_id: res.locals.traceId });
export const fail = (res, code, message) =>
  res.json({ code, message, data: null, trace_id: res.locals.traceId });

export function traceMiddleware(req, res, next) {
  res.locals.traceId = crypto.randomBytes(8).toString('hex');
  next();
}

// ---- 鉴权 ----
export function signToken(userId) {
  return jwt.sign({ uid: userId }, JWT_SECRET, { expiresIn: '2h' });
}
export function signRefresh(userId) {
  return jwt.sign({ uid: userId, typ: 'refresh' }, JWT_SECRET, { expiresIn: '30d' });
}
// 令牌读取：WorkBuddy 托管网关（腾讯 stgw）转发 /api/v1/* 时会剥离标准 Authorization 头
// （平台保留该头用于自身 __wb_rsc 鉴权），导致后端永远读不到令牌、所有鉴权接口 40101。
// 故前端改用自定义头 X-WN-Token 透传令牌；此处优先读自定义头，回退 Authorization 以兼容本地/直连。
function bearerToken(req) {
  const custom = req.headers['x-wn-token'];
  if (custom) return String(custom).replace(/^Bearer\s+/i, '');
  const h = req.headers.authorization;
  if (h && h.startsWith('Bearer ')) return h.slice(7);
  return null;
}
function readUser(req) {
  const token = bearerToken(req);
  if (!token) return null;
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    if (payload.typ === 'refresh') return null;
    const u = get('SELECT * FROM t_user WHERE id=? AND is_deleted=0', payload.uid);
    // 审计 P1-20：注销冷静期（status=4）旧令牌同样失效，仅登录链路可撤销注销
    if (!u || u.status === 3 || u.status === 4 || u.status === 5) return null;
    return u;
  } catch { return null; }
}
// 最近在线：鉴权通过后节流刷新 last_active_at（同一用户 5 分钟内只写一次，避免每请求写库）
const ACTIVE_THROTTLE_MS = 5 * 60_000;
function touchActive(u) {
  const t = now();
  if (!u.last_active_at || t - u.last_active_at > ACTIVE_THROTTLE_MS) {
    try { run('UPDATE t_user SET last_active_at=? WHERE id=?', t, u.id); } catch { /* 不阻塞主链路 */ }
    u.last_active_at = t;
  }
}
export function authOptional(req, res, next) { req.user = readUser(req); if (req.user) touchActive(req.user); next(); }
export function authRequired(req, res, next) {
  req.user = readUser(req);
  if (!req.user) return fail(res, 40101, '请先登录');
  touchActive(req.user);
  next();
}
// 账号处置执行（PRD 4.13）：1 限制发布（可评论评分）／2 禁言（不可发言）
export function checkPublish(user) {
  if (user.status === 1) return '账号已被限制发布';
  if (user.status === 2) return '账号已被禁言';
  return null;
}
export function checkSpeak(user) {
  if (user.status === 2) return '账号已被禁言，无法发言';
  return null;
}
export function verifyRefresh(token) {
  const p = jwt.verify(token, JWT_SECRET);
  if (p.typ !== 'refresh') throw new Error('bad token');
  return p.uid;
}

// ---- 后台管理鉴权（PRD 6.10）：独立令牌 typ:'admin'，与用户令牌互不通用 ----
export function signAdminToken(adminId) {
  return jwt.sign({ aid: adminId, typ: 'admin' }, JWT_SECRET, { expiresIn: '8h' });
}
export function adminRequired(req, res, next) {
  const token = bearerToken(req);
  if (!token) return fail(res, 40101, '请先登录后台');
  let p;
  try { p = jwt.verify(token, JWT_SECRET); } catch { return fail(res, 40102, '登录已过期，请重新登录'); }
  if (p.typ !== 'admin') return fail(res, 40101, '请先登录后台');
  const a = get('SELECT * FROM t_admin_user WHERE id=? AND status=1', p.aid);
  if (!a) return fail(res, 40101, '账号不存在或已停用');
  req.admin = a;
  next();
}
// 角色门槛：1 审核员／2 运营主管／3 超级管理员
export function adminRole(min) {
  return (req, res, next) => {
    if (req.admin.role < min) return fail(res, 40301, '权限不足');
    next();
  };
}
// 口令散列：scrypt + 随机盐，格式 salt$hash
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}$${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
}
export function verifyPassword(pw, stored) {
  const [salt, hash] = String(stored || '').split('$');
  if (!salt || !hash) return false;
  const h = crypto.scryptSync(pw, salt, 64);
  const expect = Buffer.from(hash, 'hex');
  return h.length === expect.length && crypto.timingSafeEqual(h, expect);
}

// ---- 标识生成 ----
const NO_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
export function genNo(len = 10) {
  let s = '';
  for (let i = 0; i < len; i++) s += NO_CHARS[crypto.randomInt(NO_CHARS.length)];
  return s;
}
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// 手机号哈希加盐：11 位手机号空间仅 1e11，无盐 sha256 可被彩虹表秒破。
// 盐与 JWT 密钥分离存放，phone_hash 仅作等值查询索引，明文 phone 列后续应加密或移除。
function loadPhoneSalt() {
  if (process.env.PHONE_HASH_SALT) return process.env.PHONE_HASH_SALT;
  const f = path.join(DATA_DIR, '.phone_salt');
  try {
    const s = fs.readFileSync(f, 'utf8').trim();
    if (s.length >= 32) return s;
  } catch { /* 首次启动 */ }
  const s = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(f, s, { mode: 0o600 });
  return s;
}
const PHONE_SALT = loadPhoneSalt();
export const phoneHash = (phone) =>
  crypto.createHmac('sha256', PHONE_SALT).update(String(phone)).digest('hex');

// ---- 地理工具 ----
const GEOHASH_B32 = '0123456789bcdefghjkmnpqrstuvwxyz';
export function geohashEncode(lng, lat, precision = 8) {
  let latMin = -90, latMax = 90, lngMin = -180, lngMax = 180;
  let hash = '', bit = 0, ch = 0, even = true;
  while (hash.length < precision) {
    if (even) {
      const mid = (lngMin + lngMax) / 2;
      if (lng >= mid) { ch = ch * 2 + 1; lngMin = mid; } else { ch *= 2; lngMax = mid; }
    } else {
      const mid = (latMin + latMax) / 2;
      if (lat >= mid) { ch = ch * 2 + 1; latMin = mid; } else { ch *= 2; latMax = mid; }
    }
    even = !even;
    if (++bit === 5) { hash += GEOHASH_B32[ch]; bit = 0; ch = 0; }
  }
  return hash;
}
export function distanceMeters(lng1, lat1, lng2, lat2) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad, dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
// WGS84 -> GCJ02（浏览器定位转高德坐标系）
export function wgs84ToGcj02(lng, lat) {
  const a = 6378245.0, ee = 0.00669342162296594323;
  const tLat = (x, y) => -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x))
    + (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3
    + (20 * Math.sin(y * Math.PI) + 40 * Math.sin(y / 3 * Math.PI)) * 2 / 3
    + (160 * Math.sin(y / 12 * Math.PI) + 320 * Math.sin(y * Math.PI / 30)) * 2 / 3;
  const tLng = (x, y) => 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x))
    + (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3
    + (20 * Math.sin(x * Math.PI) + 40 * Math.sin(x / 3 * Math.PI)) * 2 / 3
    + (150 * Math.sin(x / 12 * Math.PI) + 300 * Math.sin(x / 30 * Math.PI)) * 2 / 3;
  let dLat = tLat(lng - 105, lat - 35), dLng = tLng(lng - 105, lat - 35);
  const radLat = lat / 180 * Math.PI;
  let magic = Math.sin(radLat);
  magic = 1 - ee * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180) / ((a * (1 - ee)) / (magic * sqrtMagic) * Math.PI);
  dLng = (dLng * 180) / (a / sqrtMagic * Math.cos(radLat) * Math.PI);
  return [lng + dLng, lat + dLat];
}

// ---- 敏感词（开发版基础词库，正式环境接云厂商机审）----
const SENSITIVE_WORDS = ['捕兽夹', '捕鸟网', '活体交易', '出售幼崽', '有偿领养', '收费领养', '虐杀', '毒杀', '诱拍'];
export function hitSensitive(text) {
  if (!text) return null;
  for (const w of SENSITIVE_WORDS) if (text.includes(w)) return w;
  return null;
}

// ---- 校验助手 ----
export function strLen(s) { return [...(s || '')].length; }
export function requireStr(v, name, max, min = 1) {
  if (typeof v !== 'string' || strLen(v.trim()) < min) throw new ApiError(40001, `${name}不能为空`);
  if (strLen(v) > max) throw new ApiError(40002, `${name}超出长度上限${max}字`);
  return v.trim();
}
export function maskPhone(p) { return p ? p.slice(0, 3) + '****' + p.slice(7) : null; }

// 精确周岁（用户指令：展示确定数字而非区间）。优先 birth_date（YYYY-MM-DD），旧数据回退 birth_year（按1月1日估算）
export function exactAge(birthDate, birthYear) {
  let y, m = 1, d = 1;
  if (birthDate && /^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
    [y, m, d] = birthDate.split('-').map(Number);
  } else if (birthYear) {
    y = Number(birthYear);
  } else return null;
  const t = new Date();
  let age = t.getFullYear() - y;
  if (t.getMonth() + 1 < m || (t.getMonth() + 1 === m && t.getDate() < d)) age--;
  return age >= 0 && age <= 130 ? age : null;
}
// 校验出生日期：须满14周岁、不超120岁；返回 { date, year, teen } 或抛错信息
export function parseBirthDate(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))) return { error: '出生日期格式不合法' };
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return { error: '出生日期不存在' };
  const age = exactAge(dateStr);
  if (age == null || age < 14) return { error: '须年满14周岁' };
  if (age > 120) return { error: '出生日期不合法' };
  return { date: dateStr, year: y, teen: age < 18 ? 1 : 0 };
}

// ---- 消息（PRD 6.10 t_message）----
// type：1 互动／2 关注／3 私信／4 系统；sub_type：1 赞／2 藏／3 评／4 @／5 审核结果／6 档案新记录
// 系统通知（type=4）不受推送开关限制；青少年模式关闭私信。
export function pushMessage(receiverId, type, subType, actorId, objectType, objectId, content) {
  if (!receiverId || receiverId === actorId) return;
  const recv = get('SELECT teen_mode FROM t_user WHERE id=? AND is_deleted=0', receiverId);
  if (!recv) return;
  if (recv.teen_mode && type === 3) return;
  if (type !== 4) {
    const s = get('SELECT push_like,push_comment,push_follow,push_system FROM t_user_setting WHERE user_id=?', receiverId);
    if (s) {
      if (type === 1 && subType === 1 && !s.push_like) return;
      if (type === 1 && subType === 2 && !s.push_like) return;
      if (type === 1 && subType === 3 && !s.push_comment) return;
      if (type === 2 && !s.push_follow) return;
      // 审计 P2-7：push_system 落地——关闭后非关键系统通知不入库（审核结果/账号处置必达）
      if (type === 4 && !s.push_system && ![1, 2, 3].includes(subType)) return;
    }
  }
  run(`INSERT INTO t_message(receiver_id,type,sub_type,actor_id,object_type,object_id,content,is_read,created_at)
       VALUES(?,?,?,?,?,?,?,0,?)`, receiverId, type, subType, actorId, objectType, objectId, content, now());
}

// ---- 未成年人保护（PRD 4.14）----
// 青少年模式：关闭私信与陌生人关注、限制夜间时段、不展示精确点位、仅科普与记录类内容。
// PRD 未给出具体时段，按行业通行口径取 22:00—06:00，常量集中此处便于运营调整。
export const TEEN_NIGHT_START = 22;
export const TEEN_NIGHT_END = 6;
export function isTeenNight(d = new Date()) {
  const h = d.getHours();
  return h >= TEEN_NIGHT_START || h < TEEN_NIGHT_END;
}
export function teenBlocked(user, action) {
  if (!user || !user.teen_mode) return null;
  if (action === 'night' && isTeenNight()) return '青少年模式下 22:00—06:00 暂停使用，请明天再来';
  return null;
}

// ---- 坐标降级（PRD 4.13 / 5.5）----
// 敏感物种与关闭位置展示的档案统一走此函数，保证地图、档案详情、帖子卡片口径一致。
// 采用按档案 id 的确定性偏移，避免同一档案每次请求点位跳动。
export function degradeToCity(city, animalId) {
  const s1 = ((animalId * 2654435761) % 1000) / 1000;
  const s2 = ((animalId * 40503) % 1000) / 1000;
  return [city.lng + (s1 - 0.5) * 0.04, city.lat + (s2 - 0.5) * 0.04];
}

// ---- 可见性判定（PRD 5.3）----
export function isFriend(uid, otherId) {
  if (!uid) return false;
  const r = get(`SELECT 1 FROM t_follow a JOIN t_follow b
    ON a.follower_id=b.target_id AND a.target_id=b.follower_id
    WHERE a.follower_id=? AND a.target_id=? AND a.target_type=1 AND b.target_type=1`, uid, otherId);
  return !!r;
}
// 异步路由包装（审计 P1-30）：async handler 内 throw 统一转 next(err)，
// 避免 Express4 不捕获 Promise 拒绝导致 unhandledRejection 退出进程。
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function canViewPost(post, viewer) {
  if (post.status === 3) return false;
  const isAuthor = viewer && viewer.id === post.author_id;
  if (post.status === 0) return isAuthor;
  if (post.audit_status === 0 || post.audit_status === 2 || post.status === 2) return isAuthor;
  if (post.visibility === 1) return isAuthor;
  if (post.visibility === 2) return isAuthor || isFriend(viewer?.id, post.author_id);
  return true;
}