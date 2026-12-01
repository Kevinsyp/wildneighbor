// 统一返回逻辑：优先回到应用内上一页；直接打开/刷新进来的页面（无站内历史）按页面归属兜底。
// fallback 传字符串路径或 (route) => 路径的函数。
export function smartBack(router, fallback = '/') {
  const back = window.history.state && window.history.state.back;
  if (typeof back === 'string' && back.startsWith('/')) {
    router.back();
    return;
  }
  const target = typeof fallback === 'function' ? fallback(router.currentRoute.value) : fallback;
  router.replace(target || '/');
}
