/** At most this many digits in a number typed on the keypad: enough for a job number. */
const MAX_DIGITS = 9;

/** A digit, or one of the two keys that take away. */
export type KeypadKey = `${number}` | "delete" | "clear";

/** What a box shows, and what is marked in it; `start` and `end` are the same at a cursor. */
export interface BoxText {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

/**
 * The box once a key of the tablet's own keypad is pressed, and where the cursor is then: what the
 * same key of a keyboard does, over what is marked or at the cursor. A number has no leading zeros
 * and at most nine digits here, and a digit starts over what was no number.
 */
export const afterKey = (
  { text, start, end }: BoxText,
  key: KeypadKey,
): { readonly text: string; readonly at: number } => {
  if (key === "clear") return { text: "", at: 0 };
  // "1,250", from a keyboard, is a number all the same.
  const plain = (part: string) => part.replaceAll(/[, ]/g, "");
  const numeric = /^\d*$/.test(plain(text));
  const before = numeric ? plain(text.slice(0, start)) : text.slice(0, start);
  const after = numeric ? plain(text.slice(end)) : text.slice(end);
  if (key === "delete") {
    const left = start === end ? before.slice(0, -1) : before;
    return { text: left + after, at: left.length };
  }
  if (!/^\d*$/.test(before + after)) return { text: key, at: 1 };
  const all = before + key + after;
  const typed = all.replace(/^0+(?=\d)/, "");
  if (typed.length > MAX_DIGITS) return { text: before + after, at: before.length };
  return { text: typed, at: Math.max(0, before.length + 1 - (all.length - typed.length)) };
};
