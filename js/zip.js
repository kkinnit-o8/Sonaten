// A small ZIP reader and writer. It writes uncompressed archives, and also reads
// ones that were unpacked and compressed again. Files stay Blobs, so
// a backup with gigabytes of video never has to fit in memory. Large archives
// use ZIP64.

const CHUNK = 4 * 1024 * 1024;
const MAX32 = 0xffffffff;
const MAX16 = 0xffff;
const UTF8 = 0x0800;

const TABLE = new Uint32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

async function crc32(blob, onBytes) {
  let crc = MAX32;
  for (let at = 0; at < blob.size; at += CHUNK) {
    const bytes = new Uint8Array(await blob.slice(at, at + CHUNK).arrayBuffer());
    if (bytes.length !== Math.min(CHUNK, blob.size - at)) throw new Error('A file could not be read completely.');
    for (let i = 0; i < bytes.length; i++) crc = TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    onBytes?.(bytes.length);
  }
  return (crc ^ MAX32) >>> 0;
}

/** Builds little-endian bytes from [size, value] pairs, where size is 2, 4 or 8. */
function pack(...fields) {
  const view = new DataView(new ArrayBuffer(fields.reduce((n, [size]) => n + size, 0)));
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else if (size === 4) view.setUint32(at, value, true);
    else view.setBigUint64(at, BigInt(value), true);
    at += size;
  }
  return new Uint8Array(view.buffer);
}

