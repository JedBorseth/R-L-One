/**
 * The boxes on the page holding something typed that can't be read as a number (`Input` marks
 * them), and the check a main button makes before it acts, so nothing is saved around one. A
 * button that is stopped always says which box stopped it and why: one that did nothing without
 * a word reads as a broken page.
 */

/** Sent to such a box to make it say what is wrong. */
export const SHOW_UNREAD = "rl-show-unread";

/** Sent to the document when a box stopped a button; the staff pages' messages show it. */
export const BOX_STOPPED = "rl-box-stopped";
export interface StoppedBy {
  /** What the box is called on the screen: "Margin, 250". */
  readonly box: string;
  readonly why: string;
  readonly place: MessagePlace;
}

export type MessagePlace = "bottom-right" | "bottom-left" | "top-center";
type Edges = Pick<DOMRect, "left" | "right" | "bottom">;

/** How far up from the foot of the window a message reaches, in px, with room for a longer one. */
const MESSAGE_REACH = 140;
/** In a narrower window a message in one bottom corner can reach what is in the other. */
const TWO_CORNERS = 1024;

/**
 * Where the message goes so it covers neither the button that was stopped, which is pressed again
 * next, nor the box to correct: the corner messages always use, or the other one when either is
 * down there. Never at the top of a wide window, where a page's Save and other buttons are.
 */
export const messagePlace = (
  button: Edges | null,
  box: Edges,
  view: { readonly width: number; readonly height: number },
): MessagePlace => {
  const low = (at: Edges) => at.bottom > view.height - MESSAGE_REACH;
  const buttonLow = button !== null && low(button);
  if (view.width < TWO_CORNERS) return buttonLow ? "top-center" : "bottom-right";
  const clearOf = buttonLow ? button : low(box) ? box : null;
  return clearOf !== null && clearOf.left + clearOf.right > view.width
    ? "bottom-left"
    : "bottom-right";
};

/** What a box is called on the screen; "the marked box" for one nothing names. */
const nameOf = (box: HTMLElement): string => {
  const by = box.getAttribute("aria-labelledby")?.split(" ") ?? [];
  const texts = [
    box.getAttribute("aria-label"),
    ...by.map((id) => box.ownerDocument.getElementById(id)?.textContent),
    ...(box instanceof HTMLInputElement ? [...(box.labels ?? [])].map((l) => l.textContent) : []),
  ];
  const name = texts.find((t) => t != null && t.trim() !== "");
  return name?.replace(/\s+/g, " ").trim() ?? "the marked box";
};

/** Enters the box that stopped a button, and says so: on the box where it can, and in a message. */
export const sayStopped = (box: HTMLElement, why: string, button?: Element) => {
  const page = box.ownerDocument;
  // Pressing a button enters it, so with none given this is the one that was stopped.
  const pressed = button ?? page.activeElement?.closest("button") ?? null;
  // One in a closed section can't be entered, or seen, until the section is open.
  for (let at = box.closest("details"); at; at = at.parentElement?.closest("details") ?? null) {
    at.open = true;
  }
  box.focus();
  box.dispatchEvent(new Event(SHOW_UNREAD));
  // Measured last: entering the box can scroll the page.
  const place = messagePlace(
    pressed?.getBoundingClientRect() ?? null,
    box.getBoundingClientRect(),
    { width: window.innerWidth, height: window.innerHeight },
  );
  const detail: StoppedBy = { box: nameOf(box), why, place };
  page.dispatchEvent(new CustomEvent(BOX_STOPPED, { detail }));
};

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
  sayStopped(box, box.dataset.unread ?? "", button);
  return true;
};
