// Small helpers for building pages from template strings.

class Markup {
  constructor(text) { this.text = text; }
  toString() { return this.text; }
}

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

const render = (value) => {
  if (value == null || value === false) return '';
  if (value instanceof Markup) return value.text;
  if (Array.isArray(value)) return value.map(render).join('');
  return String(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);
};

/** Template tag: every value is escaped unless it is html`` itself. */
export const html = (strings, ...values) =>
  new Markup(strings.reduce((out, text, i) => out + render(values[i - 1]) + text));

export const $ = (selector, root = document) => root.querySelector(selector);

const icon = (body) => html`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${new Markup(body)}</svg>`;
const line = (d) => icon(`<path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`);

export const icons = {
  back: line('M15 5l-7 7 7 7'),
  close: line('M6 6l12 12M18 6L6 18'),
  plus: line('M12 5v14M5 12h14'),
  play: icon('<path d="M8 5.5v13l11-6.5z" fill="currentColor"/>'),
  film: line('M4 6h11v12H4zM15 10.5l5-3v9l-5-3'),
  note: html`<svg class="note" viewBox="0 0 10 20" role="img" aria-label="quarter note"><ellipse cx="4" cy="16.4" rx="3.7" ry="2.7" transform="rotate(-20 4 16.4)" fill="currentColor"/><path d="M7.2 15.6V1" stroke="currentColor" stroke-width="1.3"/></svg>`,
};

let toastTimer;
/** Shows a short message at the bottom of the screen, with an optional action. */
export function toast(message, { action, onAction, stay = false } = {}) {
  const box = $('#toast');
  clearTimeout(toastTimer);
  box.innerHTML = html`<span>${message}</span>${action && html`<button type="button">${action}</button>`}`;
  if (action) $('button', box).onclick = () => { box.hidden = true; onAction(); };
  box.hidden = false;
  if (!stay) toastTimer = setTimeout(() => { box.hidden = true; }, action ? 8000 : 4000);
}
