import type { RlOneRpcs } from "@rl-one/domain";
import type { Rpc, RpcGroup } from "effect/rpc";
import { holdBoxes, savedWith } from "@/lib/long-form";
import { sayStopped, unreadIn } from "@/lib/unread-number";

/**
 * Keeps any button from saving around a date or number box that can't be read, whatever the
 * button looks like and whoever wrote it. What a button does can't be told from the button (an
 * outline one may save, print or open a dialog), so the check is where every save passes: the
 * RPC client (`rpc-client.ts`) asks `stopSave` before it sends one. Main buttons ask sooner, before
 * they do anything (`Button`).
 *
 * Only a save sent at the press is stopped. One that follows typing, leaving a box or a drag goes:
 * it saves another box than the one being typed in. So does one a screen sends by itself, a moment
 * after a change (the daily tasks): nobody is waiting for it, and the change would be lost.
 */

type Tag =
  RpcGroup.Rpcs<typeof RlOneRpcs> extends infer R ? (R extends Rpc.Any ? R["_tag"] : never) : never;

/** What takes something away, or back: nothing typed goes with it. */
const TAKES_AWAY =
  /^(?:delete|remove|discard|cancel|void|revoke|withdraw|dismiss|restore|undo|takeBack|retire|clear|unlink|unlock|unmark|unplan|unsubscribe)[A-Z]/;
/** These have that name but save the dates typed beside them. */
const WITH_DATES: ReadonlySet<string> = new Set<Tag>(["clearCalendarDays"]);
/** What is a person's own, or notes that something was printed: nothing typed goes with these. */
const ASIDE: ReadonlySet<string> = new Set<Tag>([
  "archiveSpec",
  "checkQuickBooksConnection",
  "markDraftDespatchPrinted",
  "markJobSheetPrinted",
  "markJobSheetsPrinted",
  "markNotificationsRead",
  "markPurchaseOrdersPrinted",
  "referenceCodeUses",
  "sendTestPush",
  "setCompactView",
  "setMyDashboard",
  "setRecordWatch",
  "setStaffPreferences",
  "subscribePush",
]);

/** Whether a save may hold what is typed in the boxes beside the button that starts it. */
export const savesWhatIsTyped = (tag: string): boolean =>
  !ASIDE.has(tag) && (WITH_DATES.has(tag) || !TAKES_AWAY.test(tag));

/**
 * The button pressed last, the boxes beside it that couldn't be read when it was, and the forms it
 * saves.
 */
interface Press {
  readonly button: Element;
  /** The window it was pressed in, or the one that asked about it. */
  readonly window: Element | null;
  readonly boxes: ReadonlyArray<HTMLInputElement>;
  readonly forms: ReadonlyArray<HTMLElement>;
}
let pressed: Press | null = null;
/** Whether what is saved now, that button saves: until something else is done, or a moment on. */
let current = false;
/** The moment. A screen that saves by itself waits longer than this. */
const PRESS_MS = 150;
let ending: ReturnType<typeof setTimeout> | undefined;
/** Lookups the button is waiting for before it saves. */
let asking = 0;
const endSoon = () => {
  clearTimeout(ending);
  ending = setTimeout(() => {
    if (asking === 0) current = false;
  }, PRESS_MS);
};

const onPress = (event: Event) => {
  const button = event.target instanceof Element ? event.target.closest("button") : null;
  // A tick box, a tab and a choice in a list are buttons too, and save only themselves.
  if (button === null || (button.getAttribute("role") ?? "button") !== "button") return;
  const dialog = button.closest('[role="dialog"], [role="alertdialog"]');
  // One outside both (the sidebar, Undo in a message) saves nothing typed on the page.
  const area = dialog ?? button.closest("main");
  const own = area === null ? [] : unreadIn(area, button);
  // A question asked about a save answers for the boxes of the button that asked it.
  const asked = dialog?.getAttribute("role") === "alertdialog" ? pressed : null;
  const form = savedWith(button);
  pressed = {
    button,
    window: asked?.window ?? dialog,
    boxes: [...own, ...(asked?.boxes ?? [])],
    forms: [...(form === null ? [] : [form]), ...(asked?.forms ?? [])],
  };
  current = true;
  asking = 0;
  endSoon();
};
const onAnythingElse = (event: Event) => {
  // Not what the page does by itself, such as putting a date in its box.
  if (event.isTrusted) current = false;
};

/** Notes which button is pressed, ahead of the screen's own handlers. */
export const watchPresses = (page: Document) => {
  page.addEventListener("click", onPress, true);
  for (const type of ["pointerdown", "keydown", "input"]) {
    page.addEventListener(type, onAnythingElse, true);
  }
};

