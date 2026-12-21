import * as db from './db.js';
import { createBackup, readBackup, restoreBackup } from './backup.js';
import { contour, drawTempoChart } from './charts.js';
import { $, html, icons } from './dom.js';
import {
  BARS, MAX_BPM, MIN_BPM, barProgress, bestTempos, dailyBest, dayOf, formatAgo, formatBytes, formatDay,
  formatDuration, gaps, isDay, newestFirst, overall, parseDay, partProblem, percent, progress, targetOf,
  tempoOn, validBpm, videoFileName,
} from './model.js';
import { checkListening, isRecordingSaved, listen, pauseListening, saveRecording, setUpListening, show as showListening } from './listen.js';
import { closeDialog, confirmDialog, openDialog, toast, whenDialogIsFree } from './overlay.js';
import { FILE_SIZE, PIANIST, rangeOf, tempoOf } from './recording.js';
import { SECTIONS, sectionOf, tipFor } from './score.js';
import { inspectVideo } from './video.js';

const app = $('#app');
const dialog = $('#dialog');

const isApple = /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isSafari = /safari/i.test(navigator.userAgent) && !/chrom|android|crios|fxios|edg/i.test(navigator.userAgent);
const isInstalled = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
// On iOS the ordinary picker already offers the camera. Android's does not.
const needsRecordButton = !isApple && matchMedia('(pointer: coarse)').matches;

let state;
let installPrompt = null;
let homeScroll = 0;
let allLogsShown = false;
const saving = new Set(); // ids of the parts that a video is being saved to
let job = null; // the backup or restore that is running

const isBusy = () => saving.size > 0 || job !== null;

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const barsText = ({ start, end }) => (start === end ? `Bar ${start}` : `Bars ${start}–${end}`);
const target = () => state.settings.target;
const lengthOf = (start, end) => { const { from, to } = rangeOf(start, end); return formatDuration(to - from); };
const wholePiece = (upTo) => overall(state.parts, bestTempos(state.logs, upTo), target());

/** Holds both of its faces, so it keeps its size when js/listen.js switches between them. */
const listenButton = (look, id, [play, pause]) => html`<button class="${look} listen-button" type="button" data-do="listen" data-id="${id}">
  <span>${icons.play}${play}</span><span>${icons.pause}${pause}</span></button>`;

/* ---------- Home ---------- */

function homeView() {
  const best = bestTempos(state.logs);
  const total = percent(wholePiece());
  const missing = gaps(state.parts);
  return html`
    <header class="lid">
      <div class="wrap">
        <div class="bar-top">
          <h1 tabindex="-1">Moonlight Sonata <span>3rd movement, Presto agitato</span></h1>
          <a class="button quiet" href="#/settings">Settings</a>
        </div>
        <div class="standing">
          <p class="total"><b>${total}</b>%</p>
          <p class="goal">of the whole piece at ${icons.note}&nbsp;=&nbsp;${target()}${trend(total)}</p>
        </div>
        ${contour(barProgress(state.parts, best, target()))}
        <div class="meter" role="progressbar" aria-label="Whole piece" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${total}">
          <i style="width:${total}%"></i>
        </div>
        <div class="sections" aria-hidden="true">
          ${SECTIONS.map((s) => html`<span style="flex:${s.end - s.start + 1}"><em>${s.name}</em><em>${s.short}</em></span>`)}
        </div>
        <div class="listen-row">
          ${listenButton('button', 'whole', ['Play all', 'Pause'])}
          <span>${lengthOf(1, BARS)}, played by ${PIANIST}</span>
        </div>
      </div>
    </header>
    <main class="wrap">
      ${installNotice()}
      ${!state.parts.length && html`<p class="hint">There are no parts. Add one to start tracking.</p>`}
      ${!state.logs.length && state.parts.length > 0 && html`<p class="hint">Tap a part and log the tempo you can play it at. The piece fills in as your parts get closer to ${target()} bpm.</p>`}
      <div class="movement">
        ${SECTIONS.map((section) => {
          const parts = state.parts.filter((p) => sectionOf(p) === section);
          return parts.length > 0 && html`<section>
            <h2>${section.name}</h2>
            <ul class="parts">${parts.map((part) => partRow(part, best.get(part.id)))}</ul>
          </section>`;
        })}
      </div>
      ${missing.length > 0 && html`<p class="hint">${missing.length === 1 && missing[0][0] === missing[0][1] ? 'Bar' : 'Bars'}
        ${missing.map(([a, b]) => (a === b ? a : `${a}–${b}`)).join(', ')} ${missing.length === 1 && missing[0][0] === missing[0][1] ? 'is' : 'are'}
        not in any part, so they count as 0%.</p>`}
      <button class="button" type="button" data-do="new-part">${icons.plus} Add a part</button>
    </main>`;
}

function trend(total) {
  const today = parseDay(dayOf());
  const monthAgo = dayOf(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30));
  if (!state.logs.some((log) => log.date <= monthAgo)) return null;
  const change = total - percent(wholePiece(monthAgo));
  return change > 0 && html`<br>Up ${plural(change, 'point')} in 30 days`;
}

