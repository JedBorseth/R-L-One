/**
 * The boxes on the page holding something they can't read as a number (`Input` marks them), and
 * the check a main button makes before it acts, so nothing is saved around one.
 */

/** Sent to such a box to make it say what is wrong. */
export const SHOW_UNREAD = "rl-show-unread";

/**
 * Whether a number box beside `button` (in its dialog, else on its page) can't be read. If so the
 * box is entered and says why, and the button should do nothing.
 */
export const stopForUnread = (button: Element): boolean => {
  const area =
    button.closest('[role="dialog"], [role="alertdialog"]') ??
    button.closest("main") ??
    button.ownerDocument.body;
  const box = [...area.querySelectorAll<HTMLInputElement>("input[data-unread]")].find(
    (input) => input.offsetParent !== null,
  );
  if (box === undefined) return false;
  box.focus();
  box.dispatchEvent(new Event(SHOW_UNREAD));
  return true;
};
