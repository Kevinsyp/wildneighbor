import { showToast } from 'vant';
import { store, logout, setTokens } from './store.js';
import router from './router.js';

const BASE = '/api/v1';

// 管理后台页面使用独立的管理员令牌，与用户登录态互不干扰
const isAdminPage = () => typeof location !== 'undefined' && location.pathname.startsWith('/admin');

async function rawRequest(path, { method = 'GET', body, auth = true } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const token = isAdminPage() ? localStorage.getItem('wn_admin_token') : store.token;
  // 用自定义头 X-WN-Token 透传令牌：WorkBuddy 托管网关会剥离标准 Authorization 头，
  // 用 Authorization 会导致线上所有鉴权接口 40101、登录后闪退。后端 bearerToken() 优先读此头。
  if (auth && token) headers['X-WN-Token'] = token;
  const res = await fetch(BASE + path, {
    method, headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

export async function request(path, opts = {}) {
  let data;
  try {
    data = await rawRequest(path, opts);
  } catch {
    if (!opts.silent) showToast('网络异常，请稍后重试');
    throw Object.assign(new Error('network'), { code: -1 });
  }
  // 令牌过期：尝试刷新一次（管理后台走独立登录，不走用户刷新链路）
  // 登录/注册接口本身不走刷新链路，避免登录过程中的 401 触发跳转干扰
  const isAuthApi = path.startsWith('/auth/');
  if ((data.code === 40101 || data.code === 40102) && !isAdminPage() && !isAuthApi && store.refreshToken && opts.auth !== false && !opts._retried) {
    let r = null;
    try {
      r = await rawRequest('/auth/refresh', { method: 'POST', body: { refresh_token: store.refreshToken }, auth: false });
    } catch { /* 网络抖动：不清登录态，交由调用方重试 */ }
    if (r?.code === 0) {
      setTokens(r.data.token, r.data.refresh_token);
      return request(path, { ...opts, _retried: true });
    }
    if (r) { // 刷新被服务端明确拒绝 → 登录态确实失效
      logout();
      const cur = router.currentRoute.value;
      // 已在登录/注册页则不再跳转（否则会把当前登录页路径写进 redirect 造成回弹）
      if (!['/login', '/signin', '/register'].includes(cur.path)) {
        router.replace({ path: '/login', query: { redirect: cur.fullPath } });
      }
      throw Object.assign(new Error('auth'), { code: 40102 });
    }
    throw Object.assign(new Error('network'), { code: -1 });
  }
  // 管理令牌失效：清除并回到后台登录态
  if (isAdminPage() && (data.code === 40101 || data.code === 40102) && opts.auth !== false) {
    localStorage.removeItem('wn_admin_token');
  }
  if (data.code === 40101 && opts.silent401) throw Object.assign(new Error(data.message), { code: data.code });
  if (data.code !== 0) {
    if (!opts.silent) showToast(data.message || '请求失败');
    throw Object.assign(new Error(data.message), { code: data.code });
  }
  return data.data;
}

export async function uploadFile(file) {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(BASE + '/upload', {
    method: 'POST',
    headers: { 'X-WN-Token': store.token },
    body: form,
  });
  const data = await res.json();
  if (data.code !== 0) { showToast(data.message); throw new Error(data.message); }
  return data.data;
}

// 管理端图片上传（头像/运营位/勋章）：走管理员令牌，与用户令牌互不干扰
export async function adminUploadFile(file) {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(BASE + '/admin/upload', {
    method: 'POST',
    headers: { 'X-WN-Token': localStorage.getItem('wn_admin_token') || '' },
    body: form,
  });
  const data = await res.json();
  if (data.code !== 0) { showToast(data.message || '上传失败'); throw Object.assign(new Error(data.message), { code: data.code }); }
  return data.data;
}

export function uuid() {
  return (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}${Math.random()}`).replace(/-/g, '').slice(0, 32);
}