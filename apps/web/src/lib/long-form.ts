import { type KeyboardEvent, useEffect, useRef } from "react";

/** From this many boxes, a form is long: Enter in one of them doesn't save it. */
export const LONG_FORM_BOXES = 6;

const BOXES = [
  'input:not([type="hidden"]):not([type="submit"]):not([type="button"])',
  "textarea",
  "select:not([aria-hidden])",
  'button[role="combobox"]',
].join(",");

/** The boxes staff can see and fill in; a select's own hidden twin and ticks don't count. */
const boxesIn = (form: HTMLFormElement) =>
  [...form.querySelectorAll<HTMLElement>(BOXES)].filter(
    (box) =>
      box.getAttribute("aria-hidden") !== "true" &&
      !(box instanceof HTMLInputElement && ["checkbox", "radio", "file"].includes(box.type)),
  ).length;

/** What a press of the form's own save button does; nothing while that is greyed out. */
const pressSave = (form: HTMLFormElement) => {
  const save = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (save !== null && !save.disabled) form.requestSubmit(save);
};

/**
 * Put on a form, or around it: Enter in a plain box of a long form does nothing, where the browser
 * would save it half filled. Ctrl+Enter (⌘+Enter) saves from any box, and a short form (a name
 * and a code) still saves on Enter. A box that does something of its own with Enter (a picker, a
 * scanner's box) has done it by now and is left alone.
 */
export const keepLongForm = (event: KeyboardEvent<HTMLElement>) => {
  const box = event.target;
  if (event.key !== "Enter" || event.defaultPrevented || event.nativeEvent.isComposing) return;
  if (!(box instanceof HTMLInputElement || box instanceof HTMLTextAreaElement)) return;
  // A list opened from the form is drawn elsewhere on the page, but its keys come here too.
  if (box.form === null || !event.currentTarget.contains(box)) return;
  if (["submit", "button", "image", "reset"].includes(box.type)) return;
  if (event.ctrlKey || event.metaKey) {
    event.preventDefault();
    pressSave(box.form);
  } else if (box instanceof HTMLInputElement && boxesIn(box.form) >= LONG_FORM_BOXES) {
    event.preventDefault();
  }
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
