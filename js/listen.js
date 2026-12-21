// Plays the recording, the whole movement or one part, from a bar at the bottom
// of the screen that stays while you move around the app.

import { $, html, icons } from './dom.js';
import { formatDuration } from './model.js';
import { FILE, FILE_SIZE, PIANIST, barAt, rangeOf } from './recording.js';

const box = $('#listen');
box.innerHTML = html`<div class="wrap">
  <input type="range" id="listen-position" step="0.1" aria-label="Position in the recording">
  <button class="icon-button listen-button" type="button" id="listen-toggle">
    <span>${icons.play}<span class="visually-hidden">Play</span></span><span>${icons.pause}<span class="visually-hidden">Pause</span></span></button>
  <p><strong id="listen-title"></strong><span id="listen-bar"></span></p>
  <span id="listen-time" aria-hidden="true"></span>
  <button class="icon-button" type="button" id="listen-close" aria-label="Close the player">${icons.close}</button>
  <audio preload="metadata"></audio>
</div>`;
const audio = $('audio', box);
const position = $('#listen-position');
const toggle = $('#listen-toggle');

let now = null; // what is chosen: { id, title, start, end, from, to }
let goal = null; // a jump that the browser has not finished yet
let goOn = false; // whether to play on when the slider is let go
let nudge; // a timer that checks that the sound goes on after a jump
let onProblem = () => {};
let nameOfBar = () => '';

export function setUpListening(options) {
  ({ onProblem, nameOfBar } = options);
}

/* ---------- The file ---------- */

// The browser plays straight from the site until the file is saved here. After
// that sw.js answers for it, if the address ends in SAVED. (A blob: address would
// not need sw.js, but Safari's engine can play those from the wrong place.)
// The file is kept apart from the app's own files, so an update does not
// download it again.
const CACHE = 'sonaten-recording';
const SAVED = '?saved';
const siteUrl = new URL(FILE, document.baseURI).href;
let saved = false;

export const isRecordingSaved = () => saved;

/** Saves the recording on this device, so that it also plays offline. */
export async function saveRecording({ download = true } = {}) {
  if (saved || !globalThis.caches) return;
  const cache = await caches.open(CACHE);
  if (!await cache.match(siteUrl)) {
    if (!download) return;
    // Without no-store, Chrome lets the player wait until this download is done.
    const response = await fetch(siteUrl, { cache: 'no-store' });
    const blob = await response.blob();
    // Wi-Fi login pages also answer with "OK".
    if (!response.ok || blob.size !== FILE_SIZE) return;
    await cache.put(siteUrl, new Response(blob, { headers: { 'content-type': 'audio/mpeg' } }));
    for (const old of await cache.keys()) if (old.url !== siteUrl) await cache.delete(old);
  }
  saved = true;
}

/* ---------- Playing ---------- */

const time = () => goal ?? audio.currentTime;

function jump(to) {
  goal = to;
  audio.currentTime = to;
  show();
}

/**
 * Checks where a jump has landed. Until a browser knows how long the file is, it
 * may forget a jump or end it at the start of the file, so it is made again.
 */
function finishJump() {
  if (goal === null || audio.seeking || !audio.readyState) return;
  if (Math.abs(audio.currentTime - goal) > 0.5) {
    if (audio.duration > goal) audio.currentTime = goal;
    return;
  }
  goal = null;
  stopAtEnd();
  show();
  watch();
}
for (const event of ['loadedmetadata', 'durationchange', 'canplay', 'seeked', 'timeupdate']) audio.addEventListener(event, finishJump);

/** Safari's engine sometimes stands still after a jump. Pausing gets it going again. */
function watch() {
  const start = audio.currentTime;
  clearTimeout(nudge);
  nudge = setTimeout(() => {
    if (audio.paused || Math.abs(audio.currentTime - start) > 0.3) return;
    audio.pause();
    audio.play().catch(() => {});
  }, 1500);
}

function play() {
  const url = saved ? siteUrl + SAVED : siteUrl;
  if (audio.src !== url) {
    const at = time();
    audio.src = url;
    jump(at);
  }
  // Always called straight from a tap, because phones refuse to start sound at any other time.
  audio.play().catch((error) => {
    if (error.name === 'AbortError') return; // paused or closed before it had started
    fail();
  });
  watch();
}

function fail() {
  if (!now) return;
  const offline = !saved && !navigator.onLine;
  close();
  onProblem(offline
    ? 'The recording isn’t saved on this device yet. Connect to the internet and try again.'
    : 'The recording could not be played. Try again.');
}
audio.addEventListener('error', () => { if (audio.hasAttribute('src')) fail(); });