function partRow(part, bpm) {
  const videos = state.videos.filter((v) => v.partId === part.id).length;
  const last = state.logs.filter((l) => l.partId === part.id).sort(newestFirst)[0];
  const done = progress(bpm, targetOf(part, target()));
  const title = `${part.name}, ${barsText(part).toLowerCase()}`;
  return html`<li>${listenButton('icon-button', part.id, [`Play ${title}`, `Pause ${title}`].map((text) => html`<span class="visually-hidden">${text}</span>`))}<a href="#/part/${encodeURIComponent(part.id)}">
    <span class="name">${part.name}</span>
    <span class="meta">${[barsText(part), last && formatAgo(last.date), videos > 0 && plural(videos, 'video'), done >= 1 && 'At tempo'].filter(Boolean).join(' · ')}</span>
    ${bpm ? html`<span class="tempo">${bpm}<small> bpm</small></span>` : html`<span class="tempo none">No tempo yet</span>`}
    <span class="track"><i style="width:${done * 100}%"></i></span>
  </a></li>`;
}

function installNotice() {
  if (isInstalled || state.settings.installHidden) return null;
  if (isApple || isSafari) {
    return html`<aside class="notice"><p><strong>Install Sonaten before you start.</strong> ${isApple
      ? 'In Safari, tap Share, then Add to Home Screen, with Open as Web App switched on.'
      : 'In the menu bar, choose File, then Add to Dock.'}
      Safari deletes what you save on this page after a week without a visit. The installed app keeps its own tempos and videos.</p>
      <button class="button quiet" type="button" data-do="hide-install">Not now</button></aside>`;
  }
  if (!installPrompt) return null;
  return html`<aside class="notice"><p><strong>Install Sonaten</strong> to open it from your home screen and use it offline.</p>
    <button class="button" type="button" data-do="install">Install</button>
    <button class="button quiet" type="button" data-do="hide-install">Not now</button></aside>`;
}

/* ---------- One part ---------- */

function partView(part) {
  const logs = state.logs.filter((l) => l.partId === part.id).sort(newestFirst);
  const videos = state.videos.filter((v) => v.partId === part.id).sort(newestFirst);
  const best = bestTempos(state.logs);
  const bpm = best.get(part.id);
  const goal = targetOf(part, target());
  const suggested = logs[0]?.bpm ?? Math.round(goal / 2);
  const shown = allLogsShown ? Infinity : 6;
  return html`
    <header class="lid part">
      <div class="wrap">
        <div class="bar-top">
          <a class="button quiet" href="#/">${icons.back} All parts</a>
          <button class="button quiet" type="button" data-do="edit-part">Edit part</button>
        </div>
        <h1 tabindex="-1">${part.name} <span>${sectionOf(part).name}, ${barsText(part).toLowerCase()}</span></h1>
        ${contour(barProgress([part], best, target()), part.start, part.end)}
        <p class="goal">${bpm
          ? html`Best tempo <b>${bpm}</b> bpm, ${percent(progress(bpm, goal))}% of ${goal}`
          : html`No tempo yet. The target is ${goal} bpm.`}</p>
        <div class="listen-row">
          ${listenButton('button', part.id, ['Play part', 'Pause'])}
          <span>${lengthOf(part.start, part.end)}, at about ${tempoOf(part.start, part.end)} bpm</span>
        </div>
      </div>
    </header>
    <main class="wrap columns">
      <section>
        <h2>Tempo</h2>
        ${tipFor(part) && html`<p class="hint">${tipFor(part)}</p>`}
        <form class="log" data-submit="log" novalidate>
          <div class="stepper">
            <button type="button" data-step="-5" aria-label="5 slower">−5</button>
            <button type="button" data-step="-1" aria-label="1 slower">−1</button>
            <label>${icons.note}<span aria-hidden="true">=</span><span class="visually-hidden">Tempo in quarter notes per minute</span>
              <input id="bpm" name="bpm" type="number" inputmode="numeric" min="${MIN_BPM}" max="${MAX_BPM}" step="1" value="${suggested}" required></label>
            <button type="button" data-step="1" aria-label="1 faster">+1</button>
            <button type="button" data-step="5" aria-label="5 faster">+5</button>
          </div>
          <div class="log-row">
            <label class="date">Played on <input id="log-date" name="date" type="date" value="${dayOf()}" max="${dayOf()}" required></label>
            <button class="button primary" id="log" type="submit">Log tempo</button>
          </div>
        </form>
        <div class="chart" id="chart"></div>
        ${logs.length > 0 && html`<ul class="history">
          ${logs.map((log, i) => html`<li ${i >= shown && 'hidden'}>
            <span>${formatDay(log.date)}</span><b>${log.bpm} bpm</b>
            <button type="button" data-do="delete-log" data-id="${log.id}" aria-label="Delete ${log.bpm} bpm on ${formatDay(log.date)}">${icons.close}</button></li>`)}
        </ul>
        ${logs.length > shown && html`<button class="button" type="button" data-do="all-logs">Show all ${logs.length}</button>`}`}
      </section>
      <section>
        <h2>Videos</h2>
        <div class="add-video">
          ${needsRecordButton && html`<button class="button primary" type="button" id="record-video" data-do="pick" data-input="record">${icons.film} Record</button>`}
          <button class="button ${!needsRecordButton && 'primary'}" type="button" id="add-video" data-do="pick" data-input="choose">${icons.plus} ${needsRecordButton ? 'Choose video' : 'Add video'}</button>
        </div>
        <p class="saving" id="saving" role="status" hidden></p>
        ${isApple && html`<p class="hint">For the best quality, film with the Camera app and add the video here. The original stays in Photos.</p>`}
        ${videos.length
          ? html`<ul class="videos">${videos.map((video) => html`<li><button type="button" data-do="play" data-id="${video.id}">
              <span class="frame">${video.thumb ? html`<img src="${video.thumb}" alt="" loading="lazy">` : icons.film}
                <span class="length">${icons.play} ${formatDuration(video.duration)}</span></span>
              <span class="caption"><span>${formatDay(video.date)}</span> <b>${video.bpm ? `${video.bpm} bpm` : 'No tempo'}</b></span></button></li>`)}</ul>`
          : html`<p class="hint">No videos of this part yet. They stay on this device and are never uploaded.</p>`}
      </section>
    </main>`;
}

