import * as db from './db.js';
import { createBackup, readBackup, restoreBackup } from './backup.js';
import { contour, drawTempoChart } from './charts.js';
import { $, html, icons, toast } from './dom.js';
import {
  BARS, MAX_BPM, MIN_BPM, barProgress, bestTempos, dailyBest, dayOf, formatAgo, formatBytes, formatDay,
  formatDuration, gaps, isDay, newestFirst, overall, parseDay, partProblem, percent, progress, validBpm,
  videoFileName,
} from './model.js';
import { SECTIONS, sectionOf, tipFor } from './score.js';
import { inspectVideo } from './video.js';

const app = $('#app');
const dialog = $('#dialog');

const isApple = /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isInstalled = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const hasCamera = matchMedia('(pointer: coarse)').matches;

let state;
let installPrompt = null;
let homeScroll = 0;

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const barsText = ({ start, end }) => (start === end ? `Bar ${start}` : `Bars ${start}–${end}`);
const target = () => state.settings.target;
const wholePiece = (upTo) => overall(state.parts, bestTempos(state.logs, upTo), target());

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
      </div>
    </header>
    <main class="wrap">
      ${installNotice()}
      ${!state.logs.length && html`<p class="hint">Tap a part and log the tempo you can play it at. The piece fills in as your parts get closer to ${target()} bpm.</p>`}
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
  const done = progress(bpm, target());
  return html`<li><a href="#/part/${encodeURIComponent(part.id)}">
    <span class="name">${part.name}</span>
    <span class="meta">${[barsText(part), last && formatAgo(last.date), videos > 0 && plural(videos, 'video'), done >= 1 && 'At tempo'].filter(Boolean).join(' · ')}</span>
    ${bpm ? html`<span class="tempo">${bpm}<small> bpm</small></span>` : html`<span class="tempo none">No tempo yet</span>`}
    <span class="track"><i style="width:${done * 100}%"></i></span>
  </a></li>`;
}

