import { useLayoutEffect, useRef } from "react";
import { isTouchScreen, openOnTouchScreen, SCAN_TARGET } from "@/lib/touch-screen";

/** From this many boxes a form is long: Enter in one goes on to the next, and does not save. */
export const LONG_FORM_BOXES = 6;

const BOXES = [
  'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"])',
  "textarea",
  "select",
  'button[role="combobox"]',
  '[role="checkbox"]',
  '[role="switch"]',
  '[role="radio"]',
].join(",");

/** A choice of a few is one stop, as it is for Tab: at the one picked, else at the first. */
const isStop = (radio: HTMLElement) => {
  const group = radio.closest('[role="radiogroup"]');
  return (
    group === null ||
    radio ===
      (group.querySelector('[role="radio"][aria-checked="true"]') ??
        group.querySelector('[role="radio"]'))
  );
};

/** The boxes Tab stops at, in order; a select's hidden twin and what is greyed out are not. */
const boxesIn = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>(BOXES)].filter(
    (box) =>
      !box.matches(":disabled") &&
      box.getAttribute("aria-hidden") !== "true" &&
      (box.getAttribute("role") === "radio" ? isStop(box) : box.tabIndex >= 0) &&
      box.checkVisibility(),
  );

const isTick = (box: Element) =>
  ["checkbox", "radio", "switch"].includes(box.getAttribute("role") ?? "") ||
  (box instanceof HTMLInputElement && ["checkbox", "radio", "file"].includes(box.type));

/**
 * Whether Enter in a box of `root` goes on to the next one: it is long, or it has rows of boxes,
 * which stay the same to fill in with one row or ten. Ticks are quick to pass over, so they don't
 * make a form long.
 */
const isLong = (root: HTMLElement) => {
  const boxes = boxesIn(root).filter((box) => !isTick(box));
  return boxes.length >= LONG_FORM_BOXES || boxes.some((box) => box.closest("table") !== null);
};

/** The buttons the browser would press for Enter, a form's own wherever they are on the page. */
const submitsOf = (root: HTMLElement) =>
  root instanceof HTMLFormElement
    ? [...root.elements].filter(
        (el): el is HTMLButtonElement => el instanceof HTMLButtonElement && el.type === "submit",
      )
    : [];

/** Whether the browser itself does something with Enter in a box of `root`: it submits it. */
const submitsOnEnter = (root: HTMLElement) => {
  if (!(root instanceof HTMLFormElement)) return false;
  const [first] = submitsOf(root);
  if (first !== undefined) return !first.disabled;
  return boxesIn(root).filter((box) => box instanceof HTMLInputElement).length === 1;
};

/**
 * The button that saves `root`: its form's own, the last button of a dialog that has no form, or
 * the one a page marks `data-save`.
 */
const saveIn = (root: HTMLElement) =>
  submitsOf(root).at(-1) ??
  root.querySelector<HTMLButtonElement>("button[data-save]") ??
  [
    ...root.querySelectorAll<HTMLButtonElement>(
      'button[type="submit"], [data-slot$="-footer"] button[data-variant="default"]',
    ),
  ].at(-1);

const goTo = (to: HTMLElement | undefined) => {
  to?.focus();
  // As Tab does: what is typed next replaces what the box holds.
  if (to instanceof HTMLInputElement && !isTick(to)) to.select();
};

/** With the save greyed out: to what says why, else to a box still empty, else round to the first. */
const goToMissing = (root: HTMLElement, box: HTMLElement) => {
  const boxes = boxesIn(root);
  goTo(
    root.querySelector<HTMLElement>("[data-why-not]") ??
      boxes.find((b) => b !== box && b instanceof HTMLInputElement && !isTick(b) && !b.value) ??
      boxes[0],
  );
};

/** On from `box`: to the next one, and from the last to the button that saves. */
const moveOn = (root: HTMLElement, box: HTMLElement) => {
  const boxes = boxesIn(root);
  const next = boxes[boxes.indexOf(box) + 1];
  if (next !== undefined) return goTo(next);
  const save = saveIn(root);
  if (save !== undefined && !save.disabled) return goTo(save);
  goToMissing(root, box);
};

/** How long a save asked for waits for a button that is greyed out while a price is looked up. */
const READY_MS = 1500;
let stopWaiting = () => {};

/**
 * Presses the button that saves `root`. Greyed out, it may only be working something out from what
 * was typed just before (a new quantity's price): it is pressed as soon as it can be, unless
 * something else is done first. Still greyed out after that, it goes to what is missing.
 */
