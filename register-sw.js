'use strict';

// 注册 Service Worker：只在 https / localhost 等安全上下文生效。
// 离线缓存不可用时不影响在线功能。
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
