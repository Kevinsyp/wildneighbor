import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { traceMiddleware, fail, ApiError } from './util.js';
import { refreshAllAggregates } from './aggregate.js';
import authRoutes from './routes/auth.js';
import userRoutes from './routes/users.js';
import locationRoutes from './routes/locations.js';
import postRoutes from './routes/posts.js';
import animalRoutes from './routes/animals.js';
import mapRoutes from './routes/map.js';
import interactRoutes from './routes/interact.js';
import feedRoutes from './routes/feed.js';
import searchRoutes from './routes/search.js';
import governRoutes from './routes/govern.js';
import uploadRoutes from './routes/upload.js';
import dmRoutes from './routes/dm.js';
import adminRoutes from './routes/admin.js';
import adoptionRoutes from './routes/adoption.js';
import rescueRoutes from './routes/rescue.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

// ---- 安全头与全局限流（审计 P1-29，零依赖实现）----
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=()');
  next();
});
// 单 IP 每分钟最多 600 次 API 请求（正常浏览远低于此，防刷接口）
const apiHits = new Map();
setInterval(() => {
  const t = Date.now();
  for (const [k, v] of apiHits) if (t > v.resetAt) apiHits.delete(k);
}, 60_000).unref();
app.use('/api', (req, res, next) => {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  const rec = apiHits.get(ip);
  const t = Date.now();
  if (!rec || t > rec.resetAt) apiHits.set(ip, { count: 1, resetAt: t + 60_000 });
  else if (++rec.count > 600) return fail(res, 42901, '请求过于频繁，请稍后再试');
  next();
});

app.use(express.json({ limit: '2mb' }));
app.use(traceMiddleware);

// ---- 健康检查（审计 P2-17）：托管平台探活/人工巡检用，不鉴权不落日志 ----
app.get('/health', async (req, res) => {
  try {
    const { get } = await import('./db.js');
    get('SELECT 1');
    res.json({
      ok: true, uptime: Math.round(process.uptime()), ts: Date.now(),
      // 数据量水位：沙箱重启/数据丢失巡检用（无敏感信息）
      users: get('SELECT COUNT(*) c FROM t_user').c,
      posts: get('SELECT COUNT(*) c FROM t_post').c,
    });
  } catch {
    res.status(503).json({ ok: false });
  }
});

// ---- 请求日志落盘（审计 P2-17）：仅 API 请求，NDJSON 追加，按天分文件，保留 7 天 ----
import fs from 'node:fs';
const LOG_DIR = path.join(__dirname, '..', 'data', 'logs');
try { fs.mkdirSync(LOG_DIR, { recursive: true }); } catch {}
app.use('/api', (req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    try {
      const day = new Date().toISOString().slice(0, 10);
      const line = JSON.stringify({
        ts: start, method: req.method, path: req.path, status: res.statusCode,
        ms: Date.now() - start, uid: req.user?.id || 0, ip: req.ip, trace: res.locals.traceId || '',
      }) + '\n';
      fs.appendFile(path.join(LOG_DIR, `api-${day}.log`), line, () => {});
    } catch {}
  });
  next();
});
// 日志清理：启动清一次 + 每天一次，删除 7 天前的日志文件
function cleanLogs() {
  try {
    const cutoff = Date.now() - 7 * 86400_000;
    for (const f of fs.readdirSync(LOG_DIR)) {
      const m = f.match(/^api-(\d{4}-\d{2}-\d{2})\.log$/);
      if (m && new Date(m[1]).getTime() < cutoff) fs.unlink(path.join(LOG_DIR, f), () => {});
    }
  } catch {}
}
cleanLogs();
setInterval(cleanLogs, 86400_000).unref();

app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads'), { maxAge: '7d' }));

const api = express.Router();
api.use(authRoutes);
api.use(userRoutes);
api.use(locationRoutes);
api.use(postRoutes);
api.use(animalRoutes);
api.use(mapRoutes);
api.use(interactRoutes);
api.use(feedRoutes);
api.use(searchRoutes);
api.use(governRoutes);
api.use(uploadRoutes);
api.use(dmRoutes);
api.use(adminRoutes);
api.use(adoptionRoutes);
api.use(rescueRoutes);
app.use('/api/v1', api);

