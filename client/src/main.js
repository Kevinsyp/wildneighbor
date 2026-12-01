import { createApp } from 'vue';
import Vant from 'vant';
import 'vant/lib/index.css';
import App from './App.vue';
import router from './router.js';
import './styles.css';
import { markSwReady } from './composables/usePwaInstall.js';
import { initTheme } from './theme.js';

// 深色模式（审计 P2-3）：挂载前应用，避免首屏浅色闪烁
initTheme();

createApp(App).use(Vant).use(router).mount('#app');

// 键盘弹出适配：聚焦输入框时滚入可视区（配合 viewport interactive-widget=resizes-content）
document.addEventListener('focusin', (e) => {
  const el = e.target;
  if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
    setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300);
  }
});

// PWA：注册 Service Worker（生产环境；失败静默降级为普通网页）
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then(() => markSwReady())
      .catch((e) => console.warn('[PWA] SW 注册失败，降级为普通网页:', e.message));
  });
}