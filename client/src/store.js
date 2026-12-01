import { reactive } from 'vue';
import { request } from './api.js';

export const store = reactive({
  token: localStorage.getItem('wn_token') || '',
  refreshToken: localStorage.getItem('wn_refresh') || '',
  user: null,
  // 地图/发帖共用的当前位置（GCJ02），默认杭州西湖
  location: JSON.parse(localStorage.getItem('wn_location') || 'null') || { lng: 120.1551, lat: 30.2741, city_id: 2, city_name: '杭州市' },
});

export function setTokens(token, refresh) {
  store.token = token;
  store.refreshToken = refresh;
  localStorage.setItem('wn_token', token);
  localStorage.setItem('wn_refresh', refresh);
}

export function setLocation(loc) {
  store.location = loc;
  localStorage.setItem('wn_location', JSON.stringify(loc));
}

// 拉取本人资料。返回 { user, status }：
// status: 'ok' 成功 / 'unauth' 登录态确实失效（已清令牌）/ 'error' 网络或服务异常（保留登录态，可重试）
// 关键：绝不把临时网络失败当成未登录，避免「我的」页误弹回登录。
export async function fetchMe() {
  if (!store.token) return { user: null, status: 'unauth' };
  try {
    store.user = await request('/users/me', { silent: true, silent401: true });
    return { user: store.user, status: 'ok' };
  } catch (e) {
    if (e.code === 40101 || e.code === 40102 || e.message === 'auth') {
      logout();
      return { user: null, status: 'unauth' };
    }
    return { user: store.user, status: 'error' };
  }
}

export function logout() {
  store.token = '';
  store.refreshToken = '';
  store.user = null;
  localStorage.removeItem('wn_token');
  localStorage.removeItem('wn_refresh');
  // 审计 P2-8：退出同时清用户级本地缓存（位置等），避免下一位使用者看到上一位的缓存
  localStorage.removeItem('wn_location');
}

// 多标签登录态同步（审计 P2-8）：其他标签退出/换号时，本标签同步清除或更新令牌，
// 避免「一个标签已退出、另一个标签仍带旧令牌请求」的错乱。
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === 'wn_token') {
      const t = e.newValue || '';
      if (!t) {
        store.token = ''; store.refreshToken = ''; store.user = null;
        localStorage.removeItem('wn_refresh');
      } else if (t !== store.token) {
        store.token = t;
        store.refreshToken = localStorage.getItem('wn_refresh') || '';
        store.user = null;
        fetchMe();
      }
    }
  });
}

export const isLoggedIn = () => !!store.token;

export const CATEGORY_LABEL = { 1: '猫', 2: '狗', 3: '鸟', 4: '昆虫', 5: '其他' };
export const TEMPER_LABEL = { 1: '温顺亲人', 2: '胆小警惕', 3: '活泼好动', 4: '比较怕人', 5: '有攻击性', 6: '不确定' };
export const HEALTH_LABEL = { 1: '健康', 2: '受伤', 3: '瘦弱', 4: '怀孕', 5: '幼崽', 6: '不确定' };
export const LIFECYCLE_LABEL = { 1: '活跃', 2: '待确认', 3: '已离开', 4: '已领养', 5: '已离世' };

export function timeAgo(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 3600_000) return Math.max(1, Math.floor(diff / 60_000)) + '分钟前';
  if (diff < 86400_000) return Math.floor(diff / 3600_000) + '小时前';
  if (diff < 30 * 86400_000) return Math.floor(diff / 86400_000) + '天前';
  return new Date(ts).toLocaleDateString('zh-CN');
}