const currentPart = () => state.parts.find((p) => location.hash === `#/part/${encodeURIComponent(p.id)}`);

// A second tap within half a second is a slip of the finger, not a new wish. It
// would hit whatever the redraw has just put under it.
let lastTap = -Infinity;
function isDoubleTap() {
  const now = performance.now();
  if (now - lastTap < 500) return true;
  lastTap = now;
  return false;
}

async function logTempo(form) {
  const part = currentPart();
  const bpm = validBpm(form.bpm.value);
  // The page may have been open since yesterday: an untouched date means today.
  const date = form.date.value === form.date.defaultValue ? dayOf() : form.date.value;
  if (!bpm) return fieldError(form.bpm, `Enter a whole number from ${MIN_BPM} to ${MAX_BPM}.`);
  if (!isDay(date) || date > dayOf()) return fieldError(form.date, 'Choose today or an earlier date.');
  if (isDoubleTap()) return;
  const log = { id: db.newId(), partId: part.id, bpm, date, createdAt: Date.now() };
  await db.put('logs', log);
  navigator.storage?.persist?.().catch(() => {});
  await refresh({ keepInput: false });
  toast(`${bpm} bpm logged. Whole piece: ${percent(wholePiece())}%.`, { action: 'Undo', onAction: () => attempt(async () => { await db.remove('logs', log.id); await refresh(); }) });
}

function fieldError(input, message) {
  input.setCustomValidity(message);
  input.reportValidity();
  input.addEventListener('input', () => input.setCustomValidity(''), { once: true });
}

async function deleteLog(id) {
  if (isDoubleTap()) return;
  const byKeyboard = document.activeElement?.matches(':focus-visible');
  const log = state.logs.find((l) => l.id === id);
  await db.remove('logs', id);
  await refresh();
  toast(`${log.bpm} bpm deleted.`, {
    action: 'Undo', focus: byKeyboard, onAction: () => attempt(async () => { await db.put('logs', log); await refresh(); }),
  });
}

/* ---------- Videos ---------- */

const outOfSpace = (error) => error?.name === 'QuotaExceededError';
// What Safari says when a private window is asked to store a video.
const cannotStore = (error) => error?.name === 'UnknownError' || error?.name === 'DataCloneError';
const why = (error) => (outOfSpace(error) ? 'This device is out of storage for the app.'
  : cannotStore(error) ? 'The browser could not store it. A private window can’t keep videos, so use a normal one.'
    : error?.message || 'Something went wrong. Try again.');

async function addVideos(input) {
  const part = state.parts.find((p) => p.id === input.dataset.part);
  const files = [...input.files];
  input.value = '';
  if (!files.length || !part) return;
  const wrong = files.find((f) => f.type && !f.type.startsWith('video/'));
  if (wrong) return toast(`${wrong.name} is not a video.`);
  if (saving.size) toast('This video is saved after the one before it.');
  await inTurn(() => saveVideos(part, files));
}

let queue = Promise.resolve();
/** Saves one batch at a time, so a phone never copies two large videos at once. */
const inTurn = (work) => { queue = queue.then(work, work); return queue; };

