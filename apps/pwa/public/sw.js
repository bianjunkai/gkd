// 归刻·认知卸载 外壳缓存（切片 A 决策的落地更新：只缓存应用代码文件）。
// 隐私边界：不缓存、不读取任何用户数据——任务与心事内容只存在于 IndexedDB 一处；
// 卸载应用（清除站点数据）后正文不可恢复的验收不受影响。
// 策略：/assets/ 带哈希的不可变资源用缓存优先；入口页导航用网络优先、离线回落；
// 其余请求一律不拦截，走浏览器默认行为。

const VERSION = 'guike-shell-v1';
const SHELL = ['/', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 带哈希的不可变资源：缓存优先
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ??
          fetch(req).then((res) => {
            const copy = res.clone();
            caches.open(VERSION).then((cache) => cache.put(req, copy));
            return res;
          }),
      ),
    );
    return;
  }

  // 入口页：网络优先，离线回落到缓存
  if (req.mode === 'navigate' || req.destination === 'document') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((cache) => cache.put('/', copy));
          return res;
        })
        .catch(() => caches.match('/').then((hit) => hit ?? caches.match(req))),
    );
  }
});
