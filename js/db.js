// All data lives in IndexedDB on this device. Video files sit in their own
// store, so lists never have to load them.
//
//   settings  { key, value }
//   parts     { id, name, start, end, target?, updatedAt }
//   logs      { id, partId, bpm, date, createdAt }
//   videos    { id, partId, bpm, date, createdAt, updatedAt, name, type, size, duration, thumb }
//   files     { id, n, blob }      piece n of the video with this id

import { DEFAULT_PARTS, DEFAULT_TARGET } from './score.js';
import { byPosition } from './model.js';

const PIECE = 8 * 1024 * 1024;
let connection = null;

function open() {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('sonaten', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('settings', { keyPath: 'key' }).put({ key: 'target', value: DEFAULT_TARGET });
      const parts = db.createObjectStore('parts', { keyPath: 'id' });
      DEFAULT_PARTS.forEach((part) => parts.put(part));
      db.createObjectStore('logs', { keyPath: 'id' });
      db.createObjectStore('videos', { keyPath: 'id' });
      db.createObjectStore('files', { keyPath: ['id', 'n'] });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); connection = null; };
      db.onclose = () => { connection = null; };
      resolve(db);
    };
    request.onerror = () => { connection = null; reject(request.error); };
  });
  return connection;
}

/**
 * Runs work(transaction) and resolves once the data is safely committed.
 * iOS can drop the database connection while the app is in the background, so
 * a transaction that fails to start is tried once more on a new connection.
 */
async function transact(stores, mode, work) {
  const begin = async () => (await open()).transaction(stores, mode);
  let tx;
  try {
    tx = await begin();
  } catch {
    connection = null;
    tx = await begin();
  }
  return new Promise((resolve, reject) => {
    let result;
    tx.oncomplete = () => resolve(result instanceof IDBRequest ? result.result : undefined);
    tx.onabort = () => reject(tx.error ?? new Error('The change was not saved.'));
    try { result = work(tx); } catch (error) { tx.abort(); reject(error); }
  });
}

const all = (store) => transact(store, 'readonly', (tx) => tx.objectStore(store).getAll());

/** Everything except the video files. */
export async function load() {
  const [settings, parts, logs, videos] = await Promise.all(['settings', 'parts', 'logs', 'videos'].map(all));
  return {
    settings: Object.fromEntries(settings.map(({ key, value }) => [key, value])),
    parts: parts.sort(byPosition),
    logs,
    videos,
  };
}

export const put = (store, ...records) =>
  transact(store, 'readwrite', (tx) => { records.forEach((r) => tx.objectStore(store).put(r)); });

export const remove = (store, id) =>
  transact(store, 'readwrite', (tx) => { tx.objectStore(store).delete(id); });

export const setSetting = (key, value) => put('settings', { key, value });

const pieces = (id) => IDBKeyRange.bound([id, 0], [id, Infinity]);

/** The stored file for a video, or null if any of it is missing. */
export async function videoFile({ id, size, type }) {
  const stored = await transact('files', 'readonly', (tx) => tx.objectStore('files').getAll(pieces(id)));
  const file = new Blob(stored.map((piece) => piece.blob), { type });
  return file.size === size ? file : null;
}

/**
 * Stores a video. The picked file is copied piece by piece instead of being
 * stored as it is: on iOS a stored File can become unreadable once the app is
 * closed (WebKit bug 331240), while Blobs made by the page stay intact. The
 * record in `videos` is written last, so a half-copied video never shows up.
 */
export const addVideo = (video, file, onProgress) => whileSaving(async () => {
  let gone = false;
  try {
    for (let n = 0; n * PIECE < file.size; n++) {
      const bytes = await file.slice(n * PIECE, (n + 1) * PIECE).arrayBuffer();
      await put('files', { id: video.id, n, blob: new Blob([bytes]) });
      onProgress?.(Math.min(1, ((n + 1) * PIECE) / file.size));
    }
    const stored = await videoFile(video);
    if (!stored?.size || !(await stored.slice(-1024).arrayBuffer()).byteLength) {
      throw new Error('The video could not be read back after saving.');
    }
    await transact(['parts', 'videos'], 'readwrite', (tx) => {
      tx.objectStore('parts').get(video.partId).onsuccess = ({ target }) => {
        if (target.result) tx.objectStore('videos').put(video);
        else { gone = true; tx.abort(); }
      };
    });
  } catch (error) {
    await removeVideo(video.id).catch(() => {});
    throw gone ? new Error('Its part was deleted in the meantime.') : error;
  }
});

/** Runs forEach on the records of a store that pass the test, inside a transaction. */
const each = (tx, store, test, forEach) => {
  tx.objectStore(store).getAll().onsuccess = ({ target }) => target.result.filter(test).forEach(forEach);
};

const dropVideo = (tx, id) => {
  tx.objectStore('videos').delete(id);
  tx.objectStore('files').delete(pieces(id));
};

export const removeVideo = (id) =>
  transact(['videos', 'files'], 'readwrite', (tx) => { dropVideo(tx, id); });

export const removePart = (id) =>
  transact(['parts', 'logs', 'videos', 'files'], 'readwrite', (tx) => {
    tx.objectStore('parts').delete(id);
    each(tx, 'logs', (log) => log.partId === id, (log) => tx.objectStore('logs').delete(log.id));
    each(tx, 'videos', (video) => video.partId === id, (video) => dropVideo(tx, video.id));
  });

const whileSaving = (work) =>
  (navigator.locks ? navigator.locks.request('sonaten-saving', { mode: 'shared' }, work) : work());

/**
 * Frees the space of videos whose saving was cut off, unless one is being saved
 * right now. Only pieces without a video record go: a saved video is never
 * deleted unless the user asks for it.
 */
export async function removeLeftovers() {
  await navigator.locks?.request('sonaten-saving', { ifAvailable: true }, async (lock) => {
    if (!lock) return;
    const saved = new Set((await all('videos')).map((video) => video.id));
    const keys = await transact('files', 'readonly', (tx) => tx.objectStore('files').getAllKeys());
    for (const id of new Set(keys.map(([videoId]) => videoId))) if (!saved.has(id)) await removeVideo(id);
  });
}

/** Swaps or merges the small records of a backup in one step. Videos are added one by one after this. */
export const restoreRecords = ({ parts, logs, target }, replaceParts) =>
  transact(['settings', 'parts', 'logs'], 'readwrite', (tx) => {
    if (replaceParts) {
      tx.objectStore('parts').clear();
      tx.objectStore('settings').put({ key: 'target', value: target });
    }
    parts.forEach((part) => tx.objectStore('parts').put(part));
    logs.forEach((log) => tx.objectStore('logs').put(log));
  });

export const newId = () =>
  crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
