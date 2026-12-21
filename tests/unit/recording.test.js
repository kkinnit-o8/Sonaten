import test from 'node:test';
import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { BARS } from '../../js/model.js';
import { FILE, FILE_SIZE, barAt, rangeOf, tempoOf } from '../../js/recording.js';
import { DEFAULT_PARTS } from '../../js/score.js';

test('the size of the recording is right, or no device would save it', () => {
  assert.equal(statSync(new URL(`../../${FILE}`, import.meta.url)).size, FILE_SIZE);
});

test('every bar can be played, and is about as long as a bar', () => {
  for (let bar = 1; bar <= BARS; bar++) {
    const { from, to } = rangeOf(bar, bar);
    assert.ok(to - from > 0.8 && to - from < 15, `bar ${bar}: ${from}-${to}`);
    assert.equal(barAt(from).bar, bar);
    assert.equal(barAt((from + to) / 2).bar, bar);
    assert.ok(barAt(from).share < 0.02);
  }
});

test('any stretch starts at its first bar and stops after its last', () => {
  for (let start = 1; start <= BARS; start++) {
    for (let end = start; end <= BARS; end++) {
      const { from, to } = rangeOf(start, end);
      assert.ok(to > from, `${start}-${end}`);
      assert.equal(barAt(from).bar, start);
      assert.equal(barAt(to - 0.1).bar, end);
    }
  }
});

test('the exposition is repeated only when bar 1 leads into it', () => {
  assert.ok(rangeOf(1, BARS).to - rangeOf(1, BARS).from > 480, 'the whole movement, with the repeat');
  const first = rangeOf(1, 14);
  assert.ok(first.from < 1 && first.to < 30);
  const { from, to } = rangeOf(60, 70);
  assert.ok(from > 200 && to - from < 25, 'through the second ending, without going back');
});

test('the parts are played at a sensible tempo', () => {
  for (const { name, start, end } of DEFAULT_PARTS) {
    const tempo = tempoOf(start, end);
    assert.ok(tempo >= 125 && tempo <= 155, `${name}: ${tempo}`);
  }
});
