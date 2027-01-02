import { useEffect, useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { typeInto } from "@/components/ui/plain-input";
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
 * make a form long. One marked `data-long` says it of itself.
 */
const isLong = (root: HTMLElement) => {
  if (root.dataset.long !== undefined) return true;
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

/** Words a drop-down shows while nothing is picked in it. */
const UNPICKED = /^(?:choose|pick|select)\b/i;

/** Whether nothing is in `box` yet: nothing typed, or nothing picked from its list. */
const isEmpty = (box: HTMLElement) => {
  if (isTick(box) || box.matches(SCAN_TARGET)) return false;
  if (box instanceof HTMLInputElement) {
    return box.type !== "search" && !box.readOnly && box.value.trim() === "";
  }
  if (box instanceof HTMLTextAreaElement) return !box.readOnly && box.value.trim() === "";
  if (box instanceof HTMLSelectElement) return box.value === "";
  return box.hasAttribute("data-placeholder") || UNPICKED.test(box.textContent?.trim() ?? "");
};

/**
 * A drop-down that adds what is picked to a list beside it and is empty again ("Add an upgrade").
 * Its first choice is a real one, so somebody going through the form with Enter would add it: Enter
 * passes it by while it is closed. The arrows, Space and a click open it.
 */
const ADDS = "[data-adds]";

/** Whether `box` says it can be left empty: `data-optional`, or the word in its label or itself. */
const isOptional = (box: HTMLElement) =>
  box.closest(`[data-optional], ${ADDS}`) !== null ||
  /\boptional\b/i.test(
    [
      box.getAttribute("placeholder"),
      box.getAttribute("aria-label"),
      ...("labels" in box ? [...((box.labels as NodeListOf<HTMLElement> | null) ?? [])] : []).map(
        (label) => label.textContent,
      ),
    ].join(" "),
  );

/** The first drop-down or search-and-pick of `root` with nothing picked that doesn't say it may be. */
export const firstUnpicked = (root: HTMLElement) =>
  boxesIn(root).find((box) => box.matches(DROP_DOWN) && isEmpty(box) && !isOptional(box));

/** The first box Tab stops at in `root`, or `root` itself when it is one. */
export const firstBox = (root: HTMLElement) => (root.matches(BOXES) ? root : boxesIn(root)[0]);

/** With the save greyed out: to what says why, else to a box still empty, else round to the first. */
const goToMissing = (root: HTMLElement, box: HTMLElement) => {
  const boxes = boxesIn(root);
  const empty = boxes.filter((b) => b !== box && isEmpty(b));
  goTo(
    root.querySelector<HTMLElement>("[data-why-not]") ??
      empty.find((b) => !isOptional(b)) ??
      empty[0] ??
      boxes[0],
  );
};

/**
 * On from `box`: to the next one, and from the last to the button that saves, or where the page has
 * none to what comes next on it (`data-go-on`: the types of quote to start).
 */
const moveOn = (root: HTMLElement, box: HTMLElement) => {
  const boxes = boxesIn(root);
  const next = boxes[boxes.indexOf(box) + 1];
  if (next !== undefined) return goTo(next);
  const save = saveIn(root);
  if (save !== undefined && !save.disabled) return goTo(save);
  const after = save === undefined ? root.querySelector<HTMLElement>("[data-go-on]") : null;
  if (after !== null) return goTo(after);
  goToMissing(root, box);
};

/** Whether Enter has somewhere to go on to from `box`. */
const leadsOn = (root: HTMLElement, box: HTMLElement) =>
  boxesIn(root).at(-1) !== box || saveIn(root)?.disabled === false;

/** The calls sent to the server and not answered yet (`rpc-client.ts`). */
let asked = 0;
/** Told of each call sent. Gives what to call once it is answered. */
export const noteCall = (): (() => void) => {
  asked += 1;
  let waiting = true;
  return () => {
    if (waiting) asked -= 1;
    waiting = false;
  };
};

/** How long a save asked for waits at most for its button, greyed out while a price is looked up. */
const READY_MS = 5000;
/** How long with nothing being looked up before it is greyed out for good: something is missing. */
const IDLE_MS = 800;
/** The same where the form says what is missing itself. */
const IDLE_SAID_MS = 250;
/** On the button while the save waits for it, which then shows it is busy (styles.css). */
const WAITING = "data-save-waiting";
/** How long it stays on screen that the wait was given up. */
const GAVE_UP_MS = 10_000;
/** Says that nothing was saved, and why where the form says it. */
const sayGaveUp = (root: HTMLElement) => {
  const why = root.querySelector<HTMLElement>("[data-why-not]")?.dataset.whyNot;
  toast.error("Not saved", {
    description: why
      ? `${why}.`
      : "RL One was still working something out from what you typed. Save again once it has.",
    duration: GAVE_UP_MS,
  });
};
let stopWaiting = () => {};

/**
 * Presses the button that saves `root`. Greyed out, it may only be working something out from what
 * was typed just before (a new quantity's price): it shows that it is busy and is pressed as soon as
 * it can be. Any other key or click takes that back. Greyed out for good, it goes to what is missing;
 * still waiting for an answer after `READY_MS`, it also says that it did not save.
 */
const pressSave = (root: HTMLElement, box: HTMLElement) => {
  stopWaiting();
  let shown: HTMLButtonElement | undefined;
  const show = (save: HTMLButtonElement | undefined) => {
    if (shown === save) return;
    shown?.removeAttribute(WAITING);
    shown?.removeAttribute("aria-busy");
    save?.setAttribute(WAITING, "");
    save?.setAttribute("aria-busy", "true");
    shown = save;
  };
  const ready = () => {
    const save = root.isConnected ? saveIn(root) : undefined;
    if (save === undefined) return false;
    if (save.disabled) {
      show(save);
      return false;
    }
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
  const from = performance.now();
  let busyAt = from;
  const look = setInterval(() => {
    const now = performance.now();
    if (asked > 0) busyAt = now;
    const idle = root.querySelector("[data-why-not]") === null ? IDLE_MS : IDLE_SAID_MS;
    if (root.isConnected && now - from < READY_MS && now - busyAt < idle) return;
    stopWaiting();
    if (!root.isConnected) return;
    if (now - from >= READY_MS) sayGaveUp(root);
    goToMissing(root, box);
  }, 50);
  stopWaiting = () => {
    stopWaiting = () => {};
    show(undefined);
    clearInterval(look);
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
 * Enter in a box, in any form: a short one (a name and a code) saves, as the browser does it, once
 * every box after this one has something in it; until then it goes on to the next that hasn't. Where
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
  const saves = !refused && !isLong(root) && submitsOnEnter(root);
  // Not on a touch screen, where the next box would bring up the keyboard; nor past one that can't
  // be read, which the save says.
  const looks = saves && !isTouchScreen() && box.dataset.unread === undefined;
  const boxes = looks ? boxesIn(root) : [];
  const empty = boxes.slice(boxes.indexOf(box) + 1).find((b) => isEmpty(b) && !isOptional(b));
  if (saves && empty === undefined) return;
  event.preventDefault();
  if (event.repeat) return;
  // A list open under the box, or a search, has nothing to pick yet.
  if (plain && (box.getAttribute("aria-expanded") === "true" || box.type === "search")) return;
  if (empty !== undefined) return goTo(empty);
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
      const passes = at.matches(ADDS) && at.getAttribute("aria-expanded") !== "true";
      if (
        event.key === "Enter" &&
        (at === picked || (passes && !isTouchScreen())) &&
        !event.ctrlKey &&
        !event.metaKey
      ) {
        const root = formOf(at);
        if (root === null || (at !== picked && !leadsOn(root, at))) return;
        event.preventDefault();
        event.stopPropagation();
        picking = false;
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
        // The click that ends a pick made as the button went down comes to a list already closing.
        if (at.closest('[role="option"]') !== null)
          picking = at.closest('[data-state="closed"]') === null;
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

/** The button of a search-and-pick, whose list opens with a box to search in. Not a drop-down. */
const SEARCH_AND_PICK = 'button[role="combobox"][aria-haspopup="dialog"]';
/** A letter or a digit, of any alphabet. */
const LETTER = /^[\p{L}\p{N}]$/u;

/**
 * A letter or digit typed on a closed search-and-pick opens it with that in its search, and what
 * follows goes on behind it: the cursor is on the button, which takes no typing. Space and Enter
 * open it with nothing typed, as they do any button.
 *
 * Where a screen takes scans, keys are held until they are known not to be one and come all at once
 * (`lib/scans.ts`), still sent to the button: those behind the first are put in the search too.
 */
const onLetter = (event: KeyboardEvent) => {
  const at = event.target;
  if (!(at instanceof HTMLElement) || !at.matches(SEARCH_AND_PICK) || isTouchScreen()) return;
  if (event.defaultPrevented || event.isComposing || event.repeat) return;
  if (event.ctrlKey || event.altKey || event.metaKey) return;
  const isOpen = at.getAttribute("aria-expanded") === "true";
  if (!LETTER.test(event.key) && !(isOpen && !event.isTrusted && event.key.length === 1)) return;
  // Drawn before the next key comes.
  if (!isOpen) flushSync(() => at.click());
  const list = document.getElementById(at.getAttribute("aria-controls") ?? "");
  const search = list?.querySelector<HTMLInputElement>('input[data-slot="command-input"]');
  if (!search) return;
  // Or the browser types it in the search as well, which has the focus by now.
  event.preventDefault();
  search.focus();
  // Some lists keep what was searched for the last time.
  typeInto(search, (isOpen ? search.value : "") + event.key);
  // Not marked as a list just opened marks what is in its search: the next key would replace it.
  search.setSelectionRange(search.value.length, search.value.length);
};

/** Gives every form on the page its Enter. On the window, so it comes after the screen's own. */
export const watchEnter = (page: Window) => {
  page.addEventListener("keydown", onEnter);
  page.addEventListener("keydown", onLetter);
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
  if (isTouchScreen()) {
    event.preventDefault();
    return openOnTouchScreen(content);
  }
  const first = () => (saveIn(content) === undefined ? undefined : boxesIn(content)[0]);
  const box = first();
  if (box !== undefined) {
    event.preventDefault();
    return goTo(box);
  }
  const buttons = [...content.querySelectorAll<HTMLElement>("button")].filter(
    (button) => !button.matches(":disabled") && button.tabIndex >= 0 && button.checkVisibility(),
  );
  const button = buttons.find((b) => !b.matches(ASIDE));
  if (button !== undefined) {
    if (buttons[0]?.matches(ASIDE)) {
      event.preventDefault();
      button.focus();
    }
    return;
  }
  // Nothing to press but the ×: in the box of one that saves nothing (the ⌘K menu).
  const search = boxesIn(content)[0];
  if (search !== undefined) {
    event.preventDefault();
    return goTo(search);
  }
  // Nothing in it yet but the ×: on the window itself, where Enter closes nothing.
  event.preventDefault();
  content.focus({ preventScroll: true });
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

/**
 * For the `ref` of a form that is a page, or a part of one just opened to be edited: the cursor
 * starts in its first box, once it has one, unless something has been pressed by then or a box has
 * it already (`autoFocus`). Not on a touch screen, as for a dialog.
 */
export const startHere = (root: HTMLElement | null): (() => void) | undefined => {
  if (root === null) return undefined;
  const start = () => {
    const at = document.activeElement;
    const taken = isBox(at) || at?.closest('[role="dialog"], [role="alertdialog"]');
    const box = taken || isTouchScreen() ? undefined : boxesIn(root)[0];
    if (!taken && !isTouchScreen() && box === undefined) return;
    stop();
    goTo(box);
  };
  const late = new MutationObserver(start);
  const stop = () => {
    late.disconnect();
    for (const kind of ["keydown", "pointerdown"]) window.removeEventListener(kind, stop, true);
  };
  late.observe(root, { childList: true, subtree: true, attributeFilter: ["disabled"] });
  for (const kind of ["keydown", "pointerdown"]) window.addEventListener(kind, stop, true);
  start();
  return stop;
};

/** Whether `target` is a box: typed in, ticked or picked from. */
export const isBox = (target: EventTarget | null) =>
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
    // What is scanned meanwhile waits its turn (`useTakesScans`).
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
 * on what holds its boxes, which stay as they are while `saving`. With `starts`, the cursor is in
 * the first of them as the page opens (`startHere`).
 */
export function useLongForm<E extends HTMLElement = HTMLFormElement>(
  saving: boolean,
  { starts = false }: { readonly starts?: boolean } = {},
) {
  const ref = useRef<E>(null);
  useEffect(() => (starts ? startHere(ref.current) : undefined), [starts]);
  useLayoutEffect(() => (saving && ref.current ? holdBoxes(ref.current) : undefined), [saving]);
  return { ref, "data-form": "" };
}