function installNotice() {
  if (isInstalled || state.settings.installHidden) return null;
  if (isApple) {
    return html`<aside class="notice"><p><strong>Install Sonaten before you start.</strong> In Safari, tap Share, then Add to Home Screen, with Open as Web App switched on.
      The installed app keeps its own tempos and videos, separate from this browser page.</p>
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
  const done = percent(progress(bpm, target()));
  const suggested = logs[0]?.bpm ?? Math.round(target() / 2);
  const shown = 6;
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
          ? html`Best tempo <b>${bpm}</b> bpm, ${done}% of ${target()}`
          : html`No tempo yet. The target is ${target()} bpm.`}</p>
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
          ${hasCamera && html`<label class="button primary">${icons.film} Record
            <input class="visually-hidden" id="record" type="file" accept="video/*" capture="environment" data-video></label>`}
          <label class="button ${!hasCamera && 'primary'}">${icons.plus} ${hasCamera ? 'Choose video' : 'Add video'}
            <input class="visually-hidden" id="choose" type="file" accept="video/*" multiple data-video></label>
        </div>
        <p class="saving" id="saving" role="status" hidden></p>
        ${isApple && html`<p class="hint">For the best quality, film with the Camera app and choose the video here. The original stays in Photos.</p>`}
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

async function logTempo(form) {
  const part = currentPart();
  const bpm = validBpm(form.bpm.value);
  const date = form.date.value;
  if (!bpm) return fieldError(form.bpm, `Enter a whole number from ${MIN_BPM} to ${MAX_BPM}.`);
  if (!isDay(date) || date > dayOf()) return fieldError(form.date, 'Choose today or an earlier date.');
  const log = { id: db.newId(), partId: part.id, bpm, date, createdAt: Date.now() };
  await db.put('logs', log);
  await refresh();
  toast(`${bpm} bpm logged. Whole piece: ${percent(wholePiece())}%.`, { action: 'Undo', onAction: () => attempt(async () => { await db.remove('logs', log.id); await refresh(); }) });
}

function fieldError(input, message) {
  input.setCustomValidity(message);
  input.reportValidity();
  input.addEventListener('input', () => input.setCustomValidity(''), { once: true });
}

async function deleteLog(id) {
  const log = state.logs.find((l) => l.id === id);
  await db.remove('logs', id);
  await refresh();
  toast(`${log.bpm} bpm deleted.`, { action: 'Undo', onAction: () => attempt(async () => { await db.put('logs', log); await refresh(); }) });
}

/* ---------- Videos ---------- */

let savingVideos = 0;

async function addVideos(input) {
  const part = currentPart();
  const files = [...input.files];
  input.value = '';
  if (!files.length) return;
  const wrong = files.find((f) => f.type && !f.type.startsWith('video/'));
  if (wrong) return toast(`${wrong.name} is not a video.`);
  navigator.storage?.persist?.().catch(() => {});
  const bpm = bestTempos(state.logs).get(part.id) ?? null;
  let saved = 0;
  savingVideos++;
  try {
    for (const file of files) {
      const label = files.length > 1 ? `Saving video ${saved + 1} of ${files.length}…` : 'Saving video…';
      showSaving(label);
      const info = await inspectVideo(file);
      // iOS hands over a fresh copy, so its date says nothing about the recording.
      const taken = !isApple && file.lastModified > 0 && file.lastModified < Date.now() ? dayOf(file.lastModified) : dayOf();
      const now = Date.now();
      await db.addVideo({
        id: db.newId(), partId: part.id, bpm, date: taken, createdAt: now, updatedAt: now,
        name: file.name, type: file.type, size: file.size, ...info,
      }, file, (part) => showSaving(`${label} ${percent(part)}%`));
      saved++;
    }
    toast(saved === 1 ? 'Video saved.' : `${saved} videos saved.`);
  } catch (error) {
    const kept = saved ? `${plural(saved, 'video')} saved, but the next one was not.` : 'The video was not saved.';
    toast(`${kept} ${error?.name === 'QuotaExceededError' ? 'This device is out of storage for the app.' : 'Try again. A private window can’t store videos.'}`, { stay: true, action: 'OK', onAction() {} });
  } finally {
    savingVideos--;
    showSaving(null);
    await refresh();
  }
}

function showSaving(text) {
  const box = $('#saving');
  if (!box) return;
  box.hidden = !text;
  box.textContent = text ?? '';
}

async function playVideo(id) {
  const video = state.videos.find((v) => v.id === id);
  const part = state.parts.find((p) => p.id === video.partId);
  const blob = await db.videoFile(video);
  if (!blob) return toast('The file for this video is missing on this device.');
  const url = URL.createObjectURL(blob);
  openDialog(html`<div class="player">
    <video src="${url}" controls playsinline autoplay></video>
    <p class="error" hidden>This browser can’t play this video format. Save the file to open it in another app.</p>
    <form class="fields" data-id="${id}" novalidate>
      <label>Date <input id="video-date" name="date" type="date" value="${video.date}" max="${dayOf()}" required></label>
      <label>Tempo, bpm <input id="video-bpm" name="bpm" type="number" inputmode="numeric" min="${MIN_BPM}" max="${MAX_BPM}" value="${video.bpm}"></label>
    </form>
    <div class="actions">
      <button class="button" type="button" data-do="save-video">Save a copy (${formatBytes(blob.size)})</button>
      <button class="button danger" type="button" data-do="delete-video">Delete video</button>
    </div></div>`, `${part.name}, ${barsText(part).toLowerCase()}`, () => {
    const player = $('video', dialog);
    player.pause();
    player.removeAttribute('src');
    player.load();
    URL.revokeObjectURL(url);
  });
  const player = $('video', dialog);
  player.onerror = () => { player.hidden = true; $('.error', dialog).hidden = false; };
  const form = $('form', dialog);
  form.onsubmit = (event) => event.preventDefault();
  form.onchange = () => attempt(async () => {
    const bpm = form.bpm.value === '' && !form.bpm.validity.badInput ? null : validBpm(form.bpm.value);
    if (bpm === null && form.bpm.value !== '') return fieldError(form.bpm, `Enter a whole number from ${MIN_BPM} to ${MAX_BPM}.`);
    if (!isDay(form.date.value) || form.date.value > dayOf()) return fieldError(form.date, 'Choose today or an earlier date.');
    Object.assign(video, { bpm, date: form.date.value, updatedAt: Date.now() });
    await db.put('videos', video);
    await refresh();
  });
  $('[data-do="save-video"]', dialog).onclick = () => attempt(() => saveFile(blob, videoFileName(video, part.name)));
  $('[data-do="delete-video"]', dialog).onclick = () => confirmDialog({
    title: 'Delete this video?',
    text: 'The file is removed from this device. It can’t be brought back unless you have saved a copy or a backup.',
    action: 'Delete video',
    run: async () => { await db.removeVideo(id); await refresh(); toast('Video deleted.'); },
  });
}

/** Hands a file to the user: the share sheet on iPhone and iPad, a download elsewhere. False if they cancel. */
async function saveFile(blob, name) {
  if (isApple) {
    const file = new File([blob], name, { type: blob.type });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return true; } catch (error) { if (error.name === 'AbortError') return false; }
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
  const draft = part ?? { name: '', start: gap?.[0] ?? 1, end: gap?.[1] ?? BARS };
  openDialog(html`<form class="fields" novalidate>
      <label class="wide">Name <input id="part-name" name="name" type="text" maxlength="60" value="${draft.name}" autocomplete="off" required></label>
      <label>First bar <input id="part-start" name="start" type="number" inputmode="numeric" min="1" max="${BARS}" value="${draft.start}" required></label>
      <label>Last bar <input id="part-end" name="end" type="number" inputmode="numeric" min="1" max="${BARS}" value="${draft.end}" required></label>
      <p class="hint wide">To split a part in two, shorten it here, then add a new part for the bars that are left over.
        Here the piece has ${BARS} bars. If your score ends at bar 201, subtract one from its bar numbers after bar 65.</p>
      <p class="error wide" role="alert" hidden></p>
      <div class="actions wide">
        <button class="button primary" type="submit">${part ? 'Save part' : 'Add part'}</button>
        ${part && html`<button class="button danger" type="button" data-do="delete-part">Delete part</button>`}
      </div>
    </form>`, part ? 'Edit part' : 'Add a part');
  const form = $('form', dialog);
  form.onsubmit = (event) => {
    event.preventDefault();
    const next = {
      id: part?.id ?? db.newId(),
      name: form.elements.name.value.trim(),
      start: Number(form.start.value || NaN),
      end: Number(form.end.value || NaN),
      updatedAt: Date.now(),
    };
    const problem = partProblem(next);
    $('.error', form).hidden = !problem;
    $('.error', form).textContent = problem ?? '';
    if (problem) return;
    attempt(async () => {
      await db.put('parts', next);
      dialog.close();
      await refresh();
      toast(part ? 'Part saved.' : `${next.name} added.`);
    });
  };
  const deleteButton = $('[data-do="delete-part"]', dialog);
  if (deleteButton) deleteButton.onclick = () => {
    const logs = state.logs.filter((l) => l.partId === part.id).length;
    const videos = state.videos.filter((v) => v.partId === part.id).length;
    const lost = [logs && plural(logs, 'logged tempo'), videos && plural(videos, 'video')].filter(Boolean).join(' and ');
    confirmDialog({
      title: `Delete ${part.name}?`,
      text: lost ? `This also deletes its ${lost} from this device. It can’t be undone.` : 'It has no tempos or videos yet.',
      action: 'Delete part',
      run: async () => { await db.removePart(part.id); location.hash = '#/'; await refresh(); toast(`${part.name} deleted.`); },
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
        <p>The tempo that counts as 100%, in quarter notes per minute. Most recordings are roughly between 145 and 175.</p>
        <form class="log" data-submit="target" novalidate><div class="log-row">
          <label class="date">${icons.note} = <input id="target" name="bpm" type="number" inputmode="numeric" min="${MIN_BPM}" max="${MAX_BPM}" value="${target()}" required></label>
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
        <label class="button">Choose a backup<input class="visually-hidden" id="restore" type="file" accept=".zip,application/zip" multiple data-restore></label>
      </section>
      <section>
        <h2>Storage</h2>
        <p id="storage">${plural(state.videos.length, 'video')}, ${formatBytes(size)}.</p>
      </section>
    </main>`;
}

async function describeStorage() {
  const box = $('#storage');
  const [estimate, kept] = await Promise.all([
    navigator.storage?.estimate?.().catch(() => null), navigator.storage?.persisted?.().catch(() => false),
  ]);
  if (!box?.isConnected || !estimate?.quota) return;
  const free = Math.max(0, estimate.quota - estimate.usage);
  box.textContent += ` There is room for about ${formatBytes(free)} more. ${kept
    ? 'The browser has agreed not to clear this data on its own.'
    : 'If this device runs low on space, the browser may clear the data, so keep a backup.'}`;
}

let working = false;
/** Runs one long job at a time, with its progress shown on the settings page. */
async function longJob(label, job) {
  if (working) return toast('Wait for the current job to finish.');
  working = true;
  showSaving(label);
  try {
    return await job((part) => showSaving(`${label} ${percent(part)}%`));
  } finally {
    working = false;
    showSaving(null);
  }
}

// WebKit reads a shared file into memory, so very large ones can crash the app.
const SHARE_LIMIT = isApple ? 250e6 : Infinity;

const backUp = (withVideos) => longJob('Preparing backup…', async (onProgress) => {
  const { files, skipped } = await createBackup({ withVideos, limit: SHARE_LIMIT, onProgress });
  // Browsers only allow saving right after a tap, so ask for one now.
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
      if (!$('[data-file].primary', dialog)) dialog.close();
    });
  });
});

