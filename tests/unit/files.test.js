import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const listed = [...read('sw.js').matchAll(/^  '([^']+)',$/gm)].map((m) => m[1]);

test('every app file is saved for offline use, and every saved file exists', () => {
  assert.ok(listed.includes('./'));
  for (const file of listed) assert.ok(existsSync(new URL(file, root)), `${file} is listed in sw.js but missing`);
  const wanted = ['js', 'css', 'icons', 'fonts'].flatMap((dir) => readdirSync(new URL(dir, root)).map((f) => `${dir}/${f}`))
    .filter((f) => !f.endsWith('.txt'));
  for (const file of wanted) assert.ok(listed.includes(file), `${file} is missing from the list in sw.js`);
});

test('all paths are relative, so the app works under /<repository>/', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'));
  for (const path of [manifest.start_url, manifest.scope, ...manifest.icons.map((i) => i.src)]) {
    assert.ok(!path.startsWith('/'), path);
  }
  assert.doesNotMatch(read('index.html'), /(?:href|src)="\//);
});
