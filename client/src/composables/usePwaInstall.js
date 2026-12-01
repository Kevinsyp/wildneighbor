import { ref, computed } from 'vue';

// PWA 安装能力封装：平台检测 + 安装事件捕获 + 拒绝记忆
const DISMISS_KEY = 'wn_pwa_dismissed_at';
const DISMISS_DAYS = 7;

// 模块级单例状态（多组件共享）
const deferredPrompt = ref(null);
const installed = ref(false);
const dismissed = ref(false);
const swReady = ref(false);

const ua = navigator.userAgent;
const isIOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isSafari = /^((?!chrome|android|crios|fxios).)*safari/i.test(ua);
const isWechat = /micromessenger/i.test(ua);
const isFirefox = /firefox|fxios/i.test(ua);
const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

// 读取拒绝记忆
try {
  const t = Number(localStorage.getItem(DISMISS_KEY) || 0);
  if (t && Date.now() - t < DISMISS_DAYS * 86400_000) dismissed.value = true;
} catch {}

installed.value = isStandalone;

function onBeforeInstall(e) {
  e.preventDefault();
  deferredPrompt.value = e;
}
function onInstalled() {
  installed.value = true;
  deferredPrompt.value = null;
}

// 审计 P2-18：模块加载即绑定（main.js import 时），不再等 Me 页挂载——
// beforeinstallprompt 可能在用户到达 Me 之前就触发，晚绑定会永久丢失安装机会
window.addEventListener('beforeinstallprompt', onBeforeInstall);
window.addEventListener('appinstalled', onInstalled);

export function usePwaInstall() {

  // 可安装：捕获到安装事件 且 未安装 且 未拒绝
  const canInstall = computed(() => !!deferredPrompt.value && !installed.value && !dismissed.value);
  // iOS 需手动引导（Safari 无 beforeinstallprompt）
  const showIOSGuide = computed(() => isIOS && isSafari && !installed.value && !dismissed.value && !isWechat);
  // 微信内提示去浏览器打开
  const showWechatTip = computed(() => isWechat && !installed.value);
  // 不支持的浏览器（Firefox 等）
  const unsupported = computed(() => !canInstall.value && !showIOSGuide.value && !showWechatTip.value && !installed.value && (isFirefox || (!isIOS && !deferredPrompt.value && swReady.value)));

  async function install() {
    if (!deferredPrompt.value) return { outcome: 'unavailable' };
    deferredPrompt.value.prompt();
    const choice = await deferredPrompt.value.userChoice;
    deferredPrompt.value = null;
    if (choice.outcome === 'dismissed') dismiss();
    return choice;
  }

  function dismiss() {
    dismissed.value = true;
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch {}
  }

  return { canInstall, showIOSGuide, showWechatTip, unsupported, installed, isIOS, isWechat, install, dismiss, swReady };
}

// main.js 注册 SW 后调用，标记就绪
export function markSwReady() { swReady.value = true; }