const restore = (files) => longJob('Reading backup…', async () => {
  const backups = [];
  for (const file of files) backups.push(await readBackup(file));
  const count = (key) => Math.max(...backups.map((b) => b[key].length));
  const videos = backups.reduce((n, b) => n + b.videos.length, 0);
  const { savedAt } = backups[0];
  confirmDialog({
    title: files.length > 1 ? 'Restore these backups?' : 'Restore this backup?',
    text: `${plural(count('parts'), 'part')}, ${plural(count('logs'), 'logged tempo')} and ${plural(videos, 'video')}${
      savedAt ? `, saved ${formatDay(dayOf(savedAt))}` : ''}.`,
    action: 'Restore',
    calm: true,
    run: () => longJob('Restoring…', async (onProgress) => {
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
    }),
  });
});

/* ---------- Dialog ---------- */

let onDialogClose = null;

function tidyDialog() {
  const cleanUp = onDialogClose;
  onDialogClose = null;
  cleanUp?.();
  dialog.replaceChildren();
}

function openDialog(content, title, onClose = null) {
  if (dialog.open) dialog.close();
  tidyDialog();
  dialog.innerHTML = html`<header><h2 id="dialog-title">${title}</h2>
    <button class="icon-button" type="button" data-do="close" aria-label="Close">${icons.close}</button></header>${content}`;
  dialog.setAttribute('aria-labelledby', 'dialog-title');
  onDialogClose = onClose;
  dialog.showModal();
}

