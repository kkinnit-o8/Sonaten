// The dialog and the short messages at the bottom of the screen.

import { $, html, icons } from './dom.js';

const dialog = $('#dialog');
const box = $('#toast');

let hideTimer;
function hideToast() {
  // Someone using the keyboard may be on their way to the button.
  if (box.contains(document.activeElement)) { hideTimer = setTimeout(hideToast, 2000); return; }
  box.hidden = true;
}

/** Shows a short message, with an optional action. */
export function toast(message, { action, onAction = () => {}, stay = false, focus = false } = {}) {
  clearTimeout(hideTimer);
  // Everything outside an open dialog is out of reach, so show the message inside it.
  const home = dialog.open ? dialog : document.body;
  if (box.parentNode !== home) home.append(box);
  box.innerHTML = html`<span>${message}</span>${action && html`<button type="button">${action}</button>`}`;
  if (action) {
    $('button', box).onclick = () => { box.hidden = true; onAction(); };
  }
  box.hidden = false;
  if (action && focus) $('button', box).focus();
  if (!stay) hideTimer = setTimeout(hideToast, action ? 8000 : 4000);
}

let onDialogClose = null;

function tidyDialog() {
  const cleanUp = onDialogClose;
  onDialogClose = null;
  cleanUp?.();
  if (box.parentNode === dialog) document.body.append(box);
  dialog.replaceChildren();
}

// The event arrives a moment late, when a second dialog may already have opened.
dialog.addEventListener('close', () => { if (!dialog.open) tidyDialog(); });

export function closeDialog() {
  if (dialog.open) dialog.close();
}

export function openDialog(content, title, onClose = null) {
  closeDialog();
  tidyDialog();
  dialog.innerHTML = html`<header><h2 id="dialog-title">${title}</h2>
    <button class="icon-button" type="button" data-close aria-label="Close">${icons.close}</button></header>${content}`;
  onDialogClose = onClose;
  dialog.showModal();
}

dialog.addEventListener('click', (event) => { if (event.target.closest('[data-close]')) closeDialog(); });

/** Opens a dialog that nobody asked for just now, without pushing away the one in use. */
export function whenDialogIsFree(open) {
  if (!dialog.open) open();
  else dialog.addEventListener('close', () => whenDialogIsFree(open), { once: true });
}

export function confirmDialog({ title, text, action, onConfirm, calm = false }) {
  openDialog(html`<p>${text}</p><div class="actions">
    <button class="button ${calm ? 'primary' : 'danger'}" type="button" id="confirm">${action}</button>
    <button class="button" type="button" data-close>Cancel</button></div>`, title);
  $('#confirm').onclick = () => { closeDialog(); onConfirm(); };
}