const pressSave = (root: HTMLElement, box: HTMLElement) => {
  stopWaiting();
  const ready = () => {
    const save = root.isConnected ? saveIn(root) : undefined;
    if (save === undefined || save.disabled) return false;
    stopWaiting();
    save.click();
    return true;
  };
  if (ready() || saveIn(root) === undefined) return;
  const changes = new MutationObserver(ready);
  const onAnythingElse = (event: Event) => {
    if (!event.isTrusted) return;
    if (
      event instanceof globalThis.KeyboardEvent &&
      (event.repeat || ["Control", "Meta", "Shift", "Alt"].includes(event.key))
    )
      return;
    stopWaiting();
  };
  const kinds = ["keydown", "pointerdown", "input"] as const;
  const giveUp = setTimeout(() => {
    stopWaiting();
    if (root.isConnected) goToMissing(root, box);
  }, READY_MS);
  stopWaiting = () => {
    stopWaiting = () => {};
    clearTimeout(giveUp);
    changes.disconnect();
    for (const kind of kinds) window.removeEventListener(kind, onAnythingElse, true);
  };
  // The whole page: a form's button may be outside it.
  changes.observe(document.body, {
    subtree: true,
    childList: true,
    attributeFilter: ["disabled"],
  });
  for (const kind of kinds) window.addEventListener(kind, onAnythingElse, true);
};

const CONTENT = '[data-slot="dialog-content"], [data-slot="sheet-content"]';
/** A drop-down's own button, which Enter opens. */
const DROP_DOWN = 'button[role="combobox"], button[aria-haspopup="listbox"]';
/** The form `box` is in: its `<form>`, else the dialog or page part that is one without. */
const formOf = (box: HTMLElement) =>
  box.closest<HTMLElement>("form") ?? box.closest<HTMLElement>(`${CONTENT}, [data-form]`);

/**
 * Enter in a box, in any form: a short one (a name and a code) saves, as the browser does it. Where
 * it would save a long form half filled, or do nothing (the save button is greyed out, or there is no
 * `<form>`), it goes on to the next box, as Tab does, and from the last to the button that saves,
 * where Enter presses it. Ctrl+Enter (⌘+Enter) saves from every box (`pressSave`). A
 * note of several lines, an open list and a box that searches keep their own Enter.
 */
const onEnter = (event: KeyboardEvent) => {
  const box = event.target;
  if (event.key !== "Enter" || event.isComposing || !(box instanceof HTMLElement)) return;
  const root = formOf(box);
  if (root === null) return;
  const plain =
    box.matches("select") ||
    (box instanceof HTMLInputElement && !["submit", "button", "image", "reset"].includes(box.type));
  // A tick refuses Enter; anything else that has used it is left alone.
  if (event.defaultPrevented && !isTick(box)) return;
  if (event.ctrlKey || event.metaKey) {
    if (!plain && !isTick(box) && !(box instanceof HTMLTextAreaElement)) return;
    event.preventDefault();
    if (!event.repeat) pressSave(root, box);
    return;
  }
  // A scan's own: it looks up what was scanned, and the next one is scanned over it.
  if (box.matches(SCAN_TARGET)) return;
  // Held down, it stops at the next box, and never runs on into the button that saves.
  if (event.repeat && box === saveIn(root)) return event.preventDefault();
  const ticks = isTick(box) && box.getAttribute("role") !== "switch";
  if (!plain && !ticks) return;
  const refused = ticks && !(box instanceof HTMLInputElement);
  if (!refused && !isLong(root) && submitsOnEnter(root)) return;
  event.preventDefault();
  if (event.repeat) return;
  // A list open under the box, or a search, has nothing to pick yet.
  if (plain && (box.getAttribute("aria-expanded") === "true" || box.type === "search")) return;
  moveOn(root, box);
};

/** What is pressed to pick from an open list. */
const LISTS = '[role="option"], [role="listbox"], [cmdk-root]';

/**
 * After a pick from a drop-down, Enter goes on instead of opening it again: the list gives the
 * focus back to the button it opened from. The arrows, Space and a click still open it, and so does
 * Enter once the button has been left.
 */
const watchPicks = (page: Window) => {
  let picking = false;
  let picked: Element | null = null;
  page.addEventListener(
    "keydown",
    (event) => {
      const at = event.target;
      if (!(at instanceof HTMLElement)) return;
      // Here, before the drop-down opens for it.
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && at.matches(DROP_DOWN)) {
        const root = formOf(at);
        if (root === null || saveIn(root) === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) pressSave(root, at);
        return;
      }
      if (event.key === "Enter" && at === picked && !event.ctrlKey && !event.metaKey) {
        const root = formOf(at);
        if (root === null) return;
        event.preventDefault();
        event.stopPropagation();
        // The Enter that picked, still held down.
        if (!event.repeat) moveOn(root, at);
        return;
      }
      if (!["Shift", "Control", "Alt", "Meta"].includes(event.key)) picked = null;
      picking = ["Enter", " ", "Tab"].includes(event.key) && at.closest(LISTS) !== null;
    },
    true,
  );
  // A pick with the mouse ends with its click, or with the button let go in a list that closes then.
  for (const kind of ["pointerdown", "pointerup", "click"]) {
    page.addEventListener(
      kind,
      (event) => {
        const at = event.target;
        if (!(at instanceof Element)) return;
        if (at.closest('[role="option"]') !== null) picking = true;
        else if (kind === "pointerdown") {
          picking = false;
          picked = null;
        }
      },
      true,
    );
  }
  page.addEventListener(
    "focusin",
    (event) => {
      const at = event.target;
      picked = picking && at instanceof Element && at.matches(DROP_DOWN) ? at : null;
      if (picked !== null) picking = false;
    },
    true,
  );
};