function confirmDialog({ title, text, action, run, calm = false }) {
  openDialog(html`<p>${text}</p><div class="actions">
    <button class="button ${calm ? 'primary' : 'danger'}" type="button" data-do="confirm">${action}</button>
    <button class="button" type="button" data-do="close">Cancel</button></div>`, title);
  $('[data-do="confirm"]', dialog).onclick = () => { dialog.close(); attempt(run); };
}

// The event arrives a moment late, when a second dialog may already have opened.
dialog.addEventListener('close', () => { if (!dialog.open) tidyDialog(); });

/* ---------- Pages and events ---------- */

/** Runs an action and tells the user if it fails, instead of failing silently. */
async function attempt(action) {
  try {
    await action();
  } catch (error) {
    console.error(error);
    const full = error?.name === 'QuotaExceededError';
    toast(full ? 'This device is out of storage for the app.' : error?.message || 'Something went wrong. Try again.', { stay: true, action: 'OK', onAction() {} });
  }
}

/** Reloads the data and redraws the current page in place. */
async function refresh() {
  const { id, tagName } = document.activeElement ?? {};
  state = await db.load();
  draw();
  if (id && tagName === 'BUTTON') document.getElementById(id)?.focus({ preventScroll: true });
}

function draw() {
  const part = currentPart();
  const settings = location.hash === '#/settings';
  if (!part && !settings && location.hash && location.hash !== '#/') history.replaceState(null, '', '#/');
  app.innerHTML = part ? partView(part) : settings ? settingsView() : homeView();
  document.title = part ? `${part.name} · Sonaten` : settings ? 'Settings · Sonaten' : 'Sonaten';
  if (part) drawChart();
  if (settings) describeStorage();
  if (savingVideos) showSaving('Saving video…');
}

