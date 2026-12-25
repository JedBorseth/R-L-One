import { isSavedOnce } from "@rl-one/domain";

/**
 * The keys of saves that have had no answer (docs/saves-once.md). Pressing the button again
 * sends the same call, so it goes under the same key and the server answers it from the first
 * one instead of saving twice. Once a save is answered its key is forgotten, so doing the same
 * thing again on purpose saves again.
 */
const unanswered = new Map<string, { readonly key: string; readonly at: number }>();

/** After this long the same call is taken for a new one. */
const RETRY_MS = 60 * 60_000;

/** The key for a call that must save once, or undefined for one that needs none. */
export const saveKeyFor = (tag: string, call: string | undefined): string | undefined => {
  if (call === undefined || !isSavedOnce(tag)) return undefined;
  const now = Date.now();
  for (const [other, { at }] of unanswered) if (now - at > RETRY_MS) unanswered.delete(other);
  const waiting = unanswered.get(call);
  if (waiting) return waiting.key;
  const key = crypto.randomUUID();
  unanswered.set(call, { key, at: now });
  return key;
};

/** The save was answered: the next one like it is a new one. */
export const saveAnswered = (call: string | undefined): void => {
  if (call !== undefined) unanswered.delete(call);
};
