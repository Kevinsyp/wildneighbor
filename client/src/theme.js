// 深色模式（审计 P2-3）：跟随系统 + 手动覆盖（auto/light/dark）。
// main.js 启动即调用 initTheme()，避免首屏闪烁；Settings 提供切换。
import { ref } from 'vue';

const KEY = 'wn_theme';
const mq = window.matchMedia('(prefers-color-scheme: dark)');

// 用户偏好（持久化）：auto / light / dark
export const themeMode = ref(localStorage.getItem(KEY) || 'auto');

// 实际生效的深浅色
export const isDark = ref(false);

function apply() {
  isDark.value = themeMode.value === 'dark' || (themeMode.value === 'auto' && mq.matches);
  const root = document.documentElement;
  root.classList.toggle('dark', isDark.value);
  // Vant 组件深色（官方 dark 主题类）
  root.classList.toggle('van-theme-dark', isDark.value);
  // 浏览器/PWA 状态栏颜色跟随
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', isDark.value ? '#14171A' : '#1FA67A');
}

export function setThemeMode(mode) {
  themeMode.value = mode;
  if (mode === 'auto') localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, mode);
  apply();
}

export function initTheme() {
  apply();
  mq.addEventListener('change', () => { if (themeMode.value === 'auto') apply(); });
}
