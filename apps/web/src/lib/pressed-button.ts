import type { RlOneRpcs } from "@rl-one/domain";
import type { Rpc, RpcGroup } from "effect/rpc";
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

/** The button pressed last, and the boxes beside it that couldn't be read when it was. */
let pressed: { readonly button: Element; readonly boxes: ReadonlyArray<HTMLInputElement> } | null =
  null;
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
  const asked = dialog?.getAttribute("role") === "alertdialog" ? (pressed?.boxes ?? []) : [];
  pressed = { button, boxes: [...own, ...asked] };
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
