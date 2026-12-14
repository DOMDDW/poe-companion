// 离线缓存：只在安全上下文注册（https / localhost）
const CACHE = "poe-companion-v6";
const CORE = [
  "./", "./index.html", "./style.css", "./app.js", "./register-sw.js",
  "./lib/tree.js", "./lib/pob.js", "./lib/price.js", "./lib/market.js",
  "./lib/store.js", "./lib/item-parser.js", "./lib/pricing.js", "./lib/affix-data.js", "./lib/calc.js",
  "./data/bases.json", "./manifest.json", "./icons/icon.svg"
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  // 天赋树 8MB，走浏览器 HTTP 缓存，不进 SW 预缓存
  if (url.pathname.includes("/data/tree/")) return;
  // 计算接口必须实时，走缓存会拿到旧结果
  if (/\/(calc|health)$/.test(url.pathname)) return;
  e.respondWith(
    caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match("./index.html")))
  );
});
