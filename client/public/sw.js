/* 遇见Ta PWA Service Worker
 * 策略：网络优先 + App Shell 缓存兜底（动态社区不做全离线，API 不缓存保证实时）
 * 版本：每次发布递增 CACHE_VERSION 以淘汰旧缓存
 */
const CACHE_VERSION = 'wn-v4';
const SHELL_CACHE = `${CACHE_VERSION}-shell`;
const OFFLINE_URL = '/offline.html';

// 预缓存 App Shell（离线/弱网兜底）
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/offline.html',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// 判断是否静态资源（可缓存兜底）
function isStaticAsset(url) {
  return url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/') ||
    /\.(js|css|png|jpg|jpeg|webp|svg|woff2?)$/.test(url.pathname);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // API / 上传文件：纯网络，不缓存（保证数据实时，失败由前端处理）
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/uploads/')) return;

  // 导航请求（HTML 页面）：网络优先，失败回退缓存壳 / 离线页 / 403 激活提示
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          // 网关 403「链接不完整」→ 返回激活提示页（sharecode Cookie 过期）
          if (res.status === 403) return caches.match(OFFLINE_URL);
          const copy = res.clone();
          caches.open(SHELL_CACHE).then((c) => c.put('/index.html', copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('/index.html').then((r) => r || caches.match(OFFLINE_URL)))
    );
    return;
  }

  // 静态资源：网络优先 + 缓存兜底（ stale-while-revalidate 变体）
  if (isStaticAsset(url)) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || Response.error()))
    );
  }
});
