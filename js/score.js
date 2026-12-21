// The third movement as this app knows it: 200 bars, four sections, and a
// starting split into practice parts. Parts can be edited in the app.
//
// The first and second endings are both bar 65. Scores that number them 65 and
// 66 end at bar 201, and are one higher than this from the second ending on.

import { LOW, HIGH } from './contour-data.js';

export { LOW, HIGH };

/** Quarter notes per minute: Czerny's 1846 mark, and close to the median of recordings. */
export const DEFAULT_TARGET = 160;

export const SECTIONS = [
  { name: 'Exposition', short: 'Expo.', start: 1, end: 64 },
  { name: 'Development', short: 'Dev.', start: 65, end: 101 },
  { name: 'Recapitulation', short: 'Recap.', start: 102, end: 158 },
  { name: 'Coda', short: 'Coda', start: 159, end: 200 },
];

export const DEFAULT_PARTS = [
  ['first-theme', 'First theme', 1, 14],
  ['transition', 'Transition', 15, 20],
  ['second-theme', 'Second theme', 21, 32],
  ['second-theme-end', 'Big chords and scale runs', 33, 42],
  ['closing-theme', 'Closing theme, chords', 43, 56],
  ['codetta', 'Codetta', 57, 64],
  ['dev-first-theme', 'First theme returns', 65, 70],
  ['dev-second-theme', 'Second theme, left hand', 71, 86],
  ['dev-pedal', 'Build-up on low G sharp', 87, 101],
  ['recap-first-theme', 'First theme', 102, 115],
  ['recap-second-theme', 'Second theme', 116, 127],
  ['recap-second-theme-end', 'Big chords and scale runs', 128, 136],
  ['recap-closing-theme', 'Closing theme, chords', 137, 150],
  ['recap-codetta', 'Codetta', 151, 158],
  ['coda-first-theme', 'First theme and arpeggios', 159, 166],
  ['coda-second-theme', 'Second theme', 167, 176],
  ['coda-cadenza', 'Cadenza and Adagio', 177, 189],
  ['coda-ending', 'Final bars', 190, 200],
].map(([id, name, start, end]) => ({ id, name, start, end, updatedAt: 0 }));

const TIPS = {
  'recap-first-theme': 'Note for note the same as bars 1–14.',
  'coda-first-theme': 'Measure the tempo in bars 159–162. The spread chords in 163–166 are played freely.',
  'coda-cadenza': 'Measure the tempo in bars 177–186. The cadenza in 187 and the Adagio in 188–189 are played freely.',
};

/** Advice for a starting part, as long as its bars have not been changed. */
export function tipFor({ id, start, end }) {
  const original = DEFAULT_PARTS.find((p) => p.id === id);
  return original?.start === start && original.end === end ? TIPS[id] : undefined;
}

export const sectionOf = (part) => SECTIONS.findLast((s) => part.start >= s.start);