async function saveVideos(part, files) {
  navigator.storage?.persist?.().catch(() => {});
  const saved = [];
  const failed = [];
  let problem = null;
  saving.add(part.id);
  for (const [i, file] of files.entries()) {
    if (outOfSpace(problem)) { failed.push(file); continue; }
    const label = files.length > 1 ? `Saving video ${i + 1} of ${files.length}…` : 'Saving video…';
    showSaving(label);
    try {
      const info = await inspectVideo(file);
      // iOS hands over a fresh copy, so its date says nothing about the recording.
      const taken = !isApple && file.lastModified > 0 && file.lastModified < Date.now() ? dayOf(file.lastModified) : dayOf();
      const now = Date.now();
      const video = {
        id: db.newId(), partId: part.id, bpm: tempoOn(state.logs, part.id, taken), date: taken, createdAt: now, updatedAt: now,
        name: file.name, type: file.type, size: file.size, ...info,
      };
      await db.addVideo(video, file, (share) => showSaving(`${label} ${percent(share)}%`));
      saved.push(video);
    } catch (error) {
      console.error(error);
      problem = error;
      failed.push(file);
    }
  }
  saving.delete(part.id);
  showSaving(null);
  await refresh();
  if (failed.length) whenDialogIsFree(() => offerRescue(part, saved.length, failed, problem));
  else if (saved.length > 1) toast(`${saved.length} videos saved.`);
  else toast(saved[0].bpm ? `Video saved at ${saved[0].bpm} bpm. Open it to change that.` : 'Video saved. Open it to add the tempo.');
  jobDone();
}

/** A fresh recording exists nowhere else, so a failed save must not be the end of it. */
function offerRescue(part, savedCount, failed, problem) {
  const names = failed.map((file) => `${part.name} ${dayOf()} ${file.name}`);
  openDialog(html`<p>${savedCount > 0 && `${plural(savedCount, 'video')} saved, ${failed.length} not. `}${why(problem)}</p>
    <p>If you have no other copy, save it to your device now. It is gone once you close this.</p>
    <div class="actions">${failed.map((file, i) => html`<button class="button" type="button" data-file="${i}">Save a copy of ${file.name} (${formatBytes(file.size)})</button>`)}</div>`,
  failed.length > 1 ? `${failed.length} videos were not saved` : 'The video was not saved');
  dialog.querySelectorAll('[data-file]').forEach((button) => {
    button.onclick = () => attempt(() => saveFile(failed[button.dataset.file], names[button.dataset.file]));
  });
}

function showSaving(text) {
  const box = $('#saving');
  if (!box) return;
  box.hidden = !text;
  box.textContent = text ?? '';
}

const askToDeleteVideo = (id) => confirmDialog({
  title: 'Delete this video?',
  text: 'The file is removed from this device. It can’t be brought back unless you have saved a copy or a backup.',
  action: 'Delete video',
  onConfirm: () => attempt(async () => { await db.removeVideo(id); await refresh(); toast('Video deleted.'); }),
});

async function playVideo(id) {
  const video = state.videos.find((v) => v.id === id);
  const part = state.parts.find((p) => p.id === video.partId);
  const title = `${part.name}, ${barsText(part).toLowerCase()}`;
  const blob = await db.videoFile(video).catch(() => null);
  const readable = blob && await blob.slice(0, 1).arrayBuffer().then((b) => b.byteLength === 1, () => false);
  if (!readable) {
    openDialog(html`<p>The file for this video can’t be read any more. If you have a backup, delete the video here and then restore the backup.</p>
      <div class="actions"><button class="button danger" type="button" id="delete-video">Delete video</button></div>`, title);
    $('#delete-video').onclick = () => askToDeleteVideo(id);
    return;
  }
  pauseListening();
  const url = URL.createObjectURL(blob);
  openDialog(html`<div class="player">
    <video src="${url}" controls playsinline autoplay></video>
    <p class="error" id="unplayable" hidden>This browser can’t play this video format. Save the file to open it in another app.</p>
    <form class="fields" novalidate>
      <label>Date <input id="video-date" name="date" type="date" value="${video.date}" max="${dayOf()}" required></label>
      <label>Tempo, bpm <input id="video-bpm" name="bpm" type="number" inputmode="numeric" min="${MIN_BPM}" max="${MAX_BPM}" value="${video.bpm}"></label>
      <p class="error wide" id="video-problem" role="alert" hidden></p>
    </form>
    <div class="actions">
      <button class="button" type="button" id="save-video">Save a copy (${formatBytes(blob.size)})</button>
      <button class="button danger" type="button" id="delete-video">Delete video</button>
    </div></div>`, title, () => {
    player.onerror = null;
    player.pause();
    player.removeAttribute('src');
    player.load();
    URL.revokeObjectURL(url);
    const problem = saveDetails();
    if (problem) toast(`The change was not saved. ${problem}`);
  });
  const player = $('video', dialog);
  player.onerror = () => { player.hidden = true; $('#unplayable').hidden = false; };

  const form = $('form', dialog);
  /** Stores date and tempo if they changed. Returns what is wrong with them, or null. */
  function saveDetails() {
    const empty = form.bpm.value === '' && !form.bpm.validity.badInput;
    const bpm = empty ? null : validBpm(form.bpm.value);
    const date = form.date.value;
    if (!empty && !bpm) return `Enter a tempo from ${MIN_BPM} to ${MAX_BPM}, or leave it empty.`;
    if (!isDay(date) || date > dayOf()) return 'Choose today or an earlier date.';
    if (bpm !== video.bpm || date !== video.date) {
      Object.assign(video, { bpm, date, updatedAt: Date.now() });
      attempt(async () => { await db.put('videos', video); await refresh(); });
    }
    return null;
  }
  form.onsubmit = (event) => { event.preventDefault(); document.activeElement.blur(); };
  // Only once a field is left: date fields report a change after every key.
  const problemBox = $('#video-problem');
  form.addEventListener('focusout', () => {
    const problem = saveDetails();
    problemBox.hidden = !problem;
    problemBox.textContent = problem ?? '';
  });
  $('#save-video').onclick = () => attempt(() => saveFile(blob, videoFileName(video, part.name)));
  $('#delete-video').onclick = () => askToDeleteVideo(id);
}

