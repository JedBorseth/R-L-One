/**
 * The mark of a touch screen on the page (`useTouchScreen`). By itself, so a box or the messages can
 * ask for it without bringing the scanner code to every page, the sign-in page included.
 */
const MARK = "data-touch-screen";
let open = 0;
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};

export const isTouchScreen = () => document.documentElement.hasAttribute(MARK);

/** Calls `listener` when the page becomes a touch screen, or stops being one. */
export const onTouchScreen = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Marks the page until what it gives back is called. */
export const markTouchScreen = (): (() => void) => {
  open += 1;
  document.documentElement.setAttribute(MARK, "");
  tell();
  return () => {
    open -= 1;
    if (open === 0) document.documentElement.removeAttribute(MARK);
    tell();
  };
};
