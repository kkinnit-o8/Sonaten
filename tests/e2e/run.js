// End-to-end check in a real browser, served under /Sonaten/ like on GitHub Pages.
// Needs Playwright (npm install --no-save playwright) and ffmpeg for a test clip.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const playwright = createRequire(import.meta.url)('playwright');
const engine = process.env.BROWSER ?? 'chromium'; // or webkit, the engine of Safari
const root = fileURLToPath(new URL('../../', import.meta.url));
const temp = mkdtempSync(join(tmpdir(), 'sonaten-'));
const clip = join(temp, 'practice.webm');
execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=15:duration=3',
  '-f', 'lavfi', '-i', 'sine=440:duration=3', '-c:v', 'libvpx', '-c:a', 'libopus', clip]);

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg' };

/** A server that can be taken offline and can serve a changed version of a file. */
async function serve() {
  const site = { changed: {}, down: false };
  const server = createServer((req, res) => {
    const path = decodeURIComponent(req.url.split('?')[0]);
    if (site.down) return req.socket.destroy();
    if (!path.startsWith('/Sonaten/')) return res.writeHead(404).end();
    const file = normalize(path.slice(9)) === '.' ? 'index.html' : normalize(path.slice(9));
    try {
      const body = site.changed[file] ?? readFileSync(join(root, file));
      if (site.hang === file) { site.hanging = res; return undefined; }
      if (site.cut === file) { res.writeHead(200, { 'content-length': body.length + 9 }).write(body.slice(0, 50)); return setTimeout(() => req.socket.destroy(), 50); }
      const headers = { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'max-age=600', etag: `"${body.length}-${file in site.changed}"` };
      // Like GitHub Pages, answers requests for a piece of a file. Without that, no browser can jump in the recording.
      const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range) ?? [];
      if (from) {
        const end = Math.min(body.length - 1, to ? Number(to) : Infinity);
        return res.writeHead(206, { ...headers, 'content-range': `bytes ${from}-${end}/${body.length}`, 'content-length': end - from + 1 }).end(body.subarray(Number(from), end + 1));
      }
      res.writeHead(200, headers).end(body);
    } catch { res.writeHead(404).end(); }
    return undefined;
  });
  await new Promise((ready) => { server.listen(0, '127.0.0.1', ready); });
  site.url = `http://127.0.0.1:${server.address().port}/Sonaten/`;
  site.stop = () => { server.closeAllConnections(); server.close(); };
  return site;
}

const browser = await playwright[engine].launch();
/** WebKit treats a new context as a private window, where videos can't be stored, so give it a profile. */
const newContext = (options) => (engine === 'webkit'
  ? playwright.webkit.launchPersistentContext(mkdtempSync(join(temp, 'profile-')), options)
  : browser.newContext(options));
const problems = [];

async function start(options = {}) {
  const site = await serve();
  const context = await newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, ...options });
  const page = await context.newPage();
  page.on('pageerror', (e) => {
    // WebKit says this about a page that is closed while it saves the recording.
    if (!problems.expected && !String(e).includes('Context is stopped')) problems.push(String(e));
  });
  page.setDefaultTimeout(8000);
  await page.goto(site.url);
  await page.waitForSelector('.parts');
  return { site, context, page, stop: async () => { await context.close(); site.stop(); } };
}

