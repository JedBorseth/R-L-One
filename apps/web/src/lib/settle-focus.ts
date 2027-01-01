import { type RefCallback, useCallback, useRef } from "react";

/** Whether the focus is somewhere of its own: neither nowhere nor in `content`, which is closing. */
const movedOn = (content: Element) => {
  const at = document.activeElement;
  return at !== null && at !== document.body && !content.contains(at);
};

/**
 * For Radix's `onCloseAutoFocus`, which comes once a menu, list or dialog has faded out: it gives
 * the focus back to what opened it only when nobody has gone on by then. Without it a "…" menu took
 * the cursor out of the dialog opened from it, and a list out of the box after it.
 */
export const keepWhereItWent =
  (own?: (event: Event) => void) =>
  (event: Event): void => {
    const closing = event.currentTarget;
    if (closing instanceof Element && movedOn(closing)) event.preventDefault();
    else own?.(event);
  };

/**
 * For a list that is picked from (a select, a search-and-pick): the focus is back on its box as it
 * closes, not once it has faded out. A key pressed in between (Enter to go on, the first digit of
 * the quantity) went to the closing list: it was lost, or opened the list again.
 */
export function useSettledFocus<E extends HTMLElement>(): RefCallback<E> {
  const opener = useRef<HTMLElement | null>(null);
  return useCallback((content: E | null) => {
    if (content === null) return;
    const find = () =>
      document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(content.id)}"]`);
    opener.current = find();
    // Told of it straight after React draws it closed, before the next key.
    const closing = new MutationObserver(() => {
      if (content.dataset.state !== "closed") opener.current = find() ?? opener.current;
      else if (!movedOn(content)) opener.current?.focus({ preventScroll: true });
    });
    closing.observe(content, { attributeFilter: ["data-state"] });
    return () => closing.disconnect();
  }, []);
}
