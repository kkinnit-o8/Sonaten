import test from 'node:test';
import assert from 'node:assert/strict';
import { readZip, writeZip } from '../../js/zip.js';

const sample = () => writeZip([
  { name: 'sonaten.json', blob: new Blob(['{"a":1}']) },
  { name: 'videos/Bars 1-14/Første tema.mov', blob: new Blob([new Uint8Array(5_000_000).fill(7)]) },
  { name: 'empty.bin', blob: new Blob([]) },
]);

test('files come back unchanged', async () => {
  const seen = [];
  const files = await readZip(await writeZip([{ name: 'a', blob: new Blob(['hello']) }], (p) => seen.push(p)));
  assert.equal(await (await files.get('a').open()).text(), 'hello');
  assert.equal(seen.at(-1), 1);

  const more = await readZip(await sample());
  assert.deepEqual([...more.keys()], ['sonaten.json', 'videos/Bars 1-14/Første tema.mov', 'empty.bin']);
  const bytes = new Uint8Array(await (await more.get('videos/Bars 1-14/Første tema.mov').open()).arrayBuffer());
  assert.equal(bytes.length, 5_000_000);
  assert.ok(bytes.every((b) => b === 7));
  assert.equal(more.get('empty.bin').size, 0);
});

test('damaged and unrelated files are refused with a clear message', async () => {
  const zip = await sample();
  await assert.rejects(readZip(new Blob(['not a zip'])), /not a usable zip/);
  await assert.rejects(readZip(new Blob([])), /not a usable zip/);
  await assert.rejects(readZip(zip.slice(0, zip.size - 100)), /not a usable zip/);
  await assert.rejects(readZip(zip.slice(1000)), /not a usable zip/);
});
