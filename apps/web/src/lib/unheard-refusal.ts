import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import { toast } from "sonner";
import { describeCause, isAlreadyCancelled } from "@/lib/errors";
import { isAside, watchFormOf } from "@/lib/pressed-button";
import { notSaved, type SaveName, saveName } from "@/lib/save-names";

/**
 * Says a save was refused when nobody would hear it: its screen was left, or its window closed,
 * before the answer came. Whoever pressed Save and went on believes it is saved. The message names
 * the record, since the page it was on is gone, and stays until it is dismissed. Every save passes
 * here (`rpc-client.ts`), so a screen needs nothing of its own.
 */

/** How long a screen has to say itself that its save was refused. */
const SAYS_SOON_MS = 150;

const tagOf = (error: unknown) =>
  typeof error === "object" && error !== null && "_tag" in error ? String(error._tag) : "";

/** The errors of whoever is being listened to: a screen that is gone may still send its message. */
const listening = new Set<{
  readonly name: SaveName;
  readonly why: string;
  held: Array<() => void>;
}>();
const sayError = toast.error;
toast.error = (message, data) => {
  const says = [message, data?.description].filter((text) => typeof text === "string").join(" ");
  for (const { name, why, held } of listening) {
    if (!says.includes(why) && !says.toLowerCase().includes(name.what.toLowerCase())) continue;
    held.push(() => sayError(message, data));
    return `${message}`;
  }
  return sayError(message, data);
};

/** What the screen itself says in words by a form (`Refusal`, and every other note of a failure). */
const notesShown = () =>
  new Set(
    [...document.querySelectorAll('[role="alert"]')].filter((note) => note.checkVisibility()),
  );

const pageName = () => document.title.split(" · ")[0] ?? "";

/** The last save sent of each kind for each record: an older one's answer no longer matters. */
const latest = new Map<string, number>();
let count = 0;

/** What says which record a save is for, in what is sent: its number, its code or its key. */
const IDENTIFIES = /^id$|(?:Id|No|Code)s?$|^code$/;
const recordOf = (sent: unknown) =>
  typeof sent === "object" && sent !== null
    ? JSON.stringify(Object.entries(sent).filter(([key]) => IDENTIFIES.test(key)))
    : "";

/** What to tell of a save once it is under way. */
export interface SaveHeard {
  /** Its screen no longer waits for it. */
  readonly left: () => void;
  readonly answered: (exit: Exit.Exit<unknown, unknown>) => void;
}

const NOBODY: SaveHeard = { left: () => {}, answered: () => {} };

/** Told of each save sent, and then of its answer. `silent` is a failure that is no answer. */
export const watchSave = (
  tag: string,
  sent: unknown,
  silent: (cause: Cause.Cause<unknown>) => boolean,
): SaveHeard => {
  if (typeof document === "undefined" || isAside(tag)) return NOBODY;
  const name = saveName(tag, sent, pageName());
  const which = `${tag} ${recordOf(sent)}`;
  const turn = ++count;
  latest.set(which, turn);
  const from = window.location.pathname;
  const formGone = watchFormOf();
  let left = false;
  const wentOn = () => left || window.location.pathname !== from;
  return {
    left: () => {
      left = true;
    },
    answered: (exit) => {
      const superseded = latest.get(which) !== turn;
      if (!superseded) latest.delete(which);
      if (superseded || Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)) return;
      // Asked wherever they are, and answered no: they know.
      if (tagOf(Cause.squash(exit.cause)) === "NeedsConfirming") return;
      if (!wentOn() && !formGone()) return;
      const why = describeCause(exit.cause);
      const before = notesShown();
      const mine = { name, why, held: [] as Array<() => void> };
      listening.add(mine);
      setTimeout(() => {
        listening.delete(mine);
        // Only the window is gone: the page behind it may have said it, where it stays.
        if (!wentOn() && [...notesShown()].some((note) => !before.has(note))) {
          for (const say of mine.held) say();
          return;
        }
        if (/^cancel[A-Z]/.test(tag) && isAlreadyCancelled(Cause.squash(exit.cause))) {
          toast(`${name.what} ${name.many ? "are" : "is"} already cancelled`);
          return;
        }
        const sure = !silent(exit.cause);
        sayError(notSaved(name, sure), {
          id: `unheard ${which}`,
          description: sure
            ? why
            : "RL One didn't get an answer. Look at it before doing it again.",
          duration: Number.POSITIVE_INFINITY,
          closeButton: true,
        });
      }, SAYS_SOON_MS);
    },
  };
};