/** Gives every form on the page its Enter. On the window, so it comes after the screen's own. */
export const watchEnter = (page: Window) => {
  page.addEventListener("keydown", onEnter);
  watchPicks(page);
};

/** Not where a dialog opens: a "?" and the corner × do nothing for who came to fill it in. */
const ASIDE = '[data-slot="help-tip"], [data-corner-close]';

/**
 * Where the focus goes in a dialog or sheet that has just opened, for Radix's `onOpenAutoFocus`:
 * the first box of one that saves something; else the first button that does something. One that
 * is still fetching what it shows gets it once its boxes are there, unless it has been used by then.
 * A box with `autoFocus` has it already, and Radix doesn't ask.
 */
export const openAtFirstBox = (event: Event) => {
  const content = event.currentTarget;
  if (event.defaultPrevented || !(content instanceof HTMLElement)) return;
  const first = () => (saveIn(content) === undefined ? undefined : boxesIn(content)[0]);
  const box = isTouchScreen() ? undefined : first();
  if (box !== undefined) {
    event.preventDefault();
    return goTo(box);
  }
  const buttons = [...content.querySelectorAll<HTMLElement>("button")].filter(
    (button) => !button.matches(":disabled") && button.tabIndex >= 0 && button.checkVisibility(),
  );
  if (isTouchScreen()) {
    event.preventDefault();
    // One that saves may still be fetching its boxes.
    const typing = saveIn(content) !== undefined || boxesIn(content).some((b) => !isTick(b));
    return openOnTouchScreen(
      content,
      typing,
      buttons.filter((b) => !b.matches(ASIDE) && !isTick(b)),
    );
  }
  const button = buttons.find((b) => !b.matches(ASIDE));
  if (button !== undefined) {
    if (buttons[0]?.matches(ASIDE)) {
      event.preventDefault();
      button.focus();
    }
    return;
  }
  const late = new MutationObserver(() => {
    const at = document.activeElement;
    const unused = at === content || (at !== null && content.contains(at) && at.matches(ASIDE));
    if (!content.isConnected || !unused) return late.disconnect();
    const now = first();
    if (now === undefined) return;
    late.disconnect();
    goTo(now);
  });
  late.observe(content, { childList: true, subtree: true });
};

const isBox = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest(
    "input, textarea, select, [contenteditable=true], [role=combobox], [role=checkbox], [role=switch], [role=radio]",
  ) !== null;

/**
 * Holds every box under `root` as it is until the function it gives back is called: what is typed
 * while a save is under way would show and not be kept. The focus stays where it is, so a save
 * that is refused is carried on from the same box.
 */
export const holdBoxes = (root: HTMLElement): (() => void) => {
  const stop = (event: Event) => {
    if (!isBox(event.target)) return;
    // What is scanned meanwhile waits its turn (`useScans`).
    if (event.target instanceof Element && event.target.matches(SCAN_TARGET)) return;
    if (event instanceof globalThis.KeyboardEvent && ["Tab", "Escape"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const kinds = ["beforeinput", "keydown", "pointerdown", "click"] as const;
  for (const kind of kinds) root.addEventListener(kind, stop, true);
  holds.set(root, (holds.get(root) ?? 0) + 1);
  root.setAttribute("data-saving", "");
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    for (const kind of kinds) root.removeEventListener(kind, stop, true);
    const left = (holds.get(root) ?? 1) - 1;
    holds.set(root, left);
    if (left === 0) root.removeAttribute("data-saving");
  };
};
/** How many hold each form now: its own screen may, besides the save itself (`holdForSave`). */
const holds = new WeakMap<HTMLElement, number>();

/**
 * What a save pressed with `button` takes its values from: its form, else the dialog it is in. Not
 * a form marked `data-next-at-once`, which empties its boxes at the press for the next entry.
 */
export const savedWith = (button: Element): HTMLElement | null => {
  const root =
    (button instanceof HTMLButtonElement ? button.form : null) ??
    button.closest<HTMLElement>(`${CONTENT}, [data-form]`);
  return root?.hasAttribute("data-next-at-once") ? null : root;
};

/**
 * For a form that is a page of its own and has no `<form>`, or asks or uploads before it saves: goes
 * on what holds its boxes, which stay as they are while `saving`.
 */
export function useLongForm<E extends HTMLElement = HTMLFormElement>(saving: boolean) {
  const ref = useRef<E>(null);
  useLayoutEffect(() => (saving && ref.current ? holdBoxes(ref.current) : undefined), [saving]);
  return { ref, "data-form": "" };
}