/**
 * Hands a file to the user: the share sheet on iPhone and iPad, a download
 * elsewhere (Chrome on Android refuses to share large files and most video
 * types). Returns false if they cancel.
 */
async function saveFile(blob, name) {
  if (isApple) {
    const file = new File([blob], name, { type: blob.type });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return true; } catch (error) {
        // Cancelled, or the share sheet from an earlier tap is still open.
        if (error.name === 'AbortError' || error.name === 'InvalidStateError') return false;
      }
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  return true;
}

/* ---------- Editing parts ---------- */

function editPart(part) {
  const [gap] = gaps(state.parts);
  const draft = part ?? { id: db.newId(), name: '', start: gap?.[0] ?? 1, end: gap?.[1] ?? BARS };
  openDialog(html`<form class="fields" novalidate>
      <label class="wide">Name <input id="part-name" name="name" type="text" maxlength="60" value="${draft.name}" autocomplete="off" required></label>
      <label>First bar <input id="part-start" name="start" type="number" inputmode="numeric" min="1" max="${BARS}" value="${draft.start}" required></label>
      <label>Last bar <input id="part-end" name="end" type="number" inputmode="numeric" min="1" max="${BARS}" value="${draft.end}" required></label>
      <label class="wide">Target tempo for this part, bpm <input id="part-target" name="target" type="number" inputmode="numeric" min="${MIN_BPM}" max="${MAX_BPM}" value="${draft.target}" placeholder="${target()}, like the rest"></label>
      <p class="hint wide">To split a part in two, shorten it here, then add a new part for the bars that are left over.
        Here the piece has ${BARS} bars. If your score ends at bar 201, subtract one from its bar numbers after bar 65.</p>
      <p class="error wide" role="alert" hidden></p>
      <div class="actions wide">
        <button class="button primary" type="submit">${part ? 'Save part' : 'Add part'}</button>
        ${part && html`<button class="button danger" type="button" id="delete-part">Delete part</button>`}
      </div>
    </form>`, part ? 'Edit part' : 'Add a part');
  const form = $('form', dialog);
  form.onsubmit = (event) => {
    event.preventDefault();
    const next = {
      id: draft.id,
      name: form.elements.name.value.trim(),
      start: Number(form.start.value || NaN),
      end: Number(form.end.value || NaN),
      target: form.elements.target.value === '' && !form.elements.target.validity.badInput ? null : Number(form.elements.target.value || NaN),
      updatedAt: Date.now(),
    };
    const problem = partProblem(next);
    $('.error', form).hidden = !problem;
    $('.error', form).textContent = problem ?? '';
    if (problem) return;
    attempt(async () => {
      await db.put('parts', next);
      closeDialog();
      await refresh();
      toast(part ? 'Part saved.' : `${next.name} added.`);
    });
  };
  const deleteButton = $('#delete-part');
  if (deleteButton) deleteButton.onclick = () => {
    if (isBusy()) return toast('Wait until the videos are saved.');
    const logs = state.logs.filter((l) => l.partId === part.id).length;
    const videos = state.videos.filter((v) => v.partId === part.id).length;
    const lost = [logs && plural(logs, 'logged tempo'), videos && plural(videos, 'video')].filter(Boolean).join(' and ');
    return confirmDialog({
      title: `Delete ${part.name}?`,
      text: lost ? `This also deletes its ${lost} from this device. It can’t be undone.` : 'It has no tempos or videos yet.',
      action: 'Delete part',
      onConfirm: () => attempt(async () => { await db.removePart(part.id); location.hash = '#/'; await refresh(); toast(`${part.name} deleted.`); }),
    });
  };
}

/* ---------- Settings ---------- */

