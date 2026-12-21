// Offline support. The app always starts from a complete saved copy, so it
// opens instantly and works without a connection. Shortly after each start this
// worker compares the copy with the site. If anything changed, it saves a new
// complete copy next to the old one, and the page is told that it is ready.
//
// When you add a file to the app, add it to this list.
const FILES = [
  './',
  'manifest.webmanifest',
  'css/app.css',
  'fonts/bodoni-moda-italic.woff2',
  'fonts/schibsted-grotesk.woff2',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
  'js/app.js',
  'js/backup.js',
  'js/charts.js',
  'js/contour-data.js',
  'js/db.js',
  'js/dom.js',
  'js/model.js',
  'js/overlay.js',
  'js/score.js',
  'js/video.js',
  'js/zip.js',
];
const ROOT = new URL('./', self.location).href;
const urls = FILES.map((file) => new URL(file, ROOT).href);
const SELF = new URL('sw.js', ROOT).href;

// Every copy has its own cache, named by time. DONE is written last, so a copy
// that was cut off is never used. Other GitHub Pages projects share this origin,
// so only caches with this prefix are touched.
const PREFIX = 'sonaten-app-';
const DONE = `${ROOT}complete`;

async function newestCopy() {
  const names = (await caches.keys()).filter((name) => name.startsWith(PREFIX)).sort().reverse();
  for (const name of names) {
    const cache = await caches.open(name);
    if (await cache.match(DONE)) return cache;
  }
  return null;
}

/** Fetches every file completely before anything is saved. */
const download = () => Promise.all([...urls, SELF].map(async (url) => {
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return { url, type: response.headers.get('content-type') ?? '', bytes: await response.arrayBuffer() };
}));

async function saveCopy(files) {
  const name = `${PREFIX}${Date.now()}`;
  const cache = await caches.open(name);
  // GitHub Pages marks files as fresh for ten minutes. Saved copies must not carry
  // that, or the browser would keep using old scripts right after an update.
  await Promise.all(files.map(({ url, type, bytes }) =>
    cache.put(url, new Response(bytes, { headers: { 'content-type': type, 'cache-control': 'no-cache' } }))));
  await cache.put(DONE, new Response(''));
  const old = (await caches.keys()).filter((other) => other.startsWith(PREFIX) && other !== name);
  await Promise.all(old.map((other) => caches.delete(other)));
}

function equal(a, b) {
  const [x, y] = [new Uint8Array(a), new Uint8Array(b)];
  return x.length === y.length && x.every((byte, i) => byte === y[i]);
}

async function refresh() {
  const files = await download();
  const copy = await newestCopy();
  const changed = [];
  for (const { url, bytes } of files) {
    const saved = await copy?.match(url);
    if (!saved || !equal(await saved.arrayBuffer(), bytes)) changed.push(url);
  }
  if (!changed.length) return;
  // A new worker may know about files that this one does not, so it takes over.
  if (changed.includes(SELF)) { await self.registration.update(); return; }
  await saveCopy(files);
  for (const page of await self.clients.matchAll({ type: 'window' })) page.postMessage('updated');
}

let running = null;
const refreshOnce = () => {
  running ??= refresh().catch(() => {}).finally(() => { running = null; }); // offline: keep the saved copy
  return running;
};

self.addEventListener('install', (event) => {
  event.waitUntil(download().then(saveCopy).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  if (event.data === 'refresh') event.waitUntil(refreshOnce());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = request.url.split(/[?#]/)[0].replace(/index\.html$/, '');
  if (request.method !== 'GET' || !urls.includes(url)) return;
  event.respondWith(newestCopy().then((copy) => copy?.match(url)).then((saved) => saved ?? fetch(request)));
  // Started from here and not by the app, so that even a broken version gets
  // replaced. The wait lets the page finish loading from the current copy first.
  if (request.mode === 'navigate') {
    event.waitUntil(new Promise((done) => { setTimeout(done, 2500); }).then(refreshOnce));
  }
});