function dosTime(time) {
  const d = new Date(time);
  const year = Math.min(2107, Math.max(1980, d.getFullYear()));
  return [
    (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  ];
}

/**
 * files: [{ name, blob, time }]. onProgress gets a 0-1 number.
 * Returns a Blob that refers to the original data instead of copying it.
 */
export async function writeZip(files, onProgress) {
  const total = files.reduce((n, f) => n + f.blob.size, 0) || 1;
  const body = [];
  const directory = [];
  let done = 0;
  let offset = 0;

  for (const { name, blob, time = Date.now() } of files) {
    const crc = await crc32(blob, (n) => onProgress?.((done += n) / total));
    const nameBytes = new TextEncoder().encode(name);
    const [clock, date] = dosTime(time);
    const size = blob.size;
    const bigSize = size >= MAX32;
    const bigOffset = offset >= MAX32;

    const localExtra = bigSize ? pack([2, 1], [2, 16], [8, size], [8, size]) : new Uint8Array();
    const local = pack(
      [4, 0x04034b50], [2, bigSize ? 45 : 20], [2, UTF8], [2, 0], [2, clock], [2, date], [4, crc],
      [4, bigSize ? MAX32 : size], [4, bigSize ? MAX32 : size], [2, nameBytes.length], [2, localExtra.length],
    );
    body.push(local, nameBytes, localExtra, blob);

    const wide = [...(bigSize ? [[8, size], [8, size]] : []), ...(bigOffset ? [[8, offset]] : [])];
    const extra = wide.length ? pack([2, 1], [2, wide.length * 8], ...wide) : new Uint8Array();
    const version = wide.length ? 45 : 20;
    directory.push(pack(
      [4, 0x02014b50], [2, version], [2, version], [2, UTF8], [2, 0], [2, clock], [2, date], [4, crc],
      [4, bigSize ? MAX32 : size], [4, bigSize ? MAX32 : size], [2, nameBytes.length], [2, extra.length],
      [2, 0], [2, 0], [2, 0], [4, 0], [4, bigOffset ? MAX32 : offset],
    ), nameBytes, extra);

    offset += local.length + nameBytes.length + localExtra.length + size;
  }

  const dirSize = directory.reduce((n, part) => n + part.length, 0);
  const count = files.length;
  const tail = [];
  if (offset >= MAX32 || dirSize >= MAX32 || count >= MAX16) {
    tail.push(
      pack([4, 0x06064b50], [8, 44], [2, 45], [2, 45], [4, 0], [4, 0], [8, count], [8, count], [8, dirSize], [8, offset]),
      pack([4, 0x07064b50], [4, 0], [8, offset + dirSize], [4, 1]),
    );
  }
  tail.push(pack(
    [4, 0x06054b50], [2, 0], [2, 0], [2, Math.min(count, MAX16)], [2, Math.min(count, MAX16)],
    [4, Math.min(dirSize, MAX32)], [4, Math.min(offset, MAX32)], [2, 0],
  ));
  return new Blob([...body, ...directory, ...tail], { type: 'application/zip' });
}

const inflate = (blob) => new Response(blob.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();

const viewOf = async (blob, start, end) => new DataView(await blob.slice(start, end).arrayBuffer());

/** Returns a Map of file name -> { size, open }, where open() gives the contents as a Blob. */
export async function readZip(zip) {
  const bad = (why) => new Error(`This is not a usable zip file (${why}).`);
  const tailStart = Math.max(0, zip.size - 65557);
  const tail = await viewOf(zip, tailStart, zip.size);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw bad('no file list found');

  let count = tail.getUint16(end + 10, true);
  let dirSize = tail.getUint32(end + 12, true);
  let dirOffset = tail.getUint32(end + 16, true);
  if (end >= 20 && tail.getUint32(end - 20, true) === 0x07064b50) {
    const at = Number(tail.getBigUint64(end - 12, true));
    const wide = await viewOf(zip, at, at + 56);
    if (wide.byteLength < 56 || wide.getUint32(0, true) !== 0x06064b50) throw bad('damaged file list');
    count = Number(wide.getBigUint64(32, true));
    dirSize = Number(wide.getBigUint64(40, true));
    dirOffset = Number(wide.getBigUint64(48, true));
  }
  if (dirOffset + dirSize > zip.size) throw bad('it is incomplete');

  const dir = await viewOf(zip, dirOffset, dirOffset + dirSize);
  const files = new Map();
  let at = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > dir.byteLength || dir.getUint32(at, true) !== 0x02014b50) throw bad('damaged file list');
    const method = dir.getUint16(at + 10, true);
    let packed = dir.getUint32(at + 20, true);
    let size = dir.getUint32(at + 24, true);
    const nameLength = dir.getUint16(at + 28, true);
    const extraLength = dir.getUint16(at + 30, true);
    const commentLength = dir.getUint16(at + 32, true);
    let offset = dir.getUint32(at + 42, true);
    const nameAt = at + 46;
    const extraAt = nameAt + nameLength;
    if (extraAt + extraLength > dir.byteLength) throw bad('damaged file list');
    const name = new TextDecoder().decode(new Uint8Array(dir.buffer, nameAt, nameLength));

    // ZIP64 sizes appear in a fixed order, and only those that overflowed.
    for (let x = extraAt; x + 4 <= extraAt + extraLength;) {
      const id = dir.getUint16(x, true);
      const length = dir.getUint16(x + 2, true);
      if (id === 1) {
        let field = x + 4;
        const next = () => { const v = Number(dir.getBigUint64(field, true)); field += 8; return v; };
        if (size === MAX32) size = next();
        if (packed === MAX32) packed = next();
        if (offset === MAX32) offset = next();
      }
      x += 4 + length;
    }
    at = extraAt + extraLength + commentLength;
    if (name.endsWith('/')) continue;
    if (method !== 0 && method !== 8) throw bad('it uses an unknown compression');

    const local = await viewOf(zip, offset, offset + 30);
    if (local.byteLength < 30 || local.getUint32(0, true) !== 0x04034b50) throw bad('damaged entry');
    const start = offset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
    if (start + packed > zip.size) throw bad('it is incomplete');
    const data = zip.slice(start, start + packed);
    // Accented letters may come back as letter + accent after a trip through macOS.
    files.set(name.normalize('NFC'), { size, open: async () => (method === 0 ? data : inflate(data)) });
  }
  return files;
}