function settingsView() {
  const size = state.videos.reduce((n, v) => n + v.size, 0);
  return html`
    <header class="lid part"><div class="wrap">
      <div class="bar-top"><a class="button quiet" href="#/">${icons.back} All parts</a></div>
      <h1 tabindex="-1">Settings</h1>
    </div></header>
    <main class="wrap narrow">
      <section>
        <h2>Target tempo</h2>
        <p>The tempo that counts as 100%, in quarter notes per minute. 160 is a full performance tempo. Pianists often take
          the second theme and the chords a little slower, so you can also give a part its own target under Edit part.</p>
        <form class="log" data-submit="target" novalidate><div class="log-row">
          <label class="date"><span class="visually-hidden">Target tempo in quarter notes per minute</span><span aria-hidden="true">${icons.note} =</span> <input id="target" name="bpm" type="number" inputmode="numeric" min="${MIN_BPM}" max="${MAX_BPM}" value="${target()}" required></label>
          <button class="button primary" type="submit">Save target</button>
        </div></form>
      </section>
      <section>
        <h2>Backup</h2>
        <p>Your tempos and videos exist only on this device. Save a backup now and then, for example to iCloud Drive, Google Drive or a computer.
          The backup is a zip file, and the videos in it open like any others.</p>
        <div class="actions">
          <button class="button primary" type="button" data-do="backup-all">Back up everything${size > 0 && ` (${formatBytes(size)})`}</button>
          <button class="button" type="button" data-do="backup-data">Back up without videos</button>
        </div>
        <p class="saving" id="saving" role="status" hidden></p>
        <h3>Restore</h3>
        <p>Restoring adds what is in the backup. Nothing already on this device is deleted. If the backup has several files, choose them all.</p>
        <button class="button" type="button" id="choose-backup" data-do="pick" data-input="restore">Choose a backup</button>
      </section>
      <section>
        <h2>Recording</h2>
        <p>${PIANIST} plays most of the movement at about ${tempoOf(1, BARS)} bpm. The recording was made for Musopen and is in the public domain.
          <span id="recording"></span></p>
      </section>
      <section>
        <h2>Storage</h2>
        <p>${plural(state.videos.length, 'video')}, ${formatBytes(size)}. <span id="storage"></span></p>
      </section>
    </main>`;
}

function describeRecording() {
  const box = $('#recording');
  if (!box) return; // another page is open
  box.textContent = isRecordingSaved()
    ? 'It is saved on this device, so it also plays offline.'
    : navigator.connection?.saveData
      ? 'It only plays online, because this device is set to save data.'
      : `It is not saved on this device yet, so it only plays online. The app saves it by itself (${formatBytes(FILE_SIZE)}).`;
}

async function describeStorage() {
  describeRecording();
  const box = $('#storage');
  const kept = await navigator.storage?.persisted?.().catch(() => false);
  box.textContent = kept
    ? 'The browser has agreed not to clear this data on its own.'
    : isSafari && !isInstalled
      ? 'Safari deletes this data after a week without a visit, unless you install the app. Keep a backup.'
      : 'If this device runs low on space, the browser may clear this data, so keep a backup.';
}

/** Runs one long job at a time, with its progress shown on the settings page. */
async function longJob(label, work) {
  if (job) return toast('Wait for the current job to finish.');
  job = label;
  showSaving(label);
  try {
    return await work((share) => { job = `${label} ${percent(share)}%`; showSaving(job); });
  } finally {
    job = null;
    showSaving(null);
    jobDone();
  }
}

// WebKit reads a shared file into memory, so very large ones can crash the app.
const SHARE_LIMIT = isApple ? 250e6 : Infinity;

const backUp = (withVideos) => longJob('Preparing backup…', async (onProgress) => {
  const { files, skipped } = await createBackup({ withVideos, limit: SHARE_LIMIT, onProgress });
  // Browsers only allow saving right after a tap, so ask for one now.
  whenDialogIsFree(() => offerBackup(files, skipped));
});

function offerBackup(files, skipped) {
  openDialog(html`
    <p>${files.length > 1
      ? `Your videos are split over ${files.length} files, because larger ones can’t be shared from this device. Save every one of them.`
      : `${files[0].name}, ${formatBytes(files[0].blob.size)}.`}</p>
    ${skipped > 0 && html`<p class="error">${plural(skipped, 'video')} could not be read and ${skipped === 1 ? 'is' : 'are'} not included.</p>`}
    <div class="actions">${files.map(({ blob }, i) => html`<button class="button primary" type="button" data-file="${i}">
      ${files.length > 1 ? `Save file ${i + 1} (${formatBytes(blob.size)})` : 'Save backup'}</button>`)}</div>`, 'Backup ready');
  dialog.querySelectorAll('[data-file]').forEach((button) => {
    button.onclick = () => attempt(async () => {
      const { blob, name } = files[button.dataset.file];
      if (!await saveFile(blob, name)) return;
      button.classList.remove('primary');
      if (!$('[data-file].primary', dialog)) closeDialog();
    });
  });
}

