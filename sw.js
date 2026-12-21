// Offline support. The app always starts from a complete saved copy, so it
// opens instantly and works without a connection. Shortly after each start this
// worker compares the copy with the site. If anything changed, it saves a new
// complete copy next to the old one, and the page is told that it is ready.
//
// When you add a file to the app, add it to this list. The recording is not on
// it, because it is large and never changes: js/listen.js saves it once.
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
  'js/listen.js',
  'js/model.js',
  'js/overlay.js',
  'js/recording.js',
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

let opened = 0; // when a page was last opened
/** A page has to load completely from one copy, and only hears about a new one after that. */
async function pagesLoaded() {
  while (Date.now() - opened < 2500) await new Promise((done) => { setTimeout(done, 100); });
}

async function refresh() {
  await pagesLoaded();
  again = false;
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
  await pagesLoaded(); // another one may have been opened during the download
  await saveCopy(files);
  for (const page of await self.clients.matchAll({ type: 'window' })) page.postMessage('updated');
}

let running = null;
let again = false; // whether the app was opened during the check that is running
const refreshOnce = () => {
  again = true;
  running ??= (async () => {
    while (again) await refresh().catch(() => {}); // offline: keep the saved copy
    running = null;
  })();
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

/**
 * The recording as js/listen.js has saved it. Players ask for a file in pieces,
 * and Safari only accepts an answer with exactly the piece it asked for.
 */
async function savedRecording(request) {
  const cache = await caches.open('sonaten-recording');
  const saved = await cache.match(request.url.split('?')[0]);
  if (!saved) return fetch(request);
  const file = await saved.blob();
  const headers = { 'content-type': 'audio/mpeg', 'accept-ranges': 'bytes' };
  const [, first, last] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range')) ?? [];
  if (!first) return new Response(file, { headers });
  const from = Number(first);
  const to = Math.min(last ? Number(last) : Infinity, file.size - 1);
  if (from > to) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${file.size}` } });
  return new Response(file.slice(from, to + 1), {
    status: 206,
    headers: { ...headers, 'content-range': `bytes ${from}-${to}/${file.size}`, 'content-length': to - from + 1 },
  });
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method === 'GET' && request.url.endsWith('.mp3?saved')) {
    event.respondWith(savedRecording(request));
    return;
  }
  const url = request.url.split(/[?#]/)[0].replace(/index\.html$/, '');
  if (request.method !== 'GET' || !urls.includes(url)) return;
  event.respondWith(newestCopy().then((copy) => copy?.match(url)).then((saved) => saved ?? fetch(request)));
  // Started from here and not by the app, so that even a broken version gets replaced.
  if (request.mode === 'navigate') {
    opened = Date.now();
    event.waitUntil(refreshOnce());
  }
});