const total = (page) => page.getAttribute('[role=progressbar]', 'aria-valuenow').then(Number);
const toast = (page, text) => page.locator('#toast', { hasText: text }).waitFor();
async function openPart(page, name, n = 0) {
  await page.locator('.parts a', { hasText: name }).nth(n).click();
  await page.waitForSelector('#bpm');
}
const home = (page) => page.getByRole('link', { name: 'All parts' }).click();
async function pick(page, files, button = '#add-video') {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click(button)]);
  await chooser.setFiles(files);
}
/** What the player is doing: `at` is the position in the whole recording. */
const player = (page) => page.evaluate(() => {
  const audio = document.querySelector('audio');
  return { at: audio.currentTime, playing: !audio.paused, saved: audio.src.endsWith('?saved'), open: !document.querySelector('#listen').hidden, text: document.querySelector('#listen p').innerText.replace(/\s+/g, ' ') };
});
/** Waits until the recording is really moving on between two times. */
const heard = (page, from, to) => page.evaluate(async ([from, to]) => {
  const audio = document.querySelector('audio');
  let since = null;
  for (const start = Date.now(); Date.now() - start < 8000; await new Promise((done) => { setTimeout(done, 50); })) {
    const { currentTime: at, paused, seeking } = audio;
    if (paused || seeking || at < from || at > to) since = null;
    else if (at > (since ??= at) + 0.2) return;
  }
  throw new Error(`Not playing at ${from}-${to}: ${JSON.stringify({ at: audio.currentTime, paused: audio.paused, seeking: audio.seeking, src: audio.src })}`);
}, [from, to]);
const recordingSaved = (page) => page.evaluate(async () => {
  const { isRecordingSaved } = await import('./js/listen.js');
  for (let i = 0; !isRecordingSaved(); i++) {
    if (i > 80) throw new Error('The recording was not saved.');
    await new Promise((done) => { setTimeout(done, 100); });
  }
});
/** Dispatches what the browser does when the user comes back from another app. */
const comeBack = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
/** Makes saving slow enough to do something else in the meantime. */
const slowSaving = (page) => page.evaluate(() => {
  const read = Blob.prototype.arrayBuffer;
  Blob.prototype.arrayBuffer = async function () {
    if (this.size > 5000) await new Promise((done) => { window.finishSaving = done; });
    return read.call(this);
  };
});
async function log(page, bpm) {
  await page.fill('#bpm', String(bpm));
  await page.waitForTimeout(550); // taps closer together count as one
  await page.click('#log');
}