const restore = (files) => longJob('Reading backup…', async () => {
  const backups = [];
  for (const file of files) backups.push(await readBackup(file));
  const count = (key) => Math.max(...backups.map((b) => b[key].length));
  const videos = backups.reduce((n, b) => n + b.videos.length, 0);
  const { savedAt } = backups[0];
  whenDialogIsFree(() => confirmDialog({
    title: files.length > 1 ? 'Restore these backups?' : 'Restore this backup?',
    text: `${plural(count('parts'), 'part')}, ${plural(count('logs'), 'logged tempo')} and ${plural(videos, 'video')}${
      savedAt ? `, saved ${formatDay(dayOf(savedAt))}` : ''}.`,
    action: 'Restore',
    calm: true,
    onConfirm: () => attempt(() => longJob('Restoring…', async (onProgress) => {
      if (videos) navigator.storage?.persist?.().catch(() => {});
      const added = { logs: 0, videos: 0 };
      try {
        for (const [i, backup] of backups.entries()) {
          const result = await restoreBackup(backup, (p) => onProgress((i + p) / backups.length));
          added.logs += result.logs;
          added.videos += result.videos;
        }
        toast(`Added ${plural(added.logs, 'tempo')} and ${plural(added.videos, 'video')}.`);
      } finally { await refresh(); }
    })),
  }));
});

/* ---------- Pages and events ---------- */

/** Runs an action and tells the user if it fails, instead of failing silently. */
async function attempt(action) {
  try {
    await action();
  } catch (error) {
    console.error(error);
    toast(why(error), { stay: true, action: 'OK' });
  }
}

/** Finds the same control again after a redraw. */
const controlKey = (el) => (el?.id ? `#${el.id}` : el?.dataset?.id ? `[data-do="${el.dataset.do}"][data-id="${el.dataset.id}"]` : null);

/**
 * Reloads the data and redraws the page in place. A redraw can come at any
 * moment, for example when a video has finished saving, so whatever is being
 * filled in stays as it is.
 */
async function refresh({ keepInput = true } = {}) {
  const page = location.hash;
  state = await db.load();
  const focused = controlKey(app.contains(document.activeElement) ? document.activeElement : null);
  const edited = [...app.querySelectorAll('input')].filter((input) => keepInput && input.value !== input.defaultValue)
    .map(({ id, value }) => [id, value]);
  draw();
  if (location.hash !== page) return;
  for (const [id, value] of edited) if ($(`#${id}`)) $(`#${id}`).value = value;
  if (focused) $(focused, app)?.focus({ preventScroll: true });
}

function draw() {
  const part = currentPart();
  const settings = location.hash === '#/settings';
  if (!part && !settings && location.hash && location.hash !== '#/') history.replaceState(null, '', '#/');
  app.innerHTML = part ? partView(part) : settings ? settingsView() : homeView();
  document.title = part ? `${part.name} · Sonaten` : settings ? 'Settings · Sonaten' : 'Sonaten';
  if (part) drawChart();
  if (settings) describeStorage();
  showSaving(settings ? job : part && saving.has(part.id) ? 'Saving video…' : null);
  checkListening(state.parts);
  showListening();
}

function drawChart() {
  const part = currentPart();
  const box = $('#chart');
  if (!part || !box) return;
  const points = dailyBest(state.logs.filter((l) => l.partId === part.id));
  box.hidden = points.length < 2;
  if (points.length > 1) drawTempoChart(box, points, targetOf(part, target()));
}

function navigate(event) {
  const from = event && new URL(event.oldURL).hash;
  closeDialog();
  allLogsShown = false;
  if (event && (from === '' || from === '#/')) homeScroll = homeScrollNow;
  draw();
  const home = !currentPart() && location.hash !== '#/settings';
  scrollTo(0, home ? homeScroll : 0);
  if (event) $('h1', app).focus({ preventScroll: true });
}

let homeScrollNow = 0;
addEventListener('scroll', () => {
  if (!currentPart() && location.hash !== '#/settings') homeScrollNow = scrollY;
}, { passive: true });

const actions = {
  'new-part': () => editPart(null),
  'edit-part': () => editPart(currentPart()),
  'delete-log': (button) => deleteLog(button.dataset.id),
  'all-logs': () => {
    const next = $('.history li[hidden] button');
    allLogsShown = true;
    draw();
    $(controlKey(next)).focus({ preventScroll: true });
  },
  listen: ({ dataset: { id } }) => {
    if (id === 'whole') return listen({ id, title: 'Moonlight Sonata', start: 1, end: BARS });
    const { name, start, end } = state.parts.find((p) => p.id === id);
    return listen({ id, title: name, start, end, part: true });
  },
  pick: (button) => {
    pauseListening(); // or it would be heard in the video
    const input = document.getElementById(button.dataset.input);
    input.dataset.part = currentPart()?.id ?? '';
    input.click();
  },
  play: (button) => playVideo(button.dataset.id),
  'backup-all': () => backUp(true),
  'backup-data': () => backUp(false),
  install: async () => { await installPrompt?.prompt(); installPrompt = null; draw(); },
  'hide-install': async () => { await db.setSetting('installHidden', true); await refresh(); },
};

