import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../../js/model.js';
import { DEFAULT_PARTS, HIGH, LOW, SECTIONS, sectionOf } from '../../js/score.js';

const parts = [{ id: 'a', start: 1, end: 50 }, { id: 'b', start: 51, end: 200 }];
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test('the starting parts cover bars 1-200 exactly once, inside their sections', () => {
  assert.deepEqual(m.gaps(DEFAULT_PARTS), []);
  assert.equal(DEFAULT_PARTS.reduce((n, p) => n + p.end - p.start + 1, 0), m.BARS);
  assert.equal(new Set(DEFAULT_PARTS.map((p) => p.id)).size, DEFAULT_PARTS.length);
  for (const part of DEFAULT_PARTS) {
    assert.equal(m.partProblem(part), null);
    assert.ok(part.end <= sectionOf(part).end, part.name);
  }
  assert.deepEqual(m.gaps(SECTIONS), []);
});

test('the outline has a low and a high note for every bar', () => {
  assert.equal(LOW.length, m.BARS);
  assert.equal(HIGH.length, m.BARS);
  assert.ok(LOW.every((low, i) => low <= HIGH[i]));
});

test('whole-piece progress weighs each part by its number of bars', () => {
  const best = new Map([['a', 160], ['b', 80]]);
  near(m.overall(parts, best, 160), (50 * 1 + 150 * 0.5) / 200);
  near(m.overall(parts, new Map(), 160), 0);
  near(m.overall([], best, 160), 0);
});

test('playing faster than the target does not count for more than 100%', () => {
  assert.equal(m.overall(parts, new Map([['a', 300], ['b', 160]]), 160), 1);
});

test('a part with its own target is measured against that', () => {
  const own = [{ id: 'a', start: 1, end: 100, target: 80 }, { id: 'b', start: 101, end: 200, target: null }];
  near(m.overall(own, new Map([['a', 80], ['b', 80]]), 160), (100 + 50) / 200);
});

test('a video gets the tempo from its own time', () => {
  const logs = [{ partId: 'a', bpm: 60, date: '2026-01-01' }, { partId: 'a', bpm: 90, date: '2026-05-01' }, { partId: 'b', bpm: 70, date: '2026-01-01' }];
  assert.equal(m.tempoOn(logs, 'a', '2026-02-01'), 60);
  assert.equal(m.tempoOn(logs, 'a', '2026-05-01'), 90);
  assert.equal(m.tempoOn(logs, 'a', '2025-12-31'), null);
});

test('100% is only shown when every bar is at the target', () => {
  assert.equal(m.percent(m.overall(parts, new Map([['a', 160], ['b', 159]]), 160)), 99);
  assert.equal(m.percent(0.58), 58);
  assert.equal(m.percent(1), 100);
});

test('bars outside every part count as zero, and overlapping parts use the better one', () => {
  const some = [{ id: 'a', start: 1, end: 100 }, { id: 'c', start: 91, end: 100 }];
  near(m.overall(some, new Map([['a', 80], ['c', 160]]), 160), (90 * 0.5 + 10) / 200);
  assert.deepEqual(m.gaps(some), [[101, 200]]);
  assert.deepEqual(m.gaps([{ start: 5, end: 10 }, { start: 7, end: 8 }, { start: 12, end: 200 }]), [[1, 4], [11, 11]]);
});

test('the lit share of the drawing always equals the number shown', () => {
  const overlapping = [...DEFAULT_PARTS, { id: 'x', start: 10, end: 40 }];
  const best = new Map(overlapping.map((p, i) => [p.id, 40 + i * 7]));
  const lit = m.fillRuns(m.barProgress(overlapping, best, 160)).reduce((n, c) => n + c.fill, 0);
  near(lit / m.BARS, m.overall(overlapping, best, 160));
});

test('best tempo is the fastest one, up to a given day', () => {
  const logs = [
    { partId: 'a', bpm: 100, date: '2026-01-01' },
    { partId: 'a', bpm: 140, date: '2026-02-01' },
    { partId: 'a', bpm: 120, date: '2026-03-01' },
  ];
  assert.equal(m.bestTempos(logs).get('a'), 140);
  assert.equal(m.bestTempos(logs, '2026-01-31').get('a'), 100);
  assert.deepEqual(m.dailyBest([...logs, { bpm: 90, date: '2026-01-01' }])[0], { date: '2026-01-01', bpm: 100 });
});

test('tempo input accepts whole numbers in range only', () => {
  assert.equal(m.validBpm('132'), 132);
  for (const bad of ['', ' ', '12', '301', '99.5', 'abc', null, undefined, NaN]) assert.equal(m.validBpm(bad), null, String(bad));
});

test('part checks', () => {
  assert.match(m.partProblem({ name: ' ', start: 1, end: 2 }), /name/);
  assert.match(m.partProblem({ name: 'x', start: 0, end: 2 }), /Bars go/);
  assert.match(m.partProblem({ name: 'x', start: 1, end: 201 }), /Bars go/);
  assert.match(m.partProblem({ name: 'x', start: NaN, end: 2 }), /Bars go/);
  assert.match(m.partProblem({ name: 'x', start: 9, end: 2 }), /before/);
  assert.equal(m.partProblem({ name: 'x', start: 200, end: 200 }), null);
});

test('days are local calendar days', () => {
  assert.equal(m.dayOf(new Date(2026, 0, 5, 0, 1)), '2026-01-05');
  assert.equal(m.dayOf(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  assert.ok(m.isDay('2028-02-29'));
  assert.ok(!m.isDay('2026-02-29') && !m.isDay('') && !m.isDay('2026-1-1'));
  assert.equal(m.daysBetween('2026-03-28', '2026-03-30'), 2);
  assert.equal(m.formatAgo('2026-12-20', '2026-12-21'), 'Yesterday');
  assert.equal(m.formatAgo('2026-12-18', '2026-12-21'), '3 days ago');
  assert.equal(m.formatAgo('2025-12-18', '2026-12-21'), '18 Dec 2025');
});

test('sizes, lengths and file names', () => {
  assert.equal(m.formatBytes(0), '0 KB');
  assert.equal(m.formatBytes(10), '1 KB');
  assert.equal(m.formatBytes(2.34e9), '2.3 GB');
  assert.equal(m.formatDuration(65.4), '1:05');
  assert.equal(m.formatDuration(null), '');
  assert.equal(m.videoFileName({ date: '2026-12-03', bpm: 128, name: 'IMG_1.MOV' }, 'A/B: c'), 'A B c 2026-12-03 128bpm.mov');
  assert.equal(m.videoFileName({ date: '2026-12-03', bpm: null, type: 'video/webm;codecs=vp9' }, '..'), '.. 2026-12-03.webm');
});
