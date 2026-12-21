// The recording that the app plays, and which bar is heard at any moment in it.

import { BARS } from './model.js';

export const PIANIST = 'Paul Pitman';
// The copy saved on each device is found by this name, so give a new recording a new name.
export const FILE = 'audio/presto-agitato.mp3';
export const FILE_SIZE = 7800167;

const run = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** The bars in the order they are played: the first ending goes back to bar 2. */
const PLAYED = [...run(1, 65), ...run(2, 64), ...run(65, BARS)];

/** When each of those bars starts, in seconds. */
const STARTS = [
  0.35, 2.05, 3.67, 5.34, 6.98, 8.6, 10.16, 11.78, 13.56, 15.76,
  17.49, 19.17, 20.84, 22.58, 25.4, 27.11, 28.7, 30.34, 31.92, 33.56,
  35.22, 37.05, 38.97, 40.77, 42.51, 44.28, 46, 47.71, 49.48, 51.1,
  52.89, 54.61, 56.53, 58.56, 60.25, 62.02, 63.9, 66.26, 68.06, 69.8,
  71.44, 73.21, 75.07, 77.03, 78.67, 80.31, 81.96, 83.65, 85.37, 87.11,
  88.79, 90.49, 92.2, 94.08, 95.75, 97.46, 99.45, 101.4, 103.2, 104.97,
  106.71, 108.46, 110.07, 111.81, 113.61, 115.37, 117.03, 118.7, 120.34, 121.96,
  123.52, 125.14, 126.92, 129.12, 130.85, 132.53, 134.2, 135.95, 138.34, 139.98,
  141.56, 143.23, 144.87, 146.48, 148.12, 149.94, 151.81, 153.58, 155.26, 157,
  158.65, 160.33, 162.1, 163.75, 165.52, 167.14, 169.08, 171.11, 172.79, 174.56,
  176.44, 178.8, 180.61, 182.35, 183.98, 185.75, 187.62, 189.54, 191.16, 192.77,
  194.47, 196.15, 197.84, 199.59, 201.4, 203.13, 204.82, 206.62, 208.23, 209.9,
  211.68, 213.43, 215.23, 216.99, 218.73, 220.42, 222.05, 223.79, 225.59, 227.29,
  228.84, 230.44, 232.01, 233.67, 235.48, 237.65, 239.38, 241.21, 242.91, 244.72,
  246.52, 248.21, 250.01, 251.76, 253.59, 255.35, 257.04, 258.74, 260.37, 262.05,
  263.71, 265.84, 267.71, 269.47, 271.21, 272.84, 274.66, 276.38, 278.16, 279.91,
  281.68, 283.48, 285.21, 287.49, 289.63, 291.81, 293.43, 294.99, 296.59, 298.2,
  299.79, 301.35, 302.95, 304.72, 306.62, 308.31, 309.95, 311.59, 313.33, 316.95,
  319.05, 320.85, 322.67, 324.43, 326.13, 327.76, 329.43, 331.12, 332.63, 334.44,
  336.1, 338.03, 339.82, 341.53, 343.23, 345.01, 347.16, 348.85, 350.55, 352.35,
  354.22, 356.15, 357.78, 359.39, 361, 362.63, 364.27, 365.89, 367.52, 369.12,
  370.73, 372.39, 373.95, 375.56, 377.38, 379.17, 381.03, 382.84, 384.67, 386.42,
  388.13, 389.83, 391.57, 393.16, 394.73, 396.31, 397.99, 399.94, 402.18, 404.28,
  408.6, 410.58, 412.42, 414.33, 416.16, 417.96, 419.74, 421.47, 423.18, 424.87,
  426.81, 428.61, 430.38, 432.17, 433.96, 435.48, 437.41, 439.18, 440.82, 442.45,
  444.27, 459.1, 462.87, 465.57, 467.23, 469.08, 471.2, 472.7, 474.5, 476.27,
  477.83, 479.69, 481.63, 482.51,
];
const END = 487.3;

// Starts a moment early, so that the attack of the first note is not cut off.
const LEAD = 0.03;
const startOf = (index) => (index < STARTS.length ? STARTS[index] - LEAD : END);

/** Indexes in PLAYED of the first and last bar to play for a stretch of the score. */
function stretch(start, end) {
  // Bars 2-64 are played twice. The second time leads on into the development.
  const first = PLAYED.findLastIndex((bar, i) => bar === start && PLAYED[i + end - start] === end);
  return first < 0 ? [PLAYED.lastIndexOf(start), PLAYED.lastIndexOf(end)] : [first, first + end - start];
}

/** Where bars `start`-`end` are in the recording, in seconds. */
export function rangeOf(start, end) {
  const [first, last] = stretch(start, end);
  return { from: startOf(first), to: startOf(last + 1) };
}

/** The bar heard at a time, and how much of it has been played, 0-1. */
export function barAt(time) {
  // Browsers round the time a little, so a jump can end up just before the bar.
  const index = Math.max(0, STARTS.findLastIndex((_, i) => startOf(i) <= time + 0.01));
  const share = (time - startOf(index)) / (startOf(index + 1) - startOf(index));
  return { bar: PLAYED[index], share: Math.max(0, Math.min(1, share)) };
}

/** The tempo of most bars in a stretch, in quarter notes per minute. Held notes do not count. */
export function tempoOf(start, end) {
  const [first, last] = stretch(start, end);
  const tempos = run(first, last).map((i) => 240 / (startOf(i + 1) - startOf(i))).sort((a, b) => a - b);
  return Math.round(tempos[Math.floor(tempos.length / 2)]);
}