let timer;
/** The file goes on after a part, so the player has to stop by itself. */
function stopAtEnd() {
  clearTimeout(timer);
  if (!now || audio.paused || goal !== null) return;
  const left = now.to - audio.currentTime;
  if (left > 0.01) { timer = setTimeout(stopAtEnd, left * 1000); return; }
  audio.pause();
  jump(now.from);
}
audio.addEventListener('playing', stopAtEnd);
audio.addEventListener('timeupdate', stopAtEnd);
audio.addEventListener('ended', () => { if (now) jump(now.from); });

/** Plays a stretch of bars from its start. If it is already chosen, pauses or continues. */
export function listen(piece) {
  if (now?.id === piece.id) { if (audio.paused) play(); else audio.pause(); return; }
  now = { ...piece, ...rangeOf(piece.start, piece.end) };
  position.min = now.from;
  position.max = now.to;
  jump(now.from);
  play();
  tellPhone(true);
}

/** Pauses, and lets the phone's own buttons control the video that plays instead. */
export function pauseListening() {
  audio.pause();
  tellPhone(false);
}

function close() {
  now = null;
  goal = null;
  goOn = false;
  clearTimeout(timer);
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  show();
  tellPhone(false);
}

/** Closes the player if the part it plays has been deleted or got other bars. */
export function checkListening(parts) {
  if (!now?.part) return;
  const part = parts.find((p) => p.id === now.id);
  if (part?.start !== now.start || part.end !== now.end) close();
  else now.title = part.name;
}

/* ---------- What it looks like ---------- */

let frame;
export function show() {
  cancelAnimationFrame(frame);
  const playing = now !== null && !audio.paused;
  box.hidden = !now;
  document.body.classList.toggle('listening', now !== null);
  for (const button of document.querySelectorAll('.listen-button')) {
    button.classList.toggle('playing', playing && (now.id === button.dataset.id || button === toggle));
  }
  const { bar, share } = barAt(time());
  for (const mark of document.querySelectorAll('.playhead')) {
    const { from, to } = mark.dataset;
    mark.hidden = !now || bar < from || bar > to;
    mark.style.left = `${((bar - from + share) / (to - from + 1)) * 100}%`;
  }
  if (!now) return;
  setText($('#listen-title'), now.title);
  setText($('#listen-bar'), now.part ? `Bar ${bar}` : `Bar ${bar}, ${nameOfBar(bar)}`);
  setText($('#listen-time'), `${formatDuration(Math.max(0, Math.floor(time() - now.from)))} / ${formatDuration(now.to - now.from)}`);
  position.value = time();
  position.style.setProperty('--done', `${((time() - now.from) / (now.to - now.from)) * 100}%`);
  position.setAttribute('aria-valuetext', `Bar ${bar}`);
  if (playing) frame = requestAnimationFrame(show);
}
const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };

for (const event of ['play', 'pause']) audio.addEventListener(event, show);
toggle.onclick = () => { if (audio.paused) play(); else audio.pause(); };
$('#listen-close').onclick = close;

// Silent while the slider is held, or it would jump back to the start under the
// finger when it reaches the end.
position.onpointerdown = () => { goOn ||= !audio.paused; audio.pause(); };
for (const event of ['pointerup', 'pointercancel']) position.addEventListener(event, () => { if (goOn) play(); goOn = false; });
position.oninput = () => jump(Math.min(Number(position.value), now.to - 0.5));

/* ---------- The lock screen and headphone buttons ---------- */

const buttons = {
  play,
  pause: () => audio.pause(),
  stop: close,
  seekto: ({ seekTime }) => { if (now) jump(now.from + seekTime); },
};
let onPhone = false; // whether those buttons control the recording, and not a video

function tellPhone(on) {
  const { mediaSession } = navigator;
  if (!mediaSession) return;
  onPhone = on;
  for (const [action, handler] of Object.entries(buttons)) {
    try { mediaSession.setActionHandler(action, on ? handler : null); } catch { /* not known to this browser */ }
  }
  mediaSession.metadata = on ? new MediaMetadata({
    title: now.title,
    artist: PIANIST,
    album: 'Moonlight Sonata, 3rd movement',
    artwork: [{ src: new URL('icons/icon-512.png', document.baseURI).href, sizes: '512x512', type: 'image/png' }],
  }) : null;
  if (!on) mediaSession.setPositionState?.();
}
audio.addEventListener('play', () => { if (now && !onPhone) tellPhone(true); });
for (const event of ['playing', 'pause', 'seeked']) {
  audio.addEventListener(event, () => {
    if (!onPhone) return;
    const at = Math.max(0, Math.min(now.to, time()) - now.from);
    navigator.mediaSession.setPositionState?.({ duration: now.to - now.from, position: at });
  });
}
