// Backups are ordinary zip files: one JSON file with parts, tempos and video
// details, plus the videos themselves in a folder per part.

import * as db from './db.js';
import { readZip, writeZip } from './zip.js';
import {
  dayOf, isDay, partProblem, validBpm, videoFileName,
} from './model.js';

const DATA = 'sonaten.json';
const FORMAT = 'sonaten-backup';

/**
 * Makes the backup as one or more zip files. With a size limit, the videos are
 * spread over several files; each of them can be restored on its own, in any order.
 */
export async function createBackup({ withVideos, limit = Infinity, onProgress }) {
  const { settings, parts, logs, videos } = await db.load();
  const groups = [{ size: 0, files: [], videos: [] }];
  const names = new Set();
  let skipped = 0;
  for (const video of withVideos ? videos : []) {
    const blob = await db.videoFile(video);
    if (!blob) { skipped++; continue; }
    const part = parts.find((p) => p.id === video.partId);
    const file = videoFileName(video, part?.name ?? 'Part');
    const folder = part ? `Bars ${part.start}-${part.end}` : 'Other';
    let path = `videos/${folder}/${file}`;
    for (let n = 2; names.has(path); n++) path = `videos/${folder}/${file.replace(/(\.[^.]+)$/, ` (${n})$1`)}`;
    names.add(path);
    if (groups.at(-1).size && groups.at(-1).size + blob.size > limit) groups.push({ size: 0, files: [], videos: [] });
    const group = groups.at(-1);
    group.size += blob.size;
    group.files.push({ name: path, blob, time: video.createdAt });
    group.videos.push({ ...video, path });
  }

  const total = groups.reduce((n, g) => n + g.size, 0) || 1;
  const savedAt = Date.now();
  const files = [];
  let done = 0;
  for (const [i, group] of groups.entries()) {
    const data = { format: FORMAT, version: 1, savedAt, target: settings.target, parts, logs, videos: group.videos };
    const json = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    const blob = await writeZip([{ name: DATA, blob: json }, ...group.files], (p) => onProgress?.((done + p * group.size) / total));
    done += group.size;
    files.push({ blob, name: `sonaten-backup-${dayOf()}${withVideos ? '' : '-without-videos'}${groups.length > 1 ? `-${i + 1}-of-${groups.length}` : ''}.zip` });
  }
  return { files, skipped };
}

const isId = (value) => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
const time = (value) => (Number.isFinite(value) ? value : 0);

/** Checks a backup and returns only well-formed records, ready to restore. */
export async function readBackup(file) {
  const entries = await readZip(file);
  // After unpacking and compressing again, everything may sit inside a folder.
  const dataPath = [...entries.keys()].filter((name) => name === DATA || name.endsWith(`/${DATA}`))
    .sort((a, b) => a.length - b.length)[0];
  const folder = dataPath?.slice(0, -DATA.length);
  const videoEntry = (path) => typeof path === 'string' && entries.get((folder + path).normalize('NFC'));
  if (!dataPath) throw new Error('This zip file is not a Sonaten backup.');
  let data;
  try { data = JSON.parse(await (await entries.get(dataPath).open()).text()); } catch { throw new Error('The backup is damaged.'); }
  if (data?.format !== FORMAT || !Array.isArray(data.parts)) throw new Error('This zip file is not a Sonaten backup.');
  if (data.version !== 1) throw new Error('This backup was made by a newer version of the app. Reload the app and try again.');

  const list = (value) => (Array.isArray(value) ? value.filter((x) => x && typeof x === 'object') : []);
  const parts = list(data.parts)
    .filter((p) => isId(p.id) && !partProblem({ ...p, target: null }))
    .map(({ id, name, start, end, target, updatedAt }) =>
      ({ id, name: name.trim(), start, end, target: validBpm(target), updatedAt: time(updatedAt) }));
  const known = new Set(parts.map((p) => p.id));
  const usable = (x) => isId(x.id) && known.has(x.partId) && isDay(x.date);
  const logs = list(data.logs)
    .filter((l) => usable(l) && validBpm(l.bpm))
    .map(({ id, partId, bpm, date, createdAt }) => ({ id, partId, bpm: validBpm(bpm), date, createdAt: time(createdAt) }));
  const videos = list(data.videos)
    .filter((v) => usable(v) && videoEntry(v.path))
    .map((v) => ({
      file: videoEntry(v.path),
      record: {
        id: v.id,
        partId: v.partId,
        bpm: validBpm(v.bpm),
        date: v.date,
        createdAt: time(v.createdAt),
        updatedAt: time(v.updatedAt),
        name: typeof v.name === 'string' ? v.name : '',
        type: typeof v.type === 'string' ? v.type : '',
        size: videoEntry(v.path).size,
        duration: Number.isFinite(v.duration) ? v.duration : null,
        thumb: /^data:image\/(jpeg|png);base64,/.test(v.thumb) ? v.thumb : null,
      },
    }));
  return { savedAt: time(data.savedAt), target: validBpm(data.target), parts, logs, videos };
}

/**
 * Adds a backup to this device. Nothing already here is deleted: records with
 * the same id keep whichever version is newer. On a device with no practice
 * data yet, the backup's own parts and target replace the starting ones.
 */
export async function restoreBackup(backup, onProgress) {
  const here = await db.load();
  const fresh = !here.logs.length && !here.videos.length && here.parts.every((p) => !p.updatedAt);
  const newer = (records) => {
    const mine = new Map(records.map((r) => [r.id, r]));
    return (r) => !mine.has(r.id) || time(r.updatedAt) > time(mine.get(r.id).updatedAt);
  };
  const parts = fresh ? backup.parts : backup.parts.filter(newer(here.parts));
  const logs = backup.logs.filter(newer(here.logs));
  await db.restoreRecords({ parts, logs, target: backup.target ?? here.settings.target }, fresh && parts.length > 0);

  // A video that is already here keeps its file and takes over newer details.
  const have = new Map(here.videos.map((v) => [v.id, v]));
  const changed = backup.videos.map((v) => v.record).filter((r) => have.has(r.id) && newer(here.videos)(r));
  await db.put('videos', ...changed.map(({ id, partId, bpm, date, updatedAt }) => ({ ...have.get(id), partId, bpm, date, updatedAt })));
  const videos = backup.videos.filter((v) => !have.has(v.record.id));
  let done = 0;
  for (const { record, file } of videos) {
    try {
      await db.addVideo(record, await file.open(), (part) => onProgress?.((done + part) / videos.length));
    } catch (error) {
      throw new Error(`Restored your tempos and ${done} of ${videos.length} videos, then stopped: ${
        error?.name === 'QuotaExceededError' ? 'this device is out of storage.' : 'a video could not be saved.'}`);
    }
    done++;
  }
  return { logs: logs.length, videos: done };
}