function drawChart() {
  const part = currentPart();
  const box = $('#chart');
  if (!part || !box) return;
  const points = dailyBest(state.logs.filter((l) => l.partId === part.id));
  box.hidden = points.length < 2;
  if (points.length > 1) drawTempoChart(box, points, target());
}

function navigate(event) {
  const from = event && new URL(event.oldURL).hash;
  if (dialog.open) dialog.close();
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
  close: () => dialog.close(),
  'new-part': () => editPart(null),
  'edit-part': () => editPart(currentPart()),
  'delete-log': (button) => deleteLog(button.dataset.id),
  'all-logs': (button) => { app.querySelectorAll('.history [hidden]').forEach((li) => { li.hidden = false; }); button.remove(); },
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
    const value = Number(input.value) || Math.round(target() / 2);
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
    await refresh();
    toast(`Target set to ${bpm} bpm. Whole piece: ${percent(wholePiece())}%.`);
  });
});

document.addEventListener('change', (event) => {
  const input = event.target;
  if ('video' in input.dataset) attempt(() => addVideos(input));
  if ('restore' in input.dataset && input.files.length) {
    const files = [...input.files];
    input.value = '';
    attempt(() => restore(files));
  }
});

addEventListener('hashchange', navigate);

// Pick up changes made in another window, unless something is being filled in here.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state && !dialog.open && document.activeElement?.tagName !== 'INPUT') attempt(refresh);
});

let resizeFrame;
addEventListener('resize', () => { cancelAnimationFrame(resizeFrame); if (state) resizeFrame = requestAnimationFrame(drawChart); });

addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installPrompt = event;
  if (state && !currentPart() && location.hash !== '#/settings') draw();
});

async function keepUpToDate() {
  if (!('serviceWorker' in navigator)) return;
  const offer = () => toast('A new version is ready.', { stay: true, action: 'Reload', onAction: () => location.reload() });
  const hadWorker = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadWorker) offer(); });
  navigator.serviceWorker.addEventListener('message', (event) => { if (event.data === 'updated') offer(); });
  const registration = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
  let checked = 0;
  const check = () => {
    if (document.hidden || Date.now() - checked < 3600000) return;
    checked = Date.now();
    registration.active?.postMessage('refresh');
    registration.update().catch(() => {});
  };
  check();
  document.addEventListener('visibilitychange', check);
}

try {
  // iOS sometimes leaves a database request hanging. Say so instead of showing a blank page.
  const tooLong = new Promise((_, reject) => { setTimeout(() => reject(new Error('Storage did not answer.')), 10000); });
  state = await Promise.race([db.load(), tooLong]);
  navigate();
  if (state.videos.length) navigator.storage?.persist?.().catch(() => {});
  db.removeLeftovers().catch(console.error);
} catch (error) {
  console.error(error);
  app.innerHTML = html`<main class="fatal"><h1>Sonaten can’t open its storage</h1>
    <p>Close the app completely and open it again. If that doesn’t help, make sure it isn’t in a private window and that the device has free space.</p>
    <button class="button primary" type="button" onclick="location.reload()">Try again</button></main>`;
}
keepUpToDate().catch(console.error);