// 托管前端构建产物（单端口部署）：静态资源 + SPA history 回退
// 发布包内 dist 拷贝至 server/public；本地开发回退到 client/dist
// 缓存策略：带内容哈希的 assets 长缓存；index.html 不缓存（否则发布后用户最长1小时仍加载旧版页面）
const bundledDist = path.join(__dirname, '..', 'public');
const clientDist = fs.existsSync(bundledDist) ? bundledDist : path.join(__dirname, '..', '..', 'client', 'dist');
const NO_CACHE = { 'Cache-Control': 'no-cache' };
app.use(express.static(clientDist, {
  index: false,
  setHeaders(res, filePath) {
    res.setHeader('Cache-Control', filePath.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
    // PWA manifest 标准 MIME（部分浏览器严格校验）
    if (filePath.endsWith('.webmanifest')) res.setHeader('Content-Type', 'application/manifest+json');
  },
}));
app.get(/^\/(?!api\/|uploads\/).*/, (req, res) => {
  // 审计 P1-31：带扩展名的缺失资源（如旧页面引用的已清 assets）返回 404，
  // 不再回 index.html 造成「JS 当 HTML 解析」白屏；仅无扩展名的路由回 SPA 入口
  if (path.extname(req.path)) return res.status(404).type('text/plain').send('Not Found');
  res.set(NO_CACHE).sendFile(path.join(clientDist, 'index.html'));
});

app.use((err, req, res, next) => {
  console.error(`[${res.locals.traceId}]`, err);
  if (err instanceof ApiError) return fail(res, err.code, err.message);
  fail(res, 50001, '服务端内部错误');
});

// 审计 P1-30：进程级兜底，未捕获异常只记日志不退出
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err);
});

// 异步聚合任务（PRD 5.7）：评分/统计/新鲜度/草稿清理，主链路不等结果
// 审计 P2-16/17：每 60s 只增量重算近 5 分钟有变动的对象；每小时全量兜底一次
let aggTick = 0;
setInterval(() => {
  try {
    aggTick++;
    refreshAllAggregates(aggTick % 60 === 0 ? 0 : Date.now() - 5 * 60_000);
  } catch (e) { console.error('aggregate job:', e.message); }
}, 60_000);

// 上传孤儿文件清理（审计 P2-17）：每 6 小时一次，24h 宽限防误删刚上传未提交的图
import { cleanOrphanUploads } from './routes/upload.js';
setInterval(cleanOrphanUploads, 6 * 3600_000).unref();

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', async () => {
  console.log(`WildNeighbor server listening on http://localhost:${PORT}`);
  // 空库自动初始化种子（线上沙箱首次启动或数据重置时恢复演示数据，不影响已有运行时数据）
  try {
    const { get } = await import('./db.js');
    if (get('SELECT COUNT(*) c FROM t_user').c === 0) {
      console.log('[boot] 检测到空库，自动初始化种子数据…');
      await import('./seed.js');
    }
  } catch (e) { console.error('boot seed:', e.message); }
  // 全国行政区划补齐（幂等）：线上库有用户数据不走种子，须在此独立导入，
  // 否则外地 POI 匹配不到区县节点，发帖选位置会被「缺少所属区县」拦截
  try {
    const { get } = await import('./db.js');
    if (get('SELECT COUNT(*) c FROM t_location WHERE level=2').c < 300) {
      console.log('[boot] 补齐全国省市区县行政区划…');
      await import('./import_areas.js');
    }
  } catch (e) { console.error('boot areas:', e.message); }
  // 位置数据一致性修复（幂等）：合并直辖市旧三层链与区划导入产生的重复节点、回填种子坐标
  try {
    const { migrateLocations } = await import('./migrate_locations.js');
    migrateLocations();
  } catch (e) { console.error('boot migrate locations:', e.message); }
  try { refreshAllAggregates(); } catch (e) { console.error('initial aggregate:', e.message); }
});