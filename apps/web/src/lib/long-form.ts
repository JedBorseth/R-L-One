import { type KeyboardEvent, useEffect, useRef } from "react";

/** From this many boxes, a form is long: Enter in one of them goes on to the next. */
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

/** Ticks are quick to pass over, so they don't make a form long. */
const isLong = (root: HTMLElement) =>
  boxesIn(root).filter((box) => !isTick(box)).length >= LONG_FORM_BOXES;

/**
 * The button that saves `root`: its form's own, the last button of a dialog that has no form, or
 * the one a page marks `data-save`.
 */
const saveIn = (root: HTMLElement) =>
  [
    ...root.querySelectorAll<HTMLButtonElement>(
      'button[type="submit"], button[data-save], [data-slot$="-footer"] button[data-variant="default"]',
    ),
  ].at(-1);

const goTo = (to: HTMLElement | undefined) => {
  to?.focus();
  // As Tab does: what is typed next replaces what the box holds.
  if (to instanceof HTMLInputElement && !isTick(to)) to.select();
};

/** On from `box`: to the next one, and from the last to the button that saves. */
const moveOn = (root: HTMLElement, box: HTMLElement) => {
  const boxes = boxesIn(root);
  const next = boxes[boxes.indexOf(box) + 1];
  if (next !== undefined) return goTo(next);
  const save = saveIn(root);
  if (save !== undefined && !save.disabled) return goTo(save);
  // Greyed out: to what says why, else to a box still empty.
  goTo(
    root.querySelector<HTMLElement>("[data-why-not]") ??
      boxes.find((b) => b instanceof HTMLInputElement && !isTick(b) && b.value === ""),
  );
};

/**
 * Put on a form, or around it. Enter in a plain box of a long form goes on to the next box, as Tab
 * does, and from the last to the button that saves, where Enter presses it: the browser would save
 * the form half filled from any box. Ctrl+Enter (⌘+Enter) saves from every box, and a short form (a
 * name and a code) still saves on Enter. A note of several lines, a drop-down and a box that
 * searches keep their own Enter.
 */
export const keepLongForm = (event: KeyboardEvent<HTMLElement>) => {
  const box = event.target;
  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
  // A list opened from the form is drawn elsewhere on the page, but its keys come here too.
  if (!(box instanceof HTMLElement) || !event.currentTarget.contains(box)) return;
  const root = box.closest("form") ?? event.currentTarget;
  // Enter held down stops at the next box, and never runs on into the button that saves.
  if (event.repeat && (box === saveIn(root) || box instanceof HTMLInputElement) && isLong(root)) {
    return event.preventDefault();
  }
  // A tick refuses Enter; anything else that has used it is left alone.
  if (event.defaultPrevented && !isTick(box)) return;
  const plain =
    box instanceof HTMLInputElement && !["submit", "button", "image", "reset"].includes(box.type);
  if (event.ctrlKey || event.metaKey) {
    if (!plain && !isTick(box) && !(box instanceof HTMLTextAreaElement)) return;
    event.preventDefault();
    saveIn(root)?.click();
    return;
  }
  const ticks = isTick(box) && box.getAttribute("role") !== "switch";
  if ((!plain && !ticks) || !isLong(root)) return;
  event.preventDefault();
  // A list open under the box, or a search, has nothing to pick yet.
  if (plain && (box.getAttribute("aria-expanded") === "true" || box.type === "search")) return;
  moveOn(root, box);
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
    if (event instanceof globalThis.KeyboardEvent && ["Tab", "Escape"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const kinds = ["beforeinput", "keydown", "pointerdown", "click"] as const;
  for (const kind of kinds) root.addEventListener(kind, stop, true);
  root.setAttribute("data-saving", "");
  return () => {
    for (const kind of kinds) root.removeEventListener(kind, stop, true);
    root.removeAttribute("data-saving");
  };
};

/** For a form that is a page of its own, as dialogs have by themselves: goes on its `<form>`. */
export function useLongForm<E extends HTMLElement = HTMLFormElement>(saving: boolean) {
  const ref = useRef<E>(null);
  useEffect(() => (saving && ref.current ? holdBoxes(ref.current) : undefined), [saving]);
  return { ref, onKeyDown: keepLongForm };
}