/** Who else is editing is asked beside what a button does, not for it. */
const BESIDE: ReadonlySet<string> = new Set<Tag>(["listPageEditors", "setPageEditing"]);

/**
 * Told of each lookup sent: a button that looks something up first (where a step would land) saves
 * once it is answered, and that is still its save. Gives what to call then.
 */
export const noteLookup = (tag: string): (() => void) => {
  const by = pressed;
  if (!current || BESIDE.has(tag)) return () => {};
  asking += 1;
  return () => {
    if (pressed !== by) return;
    asking -= 1;
    endSoon();
  };
};

/** How a save that was not sent fails; `describeError` gives its message. */
export const BOX_UNREAD = "BoxUnread";
export interface BoxUnread {
  readonly _tag: typeof BOX_UNREAD;
  readonly message: string;
}

/**
 * Asked before `tag` is sent: when the button that started it was pressed beside a box that can't
 * be read, goes to that box, says why, and gives the failure to answer the screen with.
 */
export const stopSave = (tag: string): BoxUnread | null => {
  if (!current || pressed === null || !savesWhatIsTyped(tag)) return null;
  const box = pressed.boxes.find((b) => b.isConnected && b.dataset.unread !== undefined);
  if (box === undefined) return null;
  return {
    _tag: BOX_UNREAD,
    message: sayStopped(box, box.dataset.unread ?? "", pressed.button),
  };
};

/** The saves under way: the press each began with, its calls not answered yet, its forms' release. */
interface Saving {
  readonly by: Press;
  calls: number;
  letGo: ReadonlyArray<() => void>;
}
const saving: Array<Saving> = [];
/** How long after one answer the next call of the same save may be sent: an order, then its files. */
const NEXT_CALL_MS = 60;

/** The save a call sent now is part of: the button's just pressed, else the last still under way. */
const savingNow = (): Saving | undefined => {
  if (!current || pressed === null || pressed.forms.length === 0) return saving.at(-1);
  const by = pressed;
  const begun = saving.find((save) => save.by === by);
  if (begun !== undefined) return begun;
  const save: Saving = { by, calls: 0, letGo: [] };
  saving.push(save);
  return save;
};

/**
 * Told of each save sent: while it is under way, no box of the form whose button sent it takes
 * typing, which would show and not be saved (`holdBoxes`). So every dialog and form has it without
 * asking for it. Gives what to call once it is answered.
 *
 * The boxes are let go at the answer, before the screen shows it: a refusal is there to be put
 * right, and what is typed as it appears counts. The next call of the same save holds them again.
 */
export const holdForSave = (tag: string): (() => void) => {
  const save = savesWhatIsTyped(tag) ? savingNow() : undefined;
  if (save === undefined) return () => {};
  if (save.calls === 0) save.letGo = save.by.forms.map(holdBoxes);
  save.calls += 1;
  return () => {
    save.calls -= 1;
    if (save.calls > 0) return;
    for (const letGo of save.letGo) letGo();
    setTimeout(() => {
      const at = saving.indexOf(save);
      if (save.calls === 0 && at >= 0) saving.splice(at, 1);
    }, NEXT_CALL_MS);
  };
};

/** Whether a save is a person's own, or the page's: nobody waits to hear how it went. */
export const isAside = (tag: string): boolean =>
  (ASIDE.has(tag) && tag !== ("archiveSpec" satisfies Tag)) || BESIDE.has(tag);

/**
 * Told of each save sent: gives whether the window or form it was pressed in has gone since, and
 * with it the place its answer would show.
 */
export const watchFormOf = (): (() => boolean) => {
  if (!current || pressed === null) return () => false;
  const places = [...pressed.forms, ...(pressed.window === null ? [] : [pressed.window])];
  return () => places.some((at) => !at.isConnected || at.getAttribute("data-state") === "closed");
};

let leaving = 0;
const askToStay = (event: BeforeUnloadEvent) => event.preventDefault();

/**
 * Told of each save a button sent: closing or reloading the tab before it is answered asks first.
 * The server finishes what it has begun (`finishOnceBegun`), but a refusal would be seen by nobody.
 * Gives what to call once it is answered.
 */
export const holdPageForSave = (tag: string): (() => void) => {
  if (!current || ASIDE.has(tag) || BESIDE.has(tag)) return () => {};
  if (leaving === 0) window.addEventListener("beforeunload", askToStay);
  leaving += 1;
  return () => {
    leaving -= 1;
    if (leaving === 0) window.removeEventListener("beforeunload", askToStay);
  };
};