const tests = {
  async 'the movement and each part can be played, and the player stays while moving around'() {
    const { page, stop } = await start();
    const all = page.locator('[data-id=whole]');
    const width = (await all.boundingBox()).width;
    await all.click();
    await heard(page, 0.6, 5);
    assert.match((await player(page)).text, /^Moonlight Sonata Bar 1, First theme$/);
    assert.equal(await all.innerText(), 'Pause');
    assert.equal((await all.boundingBox()).width, width, 'the button keeps its size');
    assert.ok(await page.locator('.playhead').isVisible());
    await openPart(page, 'Second theme');
    await heard(page, 0.6, 20);
    assert.ok(await page.locator('.playhead').isHidden(), 'the first theme is not on this page');
    await page.getByRole('button', { name: 'Play part' }).click();
    await heard(page, 148.05, 152);
    assert.match((await player(page)).text, /^Second theme Bar 2[12]$/);
    assert.ok(await page.locator('.playhead').isVisible());

    await page.locator('#listen').getByRole('button', { name: 'Pause' }).click();
    const paused = await player(page);
    assert.ok(!paused.playing && paused.open);
    await home(page);
    await page.getByRole('button', { name: 'Play Second theme, bars 21–32' }).click();
    await heard(page, paused.at, paused.at + 4);
    await page.getByRole('button', { name: 'Play First theme, bars 102–115' }).click();
    await heard(page, 291.7, 295);
    // The slider can be dragged past the end without losing the place.
    const line = await page.locator('#listen-position').boundingBox();
    const drag = (share) => page.mouse.move(line.x + line.width * share, line.y + line.height / 2);
    await drag(0.2);
    await page.mouse.down();
    await drag(0.6);
    await drag(1.2);
    await page.waitForTimeout(900);
    const held = await player(page);
    assert.ok(held.at > 316 && !held.playing, `held at the end, but at ${held.at}`);
    await drag(0.5);
    await page.mouse.up();
    await heard(page, 303, 312);
    await page.locator('#listen-position').fill('310.08');
    await heard(page, 309.9, 313);
    assert.match((await player(page)).text, /Bar 11[34]$/);
    await page.click('#listen-close');
    assert.ok(!(await player(page)).open);
    await stop();
  },

  async 'a part stops after its last bar, and closes when its bars change'() {
    const { page, stop } = await start();
    await page.click('text=Add a part');
    await page.fill('#part-name', 'Last run');
    await page.fill('#part-start', '198');
    await page.fill('#part-end', '198');
    await page.click('dialog [type=submit]');
    await toast(page, 'Last run added.');
    await openPart(page, 'Last run');
    await page.evaluate(() => { window.latest = 0; document.querySelector('audio').addEventListener('pause', (e) => { window.latest = e.target.currentTime; }); });
    await page.getByRole('button', { name: 'Play part' }).click();
    await heard(page, 479.5, 481.7);
    await page.waitForFunction(() => document.querySelector('audio').paused && window.latest);
    const ended = await page.evaluate(() => window.latest);
    assert.ok(ended < 481.72 || Math.abs(ended - 479.65) < 0.1, `stopped at ${ended}, when bar 199 had begun`);
    assert.ok((await player(page)).open);
    assert.equal(await page.innerText('#listen-time'), '0:00 / 0:02');
    await page.locator('#listen').getByRole('button', { name: 'Play', exact: true }).click();
    await heard(page, 479.5, 481.7);
    await page.click('text=Edit part');
    await page.fill('#part-start', '190');
    await page.click('dialog [type=submit]');
    await toast(page, 'Part saved.');
    assert.ok(!(await player(page)).open);
    await stop();
  },

  async 'the recording is saved once, plays offline, and makes way for videos'() {
    const { site, page, stop } = await start();
    // The phone's own buttons, which control the recording or a video.
    await page.addInitScript(() => {
      window.buttons = {};
      const set = navigator.mediaSession?.setActionHandler;
      if (set) navigator.mediaSession.setActionHandler = (name, handler) => { window.buttons[name] = handler; set.call(navigator.mediaSession, name, handler); };
    });
    const phonePause = () => page.evaluate(() => (navigator.mediaSession ? typeof window.buttons.pause : null));
    await page.goto(`${site.url}#/settings`);
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await page.reload();
    await page.locator('#recording', { hasText: 'also plays offline' }).waitFor(); // changes by itself
    site.down = true;
    await page.reload();
    await page.locator('#recording', { hasText: 'also plays offline' }).waitFor();
    await home(page);
    await page.getByRole('button', { name: 'Play Codetta, bars 151–158' }).click();
    await heard(page, 377.3, 380);
    assert.ok((await player(page)).saved);
    // Safari needs exactly the piece it asks for.
    const ask = (range) => page.evaluate(async (range) => {
      const answer = await fetch(document.querySelector('audio').src, { headers: { range } });
      return [answer.status, answer.headers.get('content-range'), (await answer.arrayBuffer()).byteLength];
    }, range);
    const { size } = statSync(`${root}/audio/presto-agitato.mp3`);
    assert.deepEqual(await ask('bytes=0-1'), [206, `bytes 0-1/${size}`, 2]);
    assert.deepEqual(await ask('bytes=7000000-'), [206, `bytes 7000000-${size - 1}/${size}`, size - 7000000]);
    assert.deepEqual(await ask(`bytes=${size}-`), [416, `bytes */${size}`, 0]);
    await openPart(page, 'Codetta', 1);
    await heard(page, 377.3, 390);
    await pick(page, clip);
    assert.ok(!(await player(page)).playing, 'would be heard in the video');
    assert.notEqual(await phonePause(), 'function');
    await page.locator('.videos li').waitFor({ timeout: 20000 }); // the app waits up to 18 s for a preview
    await page.locator('#listen').getByRole('button', { name: 'Play', exact: true }).click();
    await heard(page, 377.3, 391);
    assert.notEqual(await phonePause(), 'object', 'the buttons pause the recording again');
    await page.click('.videos button');
    await page.waitForSelector('dialog video');
    assert.ok(!(await player(page)).playing);
    assert.notEqual(await phonePause(), 'function', 'the buttons belong to the video');
    await stop();
  },

  async 'without the recording and without internet, the app says so'() {
    const { site, page, stop } = await start();
    await page.evaluate(() => navigator.serviceWorker.ready);
    site.down = true;
    await page.context().setOffline(true);
    await page.getByRole('button', { name: 'Play Codetta, bars 57–64' }).click();
    await toast(page, 'The recording isn’t saved on this device yet. Connect to the internet and try again.');
    assert.ok(!(await player(page)).open);
    await page.context().setOffline(false);
    site.down = false;
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await recordingSaved(page);
    await page.getByRole('button', { name: 'Play Codetta, bars 57–64' }).click();
    await heard(page, 211.5, 215);
    await stop();
  },

  async 'a full device does not download the recording again and again'() {
    const { page, stop } = await start();
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await page.addInitScript(() => {
      window.downloads = 0;
      const { fetch } = window;
      window.fetch = (url, ...rest) => { if (String(url).endsWith('.mp3')) window.downloads++; return fetch(url, ...rest); };
      Cache.prototype.put = async () => { throw new DOMException('Full', 'QuotaExceededError'); };
    });
    await page.reload();
    await page.waitForFunction(() => window.downloads === 1);
    await page.waitForTimeout(1000);
    await comeBack(page);
    await comeBack(page);
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => window.downloads), 1);
    await page.getByRole('button', { name: 'Play Codetta, bars 57–64' }).click();
    await heard(page, 211.5, 215);
    await stop();
  },

  async 'tempos are logged, undone, deleted and kept after a reload'() {
    const { page, stop } = await start();
    assert.equal(await total(page), 0);
    await openPart(page, 'First theme');
    await log(page, 160);
    await toast(page, '160 bpm logged. Whole piece: 7%.');
    await page.click('[data-step="-5"]');
    await page.click('[data-step="1"]');
    assert.equal(await page.inputValue('#bpm'), '156');
    await page.waitForTimeout(550);
    await page.click('#log');
    await toast(page, '156 bpm logged');
    assert.equal(await page.locator('.history li').count(), 2);
    await page.click('#toast button');
    await page.waitForFunction(() => document.querySelectorAll('.history li').length === 1);
    await page.fill('#log-date', '2026-01-02');
    await log(page, 100);
    await page.waitForSelector('#chart svg');
    await page.waitForTimeout(550);
    await page.dblclick('.history li:last-child button');
    await toast(page, '100 bpm deleted');
    assert.equal(await page.locator('.history li').count(), 1, 'a double tap deletes one');
    await log(page, 999);
    assert.equal(await page.locator('.history li').count(), 1, 'an impossible tempo is not saved');
    await page.reload();
    await page.waitForSelector('.history');
    await home(page);
    await page.waitForSelector('.parts');
    assert.equal(await total(page), 7);
    await stop();
  },

  async 'videos are stored, played, edited, exported and deleted'() {
    const { page, stop } = await start();
    await openPart(page, 'Codetta');
    await log(page, 90);
    await toast(page, '90 bpm logged');
    await pick(page, [clip, clip]);
    await toast(page, '2 videos saved.');
    assert.equal(await page.locator('.videos img').count(), 2, 'both have a preview');
    await page.reload();
    await page.locator('.videos button').first().click();
    await page.waitForFunction(() => document.querySelector('dialog video')?.currentTime > 0.3);
    await page.fill('#video-bpm', '95');
    await page.locator('#video-bpm').blur();
    await page.locator('.videos', { hasText: '95 bpm' }).waitFor();
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save-video')]);
    assert.match(download.suggestedFilename(), /^Codetta \d{4}-\d\d-\d\d 95bpm\.webm$/);
    assert.deepEqual(readFileSync(await download.path()), readFileSync(clip), 'the exported file is identical');
    await page.click('#delete-video');
    await page.getByRole('heading', { name: 'Delete this video?' }).waitFor();
    await page.waitForTimeout(100);
    await page.click('#confirm');
    await toast(page, 'Video deleted.');
    assert.equal(await page.locator('.videos li').count(), 1);
    writeFileSync(join(temp, 'notes.txt'), 'x');
    await pick(page, join(temp, 'notes.txt'));
    await toast(page, 'notes.txt is not a video.');
    await stop();
  },

  async 'parts can be split, added and deleted, and gaps are pointed out'() {
    const { page, stop } = await start();
    await openPart(page, 'Second theme');
    await page.click('[data-do="edit-part"]');
    await page.fill('#part-end', '20');
    await page.getByRole('button', { name: 'Save part' }).click();
    await page.getByText('The last bar comes before the first bar.').waitFor();
    await page.fill('#part-end', '26');
    await page.getByRole('button', { name: 'Save part' }).click();
    await toast(page, 'Part saved.');
    await home(page);
    await page.getByText('not in any part').waitFor();
    await page.click('[data-do="new-part"]');
    assert.equal(await page.inputValue('#part-start'), '27');
    assert.equal(await page.inputValue('#part-end'), '32');
    await page.fill('#part-name', '<b>Trills</b> & "octaves"');
    await page.locator('dialog [type=submit]').click();
    await page.locator('.name', { hasText: '<b>Trills</b> & "octaves"' }).waitFor();
    assert.equal(await page.getByText('not in any part').count(), 0);
    await openPart(page, 'Trills');
    await log(page, 80);
    await toast(page, '80 bpm logged');
    await page.click('[data-do="edit-part"]');
    await page.click('#delete-part');
    await page.getByText('This also deletes its 1 logged tempo').waitFor();
    await page.click('#confirm');
    await toast(page, 'deleted.');
    await page.waitForSelector('.parts');
    assert.equal(await page.locator('.name', { hasText: 'Trills' }).count(), 0);
    await stop();
  },

  async 'a backup restores everything on another device and never deletes'() {
    const one = await start();
    await openPart(one.page, 'Transition');
    await log(one.page, 120);
    await toast(one.page, '120 bpm logged');
    await pick(one.page, [clip, clip]);
    await toast(one.page, '2 videos saved.');
    await one.page.click('[data-do="edit-part"]');
    await one.page.fill('#part-name', 'Bridge');
    await one.page.locator('dialog [type=submit]').click();
    await toast(one.page, 'Part saved.');
    await one.page.goto(`${one.site.url}#/settings`);
    await one.page.fill('#target', '120');
    await one.page.getByRole('button', { name: 'Save target' }).click();
    await toast(one.page, 'Target set to 120 bpm');
    const save = async (button, name) => {
      await one.page.click(`[data-do="${button}"]`);
      const [download] = await Promise.all([one.page.waitForEvent('download'), one.page.click('[data-file]')]);
      const path = join(temp, name);
      await download.saveAs(path);
      return path;
    };
    const full = await save('backup-all', 'full.zip');
    const light = await save('backup-data', 'light.zip');
    const names = execFileSync('unzip', ['-t', full]).toString();
    assert.match(names, /No errors detected/);
    assert.match(names, /Bars 15-20\/Bridge .* \(2\)\.webm/, 'videos with the same name do not collide');
    await one.stop();

    const two = await start();
    const restore = async (path, text) => {
      await pick(two.page, path, '#choose-backup');
      await two.page.click('#confirm');
      await toast(two.page, text);
    };
    await two.page.goto(`${two.site.url}#/settings`);
    await pick(two.page, clip, '#choose-backup');
    await toast(two.page, 'not a usable zip');
    await two.page.click('#toast button');
    execFileSync('sh', ['-c', 'mkdir -p again/folder && cd again/folder && unzip -q ../../full.zip && cd .. && zip -qr ../repacked.zip folder'], { cwd: temp });
    await restore([light, join(temp, 'repacked.zip')], 'Added 1 tempo and 2 videos.');
    assert.equal(await two.page.inputValue('#target'), '120');
    await two.page.goto(`${two.site.url}#/`);
    await openPart(two.page, 'Bridge');
    assert.equal(await two.page.locator('.videos li').count(), 2);
    await two.page.locator('.videos button').first().click();
    await two.page.waitForFunction(() => document.querySelector('dialog video')?.currentTime > 0.2);
    await two.page.click('[data-close]');
    await log(two.page, 130);
    await toast(two.page, '130 bpm logged');
    await two.page.goto(`${two.site.url}#/settings`);
    await restore(light, 'Added 0 tempos and 0 videos.');
    await two.page.goto(`${two.site.url}#/`);
    await openPart(two.page, 'Bridge');
    assert.equal(await two.page.locator('.history li').count(), 2);
    assert.equal(await two.page.locator('.videos li').count(), 2);
    await two.stop();
  },

  async 'on an iPhone, a large backup is shared as several files that restore together'() {
    const iPhone = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.3 Mobile/15E148 Safari/604.1' };
    const { page, site, stop } = await start(iPhone);
    await page.getByText('Install Sonaten before you start.').waitFor();
    const count = await page.evaluate(async () => {
      const { createBackup, readBackup } = await import('./js/backup.js');
      const db = await import('./js/db.js');
      for (const id of ['x', 'y', 'z']) {
        const blob = new Blob([new Uint8Array(600).fill(1)]);
        await db.addVideo({ id, partId: 'codetta', bpm: 90, date: '2026-01-01', createdAt: 1, updatedAt: 1, name: 'v.mov', type: 'video/quicktime', size: 600, duration: 1, thumb: null }, blob);
      }
      const { files } = await createBackup({ withVideos: true, limit: 1300 });
      const read = await Promise.all(files.map((f) => readBackup(f.blob)));
      return [files.map((f) => f.name.replace(/.*\d\d-\d\d/, '')), read.map((b) => b.videos.length)];
    });
    assert.deepEqual(count, [['-1-of-2.zip', '-2-of-2.zip'], [2, 1]]);
    await page.goto(`${site.url}#/settings`);
    await page.evaluate(() => {
      navigator.canShare = () => true;
      navigator.share = async ({ files }) => {
        if (!window.cancelled) { window.cancelled = true; throw new DOMException('', 'AbortError'); }
        window.shared = files[0].name;
      };
    });
    await page.click('[data-do="backup-all"]');
    await page.click('[data-file]');
    await page.waitForFunction(() => window.cancelled);
    assert.ok(await page.isVisible('[data-file].primary'), 'cancelling keeps the backup ready to save');
    await page.click('[data-file]');
    await page.waitForFunction(() => /^sonaten-backup-.*\.zip$/.test(window.shared));
    await stop();
  },

  async 'the app works offline and offers updates'() {
    const { site, page, stop } = await start();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    site.down = true;
    await page.goto('about:blank');
    await page.goto(site.url);
    await page.waitForSelector('.parts');
    await openPart(page, 'Final bars');
    await log(page, 75);
    await toast(page, '75 bpm logged');
    await page.waitForFunction(() => document.fonts.check('italic 700 20px "Bodoni Moda"'));
    site.down = false;
    site.changed['js/score.js'] = readFileSync(join(root, 'js/score.js'), 'utf8').replace("name: 'Coda'", "name: 'Kode'");
    await page.goto('about:blank');
    await page.goto(site.url);
    await toast(page, 'A new version is ready.');
    await page.click('#toast button');
    await page.getByRole('heading', { name: 'Kode' }).waitFor();
    await openPart(page, 'Final bars');
    assert.equal(await page.locator('.history li').count(), 1, 'data survives an update');
    // The app is opened again while the last check is still busy, and that one fails.
    site.changed['js/score.js'] = readFileSync(join(root, 'js/score.js'), 'utf8').replace("name: 'Coda'", "name: 'Hale'");
    site.hang = 'js/zip.js';
    await page.goto(site.url);
    for (let i = 0; !site.hanging; i++) {
      assert.ok(i < 100, 'no check for updates');
      await page.waitForTimeout(100);
    }
    await page.goto('about:blank');
    await page.goto(site.url);
    await page.waitForSelector('.parts');
    site.hang = null;
    site.hanging.writeHead(503).end();
    await toast(page, 'A new version is ready.');
    await stop();
  },

  async 'a cut-off or broken release never leaves the installed app unusable'() {
    const { site, context, page: firstPage, stop } = await start();
    await firstPage.waitForFunction(() => navigator.serviceWorker.controller);
    let page = firstPage;
    // A new window each time, so that no script is left over in memory.
    const relaunch = async () => {
      if (engine === 'chromium') await (await context.newCDPSession(page)).send('Network.clearBrowserCache');
      await page.close();
      page = await context.newPage();
      await page.goto(site.url);
    };
    const copies = () => page.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith('sonaten-app-')));
    const [first] = await copies();
    // The connection drops halfway through an update.
    site.changed['js/score.js'] = readFileSync(join(root, 'js/score.js'), 'utf8').replace('DEFAULT_PARTS', 'RENAMED');
    site.cut = 'js/zip.js';
    await relaunch();
    await page.waitForSelector('.parts');
    await page.waitForTimeout(3500);
    assert.deepEqual(await copies(), [first], 'nothing is saved from half an update');
    // A release that cannot start gets through.
    site.cut = null;
    await page.evaluate(() => navigator.serviceWorker.controller.postMessage('refresh'));
    for (let i = 0; (await copies()).includes(first); i++) {
      assert.ok(i < 80, 'the update was not saved');
      await page.waitForTimeout(100);
    }
    problems.expected = true;
    await relaunch();
    await page.getByText('Sonaten did not start').waitFor();
    // The next release repairs it, without any help from the app itself.
    site.changed = {};
    await relaunch();
    await page.waitForTimeout(3500);
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.waitForSelector('.parts');
    problems.expected = false;
    await stop();
  },

  async 'a video larger than one piece survives, and leftovers of a cut-off save are cleared'() {
    const { page, stop } = await start();
    const big = join(temp, 'big.webm');
    writeFileSync(big, Buffer.concat([readFileSync(clip), Buffer.alloc(20_000_000, 5)]));
    await openPart(page, 'Codetta');
    await pick(page, big);
    await toast(page, 'Video saved.');
    await page.evaluate(async () => {
      const db = await import('./js/db.js');
      await db.put('files', { id: 'cut-off', n: 0, blob: new Blob(['x']) });
    });
    await page.reload();
    await page.waitForSelector('.videos li');
    const kept = () => page.evaluate(() => new Promise((done) => {
      indexedDB.open('sonaten').onsuccess = ({ target: { result: db } }) => {
        db.transaction('files').objectStore('files').getAllKeys().onsuccess = (e) => { db.close(); done(e.target.result.map(([id, n]) => (id === 'cut-off' ? id : n))); };
      };
    }));
    await page.waitForTimeout(300);
    assert.deepEqual(await kept(), [0, 1, 2]);
    await page.locator('.videos button').click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save-video')]);
    assert.ok(readFileSync(await download.path()).equals(readFileSync(big)), 'every byte is intact');
    await stop();
  },

  async 'a redraw while filming or typing loses nothing, and leaving mid-save is guarded'() {
    const { page, stop } = await start();
    await openPart(page, 'Codetta');
    await log(page, 100);
    await toast(page, '100 bpm logged');
    await slowSaving(page);
    await pick(page, clip);
    await page.getByText('Saving video…').waitFor();
    const [camera] = await Promise.all([page.waitForEvent('filechooser'), page.click('#add-video')]);
    await page.click('[data-step="5"]');
    await page.fill('#log-date', '2026-02-03');
    await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: 'updated' })));
    assert.equal(await page.locator('#toast', { hasText: 'new version' }).isVisible(), false, 'no reload is offered during a save');
    assert.ok(await page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true }))), 'closing the page asks first');
    await page.click('[data-do="edit-part"]');
    await page.click('#delete-part');
    await toast(page, 'Wait until the videos are saved.');
    await page.click('[data-close]');
    await page.evaluate(() => window.finishSaving());
    await page.locator('.videos li').waitFor({ timeout: 20000 }); // the app waits up to 18 s for a preview
    assert.equal(await page.inputValue('#bpm'), '105', 'the tempo being entered is kept');
    assert.equal(await page.inputValue('#log-date'), '2026-02-03');
    await comeBack(page);
    await page.waitForTimeout(100);
    assert.equal(await page.inputValue('#bpm'), '105');
    await camera.setFiles(clip);
    await page.waitForFunction(() => { window.finishSaving?.(); return document.querySelectorAll('.videos li').length === 2; });
    assert.equal(await page.locator('.videos b', { hasText: '100 bpm' }).count(), 2);
    await stop();
  },

  async 'a part can have its own target'() {
    const { page, stop } = await start();
    await openPart(page, 'Cadenza');
    await page.getByText('Measure the tempo in bars 177').waitFor();
    await page.click('[data-do="edit-part"]');
    await page.fill('#part-target', '5');
    await page.locator('dialog [type=submit]').click();
    await page.getByText('The target must be').waitFor();
    await page.fill('#part-target', '100');
    await page.locator('dialog [type=submit]').click();
    await toast(page, 'Part saved.');
    await log(page, 100);
    await toast(page, 'Whole piece: 6%.');
    await page.getByText('100% of 100').waitFor();
    await stop();
  },

  async 'dates can be typed for a video, and wrong tempos are not stored'() {
    const { page, stop } = await start({ isMobile: false, hasTouch: false, viewport: { width: 1000, height: 800 } });
    await openPart(page, 'Codetta');
    await pick(page, clip);
    await toast(page, 'Video saved. Open it to add the tempo.');
    await page.locator('.videos button').click();
    if (engine === 'webkit') await page.fill('#video-date', '2025-11-03'); // no typing by parts there
    else {
      await page.click('#video-date', { position: { x: 20, y: 20 } });
      await page.keyboard.type('11032025');
    }
    await page.fill('#video-bpm', '90');
    await page.locator('#video-bpm').blur();
    await page.locator('.videos', { hasText: '3 Nov 2025' }).locator('b', { hasText: '90 bpm' }).waitFor();
    await page.fill('#video-bpm', '999');
    await page.click('[data-close]');
    await toast(page, 'The change was not saved.');
    assert.equal(await page.locator('.videos b').textContent(), '90 bpm');
    await stop();
  },

  async 'nothing sticks out at 320 pixels, and a full disk is reported'() {
    const { page, stop } = await start({ viewport: { width: 320, height: 640 } });
    const fits = async (where) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, where);
    await fits('home');
    await page.click('[data-do="new-part"]');
    await page.fill('#part-name', 'W'.repeat(60));
    await page.locator('dialog [type=submit]').click();
    await page.locator('.name', { hasText: 'WWW' }).waitFor();
    await fits('home with a long name');
    await openPart(page, 'WWW');
    await fits('part with a long name');
    await home(page);
    await openPart(page, 'First theme and arpeggios');
    await fits('part');
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value) {
        if (this.name === 'files' && value.n === 1) throw new DOMException('full', 'QuotaExceededError');
        return put.call(this, value);
      };
    });
    const big = join(temp, 'too-big.webm');
    writeFileSync(big, Buffer.alloc(9_000_000, 5));
    await pick(page, big);
    await page.getByText('This device is out of storage for the app.').waitFor();
    const [copy] = await Promise.all([page.waitForEvent('download'), page.click('dialog [data-file]')]);
    assert.ok(readFileSync(await copy.path()).equals(readFileSync(big)), 'the recording can still be rescued');
    await page.click('[data-close]');
    assert.equal(await page.locator('.videos li').count(), 0, 'no half-saved video is left behind');
    const pieces = () => page.evaluate(() => new Promise((done) => {
      indexedDB.open('sonaten').onsuccess = ({ target: { result: db } }) => {
        db.transaction('files').objectStore('files').count().onsuccess = (e) => { db.close(); done(e.target.result); };
      };
    }));
    assert.equal(await pieces(), 0, 'its pieces are removed again');
    await page.goto(page.url().replace(/#.*/, '#/settings'));
    await page.waitForSelector('#storage');
    await fits('settings');
    await stop();
  },
};

const only = process.argv[2];
const queue = Object.entries(tests).filter(([name]) => !only || name.includes(only));
// A few at a time: more would make each other miss their time limits.
await Promise.all([1, 2, 3, 4].map(async () => {
  while (queue.length) {
    const [name, run] = queue.shift();
    try { await run(); console.log(`ok      ${name}`); } catch (error) { process.exitCode = 1; console.log(`FAILED  ${name}\n${error.stack}`); }
  }
}));
if (problems.length) { process.exitCode = 1; console.log(`Page errors:\n${problems.join('\n')}`); }
await browser.close();
process.exit();
