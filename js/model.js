// Pure logic: no DOM, no storage. Everything here is covered by tests/unit.

export const BARS = 200;
export const MIN_BPM = 20;
export const MAX_BPM = 300;

const pad = (n) => String(n).padStart(2, '0');

/** Local calendar date as YYYY-MM-DD (never via toISOString, which is UTC). */
export function dayOf(time = Date.now()) {
  const d = new Date(time);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseDay(day) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function isDay(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && dayOf(parseDay(value)) === value;
}

/** Whole days from one calendar day to another, unaffected by clock changes. */
export function daysBetween(from, to) {
  const utc = (day) => { const [y, m, d] = day.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((utc(to) - utc(from)) / 86400000);
}

export function validBpm(value) {
  const n = typeof value === 'string' && value.trim() === '' ? NaN : Number(value);
  return Number.isInteger(n) && n >= MIN_BPM && n <= MAX_BPM ? n : null;
}

/** Map of part id -> fastest tempo logged, optionally only up to a given day. */
export function bestTempos(logs, upToDay = '9999-12-31') {
  const best = new Map();
  for (const { partId, bpm, date } of logs) {
    if (date <= upToDay && bpm > (best.get(partId) ?? 0)) best.set(partId, bpm);
  }
  return best;
}

export const progress = (bpm, target) => (bpm ? Math.min(1, bpm / target) : 0);

/** The tempo a part should reach: its own target if it has one, else the common one. */
export const targetOf = (part, common) => part.target ?? common;

/**
 * How far along each of the 200 bars is, and which part that comes from.
 * Where parts overlap, the part played closest to tempo counts.
 */
export function barProgress(parts, best, target) {
  const bars = Array.from({ length: BARS }, () => ({ value: 0, part: null }));
  for (const part of parts) {
    const value = progress(best.get(part.id), targetOf(part, target));
    for (let b = part.start; b <= part.end; b++) {
      const bar = bars[b - 1];
      if (!bar.part || value > bar.value) { bar.value = value; bar.part = part.id; }
    }
  }
  return bars;
}

/** Progress for the whole piece, 0-1: the average over all 200 bars. */
export function overall(parts, best, target) {
  return barProgress(parts, best, target).reduce((sum, bar) => sum + bar.value, 0) / BARS;
}

/** Rounds down, so 100% only ever means every bar is at the target. */
export const percent = (value) => Math.floor(value * 100 + 1e-9);

/**
 * Turns per-bar progress into a drawing: runs of bars that belong to the same
 * part, each filled from the left. The filled share of the drawing equals overall().
 */
export function fillRuns(bars) {
  const out = [];
  for (let i = 0; i < bars.length;) {
    let end = i;
    while (end < bars.length && bars[end].part === bars[i].part) end++;
    const filled = bars[i].value * (end - i);
    for (let b = i; b < end; b++) {
      out.push({ fill: Math.max(0, Math.min(1, filled - (b - i))), first: b === i });
    }
    i = end;
  }
  return out;
}

/** Stretches of bars that no part covers, as [start, end] pairs. */
export function gaps(parts) {
  const out = [];
  let next = 1;
  for (const { start, end } of [...parts].sort((a, b) => a.start - b.start)) {
    if (start > next) out.push([next, start - 1]);
    next = Math.max(next, end + 1);
  }
  if (next <= BARS) out.push([next, BARS]);
  return out;
}

export const byPosition = (a, b) => a.start - b.start || a.end - b.end || (a.id < b.id ? -1 : 1);

/** Returns what is wrong with a part, or null if it is fine. */
export function partProblem({ name, start, end, target = null }) {
  if (typeof name !== 'string' || !name.trim()) return 'Give the part a name.';
  if (name.length > 60) return 'Keep the name under 60 characters.';
  const inPiece = (n) => Number.isInteger(n) && n >= 1 && n <= BARS;
  if (!inPiece(start) || !inPiece(end)) return `Bars go from 1 to ${BARS}.`;
  if (start > end) return 'The last bar comes before the first bar.';
  if (target !== null && !validBpm(target)) return `The target must be a whole number from ${MIN_BPM} to ${MAX_BPM}.`;
  return null;
}

/** One point per day, the fastest tempo of that day, oldest first. */
export function dailyBest(logs) {
  const days = new Map();
  for (const { date, bpm } of logs) days.set(date, Math.max(bpm, days.get(date) ?? 0));
  return [...days].map(([date, bpm]) => ({ date, bpm })).sort((a, b) => (a.date < b.date ? -1 : 1));
}

export const newestFirst = (a, b) =>
  (a.date === b.date ? (b.createdAt ?? 0) - (a.createdAt ?? 0) : a.date < b.date ? 1 : -1);

/** The most recent tempo of a part on or before a day, or null. */
export const tempoOn = (logs, partId, day) =>
  logs.filter((log) => log.partId === partId && log.date <= day).sort(newestFirst)[0]?.bpm ?? null;

export function formatDay(day, today = dayOf()) {
  const sameYear = day.slice(0, 4) === today.slice(0, 4);
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: sameYear ? undefined : 'numeric' })
    .format(parseDay(day));
}

export function formatAgo(day, today = dayOf()) {
  const n = daysBetween(day, today);
  if (n === 0) return 'Today';
  if (n === 1) return 'Yesterday';
  return n > 1 && n < 14 ? `${n} days ago` : formatDay(day, today);
}

export function formatBytes(bytes) {
  if (bytes < 1e6) return `${Math.max(bytes ? 1 : 0, Math.round(bytes / 1e3))} KB`;
  if (bytes < 1e9) return `${Math.round(bytes / 1e6)} MB`;
  return `${(bytes / 1e9).toFixed(1)} GB`;
}

export function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return '';
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

/** File extension for a stored video, from its original name or its type. */
export function videoExtension({ name = '', type = '' }) {
  const fromName = /\.([a-z0-9]{2,4})$/i.exec(name)?.[1];
  if (fromName) return fromName.toLowerCase();
  return { 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/3gpp': '3gp', 'video/x-matroska': 'mkv' }[type.split(';')[0]] ?? 'mp4';
}

/** A readable file name such as "First theme 2026-12-03 128bpm.mov". */
export function videoFileName(video, partName) {
  const safe = partName.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Part';
  return `${safe} ${video.date}${video.bpm ? ` ${video.bpm}bpm` : ''}.${videoExtension(video)}`;
}
