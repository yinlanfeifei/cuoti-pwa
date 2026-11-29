/* Service Worker：离线缓存核心资源，实现 PWA 离线能力 */
const CACHE_NAME = "cuoti-pwa-v1";

/* 需要预先缓存的静态资源（相对路径，保证子路径部署也能用） */
const PRECACHE = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
];

/* 安装阶段：预缓存全部静态资源 */
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE))
  );
  self.skipWaiting(); /* 立即激活，不等旧 SW 退出 */
});

/* 激活阶段：清理旧版本缓存 */
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

/* 拦截请求：缓存优先，网络兜底（静态资源）；API 请求直接走网络 */
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  /* WorkBuddy / AI 接口属于动态数据，不做缓存，保证数据实时 */
  if (url.pathname.includes("/api/") || event.request.method !== "GET") return;
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request).then((resp) => {
      /* 顺手把新资源放进缓存，下次离线可用 */
      const clone = resp.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
      return resp;
    }).catch(() => caches.match("./index.html")) /* 离线且未命中时回退到首页 */
    )
  );
});
