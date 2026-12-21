// 앱 껍데기 캐시. 저장본 먼저(켜자마자 열리게) + 뒤에서 서버의 새 파일을 받아 저장본을 바꿈 → 다음에 열 때 새 버전.
// 화면(html)이 바뀌었으면 페이지에 'updated' 를 알려, 앱을 내려 둘 때 다시 열게 함 (index.html reloadIfUpdated).
// (예전엔 서버 먼저라 켤 때마다 GitHub 응답을 기다렸음 — 형님 2026-11-18 "켜는 데 2~3초")
// GitHub Pages가 10분 캐시 헤더를 보내므로 뒤에서 받을 때 cache:'no-cache'로 브라우저 캐시를 건너뜀.
// 파이어베이스 SDK(gstatic, 주소에 버전이 박혀 안 바뀜)도 여기 보관 — 아이폰이 브라우저 캐시를 자주 비워서.
const CACHE = 'worktodo-v7';
const SHELL = ['./', './index.html', './home/', './repeat.js', './holidays.json', './config.js', './manifest.json', './manifest-home.json',
  './icon-192.png', './icon-512.png', './icon-180.png', './icon-home-192.png', './icon-home-512.png', './icon-home-180.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
const SDK_HOST = 'https://www.gstatic.com', SDK_PATH = '/firebasejs/';
// 새로 받은 것을 저장본으로. 화면(html)이면 예전 저장본과 비교해 바뀌었을 때 페이지에 알림
async function save(key, res, nav) {
  const c = await caches.open(CACHE);
  if (!nav) { await c.put(key, res); return; }
  const old = await c.match(key);
  const body = await res.clone().text();
  await c.put(key, res);
  if (old && (await old.text()) !== body) {
    for (const w of await self.clients.matchAll({ type: 'window' })) w.postMessage({ type: 'updated' });
  }
}
// 화면이 뜬 뒤 페이지가 보내는 "새 화면 확인" — 그 페이지 주소(/worktodo/ 또는 /worktodo/home/)를 일반 요청으로 다시 받아 저장·비교
// (PC 크롬 앱은 켤 때의 화면 열기에서 아래 fetch 처리의 새 화면 받기가 저장되지 않음 — 2026-12-21 재현)
self.addEventListener('message', e => {
  if (!(e.data && e.data.type === 'check') || !e.source || !e.source.url) return;
  const u = new URL(e.source.url);
  if (u.origin !== location.origin) return;
  const key = u.origin + u.pathname;
  e.waitUntil(fetch(key, { cache: 'no-cache', credentials: 'same-origin' })
    .then(res => res.ok && res.type === 'basic' ? save(key, res, true) : null).catch(() => {}));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === SDK_HOST && url.pathname.startsWith(SDK_PATH)) {   // 파이어베이스 SDK: 저장본 있으면 그것만
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(req, copy))); }
      return res;
    })));
    return;
  }
  if (url.origin !== location.origin) return; // 그 밖의 외부 요청(파이어베이스 서버, 공휴일 최신본)은 건드리지 않음
  const nav = req.mode === 'navigate';
  const key = nav ? url.origin + url.pathname : req;   // 화면은 주소 뒤 ?d=… 를 빼고 보관 (알림으로 열 때도 저장본이 맞게)
  const net = fetch(req, { cache: 'no-cache' });
  e.waitUntil(net.then(res => res.ok ? save(key, res.clone(), nav) : null).catch(() => {}));
  e.respondWith(caches.match(key, { ignoreSearch: nav }).then(hit => hit || net.catch(() =>
    nav ? caches.match('./index.html') : Response.error())));
});

// ── 푸시 알림 받기 (서버 send-alarms.js 가 보냄) ──
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { title: '일정', body: e.data ? e.data.text() : '' }; }
  const title = d.title || '일정';
  const home = d.space === 'home';   // 개인 일정이면 보라 아이콘으로
  e.waitUntil(self.registration.showNotification(title, {
    body: d.body || '',
    tag: d.tag || undefined,          // 같은 알림은 겹치지 않게
    icon: home ? './icon-home-192.png' : './icon-192.png',
    badge: home ? './icon-home-192.png' : './icon-192.png',
    data: { date: d.date || '', space: home ? 'home' : 'work' }
  }));
});

// 알림을 누르면 앱을 그 날짜로 열기 (이미 열려 있으면 그 창으로)
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const data = e.notification.data || {};
  const date = data.date || '', space = data.space === 'home' ? 'home' : 'work';
  // 개인 일정 알림은 개인용 주소(home/)로 열어 제목·아이콘까지 개인 것으로 뜨게
  const target = new URL(space === 'home' ? './home/' + (date ? '?d=' + date : '')
                                          : './?s=work' + (date ? '&d=' + date : ''), self.location.href).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) {
      if ('focus' in c) { c.focus(); c.postMessage({ type: 'goto', date, space }); return; }
    }
    return self.clients.openWindow(target);
  }));
});
