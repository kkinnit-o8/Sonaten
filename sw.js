// Offline support. The app always starts from a complete saved copy, so it
// opens instantly and works without a connection. After each start the copy is
// compared with the site; if anything changed, the whole set is replaced at
// once and the page is told that a new version is ready.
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
  'js/score.js',
  'js/video.js',
  'js/zip.js',
];
// Other GitHub Pages projects share this origin, so only touch our own cache.
const CACHE = 'sonaten-app';
const ROOT = new URL('./', self.location).href;
const urls = FILES.map((file) => new URL(file, ROOT).href);

const download = () => Promise.all(urls.map(async (url) => {
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return [url, response];
}));

// GitHub Pages marks files as fresh for ten minutes. Saved copies must not carry
// that, or the browser would keep using old scripts right after an update.
const asSaved = (response) => new Response(response.body, {
  headers: { 'content-type': response.headers.get('content-type') ?? '', 'cache-control': 'no-cache' },
});

async function save(files) {
  const cache = await caches.open(CACHE);
  await Promise.all(files.map(([url, response]) => cache.put(url, asSaved(response))));
}

function equal(a, b) {
  const [x, y] = [new Uint8Array(a), new Uint8Array(b)];
  return x.length === y.length && x.every((byte, i) => byte === y[i]);
}

async function refresh() {
  const files = await download();
  const cache = await caches.open(CACHE);
  const same = await Promise.all(files.map(async ([url, response]) => {
    const saved = await cache.match(url);
    return !!saved && equal(await saved.arrayBuffer(), await response.clone().arrayBuffer());
  }));
  if (same.every(Boolean)) return false;
  await save(files);
  return true;
}

self.addEventListener('install', (event) => {
  event.waitUntil(download().then(save).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  if (event.data !== 'refresh') return;
  event.waitUntil(refresh().then(
    (changed) => { if (changed) event.source.postMessage('updated'); },
    () => {}, // offline: keep using the saved copy
  ));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = request.url.split(/[?#]/)[0].replace(/index\.html$/, '');
  if (request.method !== 'GET' || !urls.includes(url)) return;
  event.respondWith(caches.open(CACHE)
    .then((cache) => cache.match(url))
    .then((saved) => saved ?? fetch(request)));
});