document.addEventListener('click', (event) => {
  const step = event.target.closest('[data-step]');
  if (step) {
    const input = $('#bpm');
    const value = Number(input.value) || Number(input.defaultValue);
    input.value = Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(value) + Number(step.dataset.step)));
    input.setCustomValidity('');
    return;
  }
  const button = event.target.closest('[data-do]');
  if (button && actions[button.dataset.do]) attempt(() => actions[button.dataset.do](button));
});

document.addEventListener('submit', (event) => {
  const { submit } = event.target.dataset;
  if (!submit) return;
  event.preventDefault();
  if (submit === 'log') attempt(() => logTempo(event.target));
  if (submit === 'target') attempt(async () => {
    const bpm = validBpm(event.target.bpm.value);
    if (!bpm) return fieldError(event.target.bpm, `Enter a whole number from ${MIN_BPM} to ${MAX_BPM}.`);
    await db.setSetting('target', bpm);
    await refresh({ keepInput: false });
    toast(`Target set to ${bpm} bpm. Whole piece: ${percent(wholePiece())}%.`);
  });
});

$('#record').onchange = (event) => attempt(() => addVideos(event.target));
$('#choose').onchange = (event) => attempt(() => addVideos(event.target));
$('#restore').onchange = ({ target: input }) => {
  const files = [...input.files];
  input.value = '';
  if (files.length) attempt(() => restore(files));
};

addEventListener('hashchange', navigate);

setUpListening({
  onProblem: (message) => toast(message),
  // Parts may overlap. The shortest one says most about where the music is.
  nameOfBar: (bar) => (state.parts.filter((p) => p.start <= bar && p.end >= bar).sort((a, b) => (a.end - a.start) - (b.end - b.start))[0]
    ?? SECTIONS.find((s) => s.end >= bar)).name,
});

// Pick up changes made in another window, and the new day after midnight.
document.addEventListener('visibilitychange', () => { if (!document.hidden && state) attempt(refresh); });

addEventListener('beforeunload', (event) => { if (isBusy()) event.preventDefault(); });

let resizeFrame;
addEventListener('resize', () => { cancelAnimationFrame(resizeFrame); if (state) resizeFrame = requestAnimationFrame(drawChart); });

addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installPrompt = event;
  // Not while someone is reading further down: the notice would push the list away under their finger.
  if (state && !scrollY && !currentPart() && location.hash !== '#/settings') attempt(refresh);
});

let updateReady = false;
/** Offers a new version, but never while a reload would cut off a save. */
function offerUpdate() {
  updateReady = true;
  if (!isBusy()) toast('A new version is ready.', { stay: true, action: 'Reload', onAction: () => (isBusy() ? offerUpdate() : location.reload()) });
}
function jobDone() {
  if (updateReady) setTimeout(offerUpdate, 5000);
}

async function keepUpToDate() {
  if (!('serviceWorker' in navigator)) return;
  const hadWorker = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadWorker) offerUpdate(); });
  navigator.serviceWorker.addEventListener('message', (event) => { if (event.data === 'updated') offerUpdate(); });
  const registration = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
  // The worker checks for a new version at every start. An app that stays open asks for it here.
  let checked = Date.now();
  const check = () => {
    if (document.hidden || Date.now() - checked < 3600000) return;
    checked = Date.now();
    registration.active?.postMessage('refresh');
    registration.update().catch(() => {});
  };
  document.addEventListener('visibilitychange', check);
}

/** Gets the recording ready, and saves it the first time once the app has had time to start. */
async function keepRecording() {
  await saveRecording({ download: false });
  describeRecording();
  if (isRecordingSaved() || navigator.connection?.saveData) return;
  let running = null;
  let finished = false;
  const save = () => {
    if (document.hidden || finished) return;
    running ??= saveRecording().then(
      () => { finished = true; describeRecording(); },
      // Without space, trying again would only download it all once more.
      (error) => { finished = error.name === 'QuotaExceededError'; },
    ).finally(() => { running = null; });
  };
  setTimeout(save, 3000);
  // If the connection is lost, it is tried again.
  addEventListener('online', save);
  document.addEventListener('visibilitychange', save);
}

window.sonatenStarted = true;
try {
  // iOS sometimes leaves a database request hanging. Say so instead of showing a blank page.
  const tooLong = new Promise((_, reject) => { setTimeout(reject, 10000, new Error('Storage did not answer.')); });
  state = await Promise.race([db.load(), tooLong]);
  navigate();
  if (state.logs.length || state.videos.length) navigator.storage?.persist?.().catch(() => {});
  db.removeLeftovers().catch(console.error);
  keepRecording().catch(console.error);
} catch (error) {
  console.error(error);
  app.innerHTML = html`<main class="fatal"><h1>Sonaten can’t open its storage</h1>
    <p>Close the app completely and open it again. If that doesn’t help, make sure it isn’t in a private window and that the device has free space.</p>
    <button class="button primary" type="button" onclick="location.reload()">Try again</button></main>`;
}
keepUpToDate().catch(console.error);
