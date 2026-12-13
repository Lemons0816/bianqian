// 便签 PWA · Service Worker：缓存 App 外壳，使添加到主屏幕后能离线打开。
// 每次修改 app.js / config.js / styles.css 后都要把版本号 +1，
// 否则浏览器会一直用缓存里的旧文件，改了也看不到效果。
const CACHE = "bianqian-pwa-v31";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./modules.js",
  "./pomo-sync.js",
  "./config.js",
  "./vendor/supabase.js",
  "./icon-192.png",
  "./icon-512.png",
  "./manifest.webmanifest"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // 跨域请求（Supabase 的 REST / Auth / Realtime）一律走网络，不缓存。
  if (url.origin !== location.origin) return;

  // 页面导航：网络优先，失败回退到已缓存的 index.html（离线可用）。
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).catch(() => caches.match("./index.html"))
    );
    return;
  }

  // 静态资源：缓存优先，缺失时网络拉取并补缓存。
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((resp) => {
        const copy = resp.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
        return resp;
      });
    })
  );
});
