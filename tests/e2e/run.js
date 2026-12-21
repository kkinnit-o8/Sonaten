// End-to-end check in a real browser, served under /Sonaten/ like on GitHub Pages.
// Needs Playwright (npm install --no-save playwright) and ffmpeg for a test clip.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = fileURLToPath(new URL('../../', import.meta.url));
const temp = mkdtempSync(join(tmpdir(), 'sonaten-'));
const clip = join(temp, 'practice.webm');
execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=15:duration=3',
  '-f', 'lavfi', '-i', 'sine=440:duration=3', '-c:v', 'libvpx', '-c:a', 'libopus', clip]);

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };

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
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'max-age=600', etag: `"${body.length}-${file in site.changed}"` }).end(body);
    } catch { res.writeHead(404).end(); }
    return undefined;
  });
  await new Promise((ready) => { server.listen(0, '127.0.0.1', ready); });
  site.url = `http://127.0.0.1:${server.address().port}/Sonaten/`;
  site.stop = () => { server.closeAllConnections(); server.close(); };
  return site;
}

const browser = await chromium.launch();
const problems = [];

async function start(options = {}) {
  const site = await serve();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, ...options });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(String(e)));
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
async function log(page, bpm) {
  await page.fill('#bpm', String(bpm));
  await page.click('#log');
}

const tests = {
  async 'tempos are logged, undone, deleted and kept after a reload'() {
    const { page, stop } = await start();
    assert.equal(await total(page), 0);
    await openPart(page, 'First theme');
    await log(page, 160);
    await toast(page, '160 bpm logged. Whole piece: 7%.');
    await page.click('[data-step="-5"]');
    await page.click('[data-step="1"]');
    assert.equal(await page.inputValue('#bpm'), '156');
    await page.click('#log');
    await toast(page, '156 bpm logged');
    assert.equal(await page.locator('.history li').count(), 2);
    await page.click('#toast button');
    await page.waitForFunction(() => document.querySelectorAll('.history li').length === 1);
    await page.fill('#log-date', '2026-01-02');
    await log(page, 100);
    await page.waitForSelector('#chart svg');
    await page.click('.history li:last-child button');
    await toast(page, '100 bpm deleted');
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
    await page.setInputFiles('#choose', [clip, clip]);
    await toast(page, '2 videos saved.');
    assert.equal(await page.locator('.videos img').count(), 2, 'both have a preview');
    await page.reload();
    await page.locator('.videos button').first().click();
    await page.waitForFunction(() => document.querySelector('dialog video')?.currentTime > 0.3);
    await page.fill('#video-bpm', '95');
    await page.locator('#video-bpm').blur();
    await page.locator('.videos', { hasText: '95 bpm' }).waitFor();
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-do="save-video"]')]);
    assert.match(download.suggestedFilename(), /^Codetta \d{4}-\d\d-\d\d 95bpm\.webm$/);
    assert.deepEqual(readFileSync(await download.path()), readFileSync(clip), 'the exported file is identical');
    await page.click('[data-do="delete-video"]');
    await page.getByRole('heading', { name: 'Delete this video?' }).waitFor();
    await page.waitForTimeout(100);
    await page.click('[data-do="confirm"]');
    await toast(page, 'Video deleted.');
    assert.equal(await page.locator('.videos li').count(), 1);
    writeFileSync(join(temp, 'notes.txt'), 'x');
    await page.setInputFiles('#choose', join(temp, 'notes.txt'));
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
    await page.click('[data-do="delete-part"]');
    await page.getByText('This also deletes its 1 logged tempo').waitFor();
    await page.click('[data-do="confirm"]');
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
    await one.page.setInputFiles('#choose', [clip, clip]);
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
      await two.page.setInputFiles('#restore', path);
      await two.page.click('[data-do="confirm"]');
      await toast(two.page, text);
    };
    await two.page.goto(`${two.site.url}#/settings`);
    await two.page.setInputFiles('#restore', clip);
    await toast(two.page, 'not a usable zip');
    await two.page.click('#toast button');
    await restore([light, full], 'Added 1 tempo and 2 videos.');
    assert.equal(await two.page.inputValue('#target'), '120');
    await two.page.goto(`${two.site.url}#/`);
    await openPart(two.page, 'Bridge');
    await two.page.locator('.videos button').first().click();
    await two.page.waitForFunction(() => document.querySelector('dialog video')?.currentTime > 0.2);
    await two.page.click('[data-do="close"]');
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
    await stop();
  },

  async 'a video larger than one piece survives, and leftovers of a cut-off save are cleared'() {
    const { page, stop } = await start();
    const big = join(temp, 'big.webm');
    writeFileSync(big, Buffer.concat([readFileSync(clip), Buffer.alloc(20_000_000, 5)]));
    await openPart(page, 'Codetta');
    await page.setInputFiles('#choose', big);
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
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-do="save-video"]')]);
    assert.ok(readFileSync(await download.path()).equals(readFileSync(big)), 'every byte is intact');
    await stop();
  },

  async 'nothing sticks out at 320 pixels, and a full disk is reported'() {
    const { page, stop } = await start({ viewport: { width: 320, height: 640 } });
    const fits = async (where) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, where);
    await fits('home');
    await openPart(page, 'First theme and arpeggios');
    await fits('part');
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value) {
        if (this.name === 'videos') throw new DOMException('full', 'QuotaExceededError');
        return put.call(this, value);
      };
    });
    await page.setInputFiles('#choose', clip);
    await toast(page, 'This device is out of storage for the app.');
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
const results = await Promise.all(Object.entries(tests).filter(([name]) => !only || name.includes(only)).map(async ([name, run]) => {
  try { await run(); return `ok      ${name}`; } catch (error) { process.exitCode = 1; return `FAILED  ${name}\n${error.stack}`; }
}));
console.log(results.join('\n'));
if (problems.length) { process.exitCode = 1; console.log(`Page errors:\n${problems.join('\n')}`); }
await browser.close();
process.exit();
