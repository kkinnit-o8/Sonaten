// The two drawings in the app: the outline of the music, and tempo over time.

import { HIGH, LOW } from './score.js';
import { fillRuns, formatDay } from './model.js';
import { $, html } from './dom.js';

const TOP = Math.max(...HIGH);
const SPAN = TOP - Math.min(...LOW);

/**
 * Draws bars `from`-`to` as a skyline: each bar spans its lowest to its highest
 * note. The lit share of each part equals how close that part is to tempo.
 * A single part is drawn large enough to show each bar on its own. While the
 * recording plays, js/listen.js moves the playhead over it.
 */
export function contour(bars, from = 1, to = bars.length) {
  const cells = fillRuns(bars.slice(from - 1, to));
  const whole = cells.length > 100;
  const gap = whole ? 0.7 : 0.08;
  let unlit = '';
  let lit = '';
  cells.forEach(({ fill, first }, i) => {
    const bar = from - 1 + i;
    const y = ((TOP - HIGH[bar]) / SPAN) * 100;
    const height = Math.max(4, ((HIGH[bar] - LOW[bar]) / SPAN) * 100);
    const left = i + (i && (first || !whole) ? gap : 0);
    const width = i + 1 - left;
    const rect = (x, w) => `M${x.toFixed(3)} ${y.toFixed(1)}h${w.toFixed(3)}v${height.toFixed(1)}h${(-w).toFixed(3)}z`;
    if (fill > 0) lit += rect(left, width * fill);
    if (fill < 1) unlit += rect(left + width * fill, width * (1 - fill));
  });
  return html`<div class="music"><svg class="contour" viewBox="0 0 ${cells.length} 100" preserveAspectRatio="none" aria-hidden="true">
    <path class="unlit" d="${unlit}"/><path class="lit" d="${lit}"/></svg><i class="playhead" data-from="${from}" data-to="${to}" hidden></i></div>`;
}

/** Tempo per day as a line, with the target as a fixed reference. */
export function drawTempoChart(box, points, target) {
  const width = box.clientWidth;
  if (!width) return;
  const height = 190;
  const pad = { top: 22, right: 14, bottom: 26, left: 34 };
  const values = points.map((p) => p.bpm);
  const step = 20;
  const low = Math.max(0, Math.floor((Math.min(...values, target) - 6) / step) * step);
  const high = Math.max(target, ...values) + 6;
  const start = Date.parse(points[0].date);
  const days = Math.max(1, Date.parse(points.at(-1).date) - start);
  const x = (day) => pad.left + ((Date.parse(day) - start) / days) * (width - pad.left - pad.right);
  const y = (bpm) => pad.top + ((high - bpm) / (high - low)) * (height - pad.top - pad.bottom);
  const ticks = [];
  const every = (high - low) / step > 5 ? step * 2 : step;
  for (let t = low; t <= high; t += every) if (Math.abs(y(t) - y(target)) > 12) ticks.push(t);
  const spots = points.map((p) => ({ ...p, x: x(p.date), y: y(p.bpm) }));
  const sparse = spots.length <= 24;
  // The number sits on the axis, clear of the line. The word is left out if the first points are in its way.
  const roomForWord = spots.every((s) => s.x > pad.left + 60 || s.y > y(target) + 8 || s.y < y(target) - 26);

  box.innerHTML = html`<svg width="${width}" height="${height}" role="img"
      aria-label="Tempo from ${points[0].bpm} bpm on ${formatDay(points[0].date)} to ${points.at(-1).bpm} bpm on ${formatDay(points.at(-1).date)}. Every entry is listed below.">
    ${ticks.map((t) => html`<line class="grid" x1="${pad.left}" x2="${width - pad.right}" y1="${y(t)}" y2="${y(t)}"/>
      <text x="${pad.left - 8}" y="${y(t) + 4}" text-anchor="end">${t}</text>`)}
    <line class="target" x1="${pad.left}" x2="${width - pad.right}" y1="${y(target)}" y2="${y(target)}"/>
    <text class="target-label" x="${pad.left - 8}" y="${y(target) + 4}" text-anchor="end">${target}</text>
    ${roomForWord && html`<text class="target-label" x="${pad.left}" y="${y(target) - 7}">Target</text>`}
    <polyline class="line" points="${spots.map((s) => `${s.x},${s.y}`).join(' ')}"/>
    ${sparse && spots.map((s) => html`<circle class="dot" cx="${s.x}" cy="${s.y}" r="4.5"/>`)}
    <circle class="dot picked" r="6" visibility="hidden"/>
    <text x="${pad.left}" y="${height - 6}">${formatDay(points[0].date)}</text>
    <text x="${width - pad.right}" y="${height - 6}" text-anchor="end">${formatDay(points.at(-1).date)}</text>
  </svg><output class="tip" hidden></output>`;

  const tip = $('.tip', box);
  const picked = $('.picked', box);
  const show = (event) => {
    const at = event.clientX - box.getBoundingClientRect().left;
    const spot = spots.reduce((a, b) => (Math.abs(b.x - at) < Math.abs(a.x - at) ? b : a));
    picked.setAttribute('cx', spot.x);
    picked.setAttribute('cy', spot.y);
    picked.setAttribute('visibility', 'visible');
    tip.textContent = `${spot.bpm} bpm, ${formatDay(spot.date)}`;
    tip.hidden = false;
    tip.style.left = `${Math.max(0, Math.min(width - tip.offsetWidth, spot.x - tip.offsetWidth / 2))}px`;
    tip.style.top = `${spot.y > 50 ? spot.y - 40 : spot.y + 14}px`;
  };
  const hide = () => { tip.hidden = true; picked.setAttribute('visibility', 'hidden'); };
  box.onpointerdown = show;
  box.onpointermove = show;
  // A finger covers the value while it is down, so on touch screens it stays after lifting.
  box.onpointerleave = (event) => { if (event.pointerType === 'mouse') hide(); };
}
