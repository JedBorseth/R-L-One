import type { KeyboardEvent, MouseEvent } from "react";

/** These do their own thing when clicked inside a row. */
export const interactive =
  "a, button, input, select, textarea, label, [role=checkbox], [role=menuitem]";

const selectingText = () => (window.getSelection()?.toString() ?? "") !== "";

/**
 * Not on a button, link or field, not the end of a text selection, and not bubbled up from a dialog
 * or menu, which React has inside the row and the page doesn't.
 */
const opensRow = (e: MouseEvent<HTMLElement>) => {
  const target = e.target as Element;
  return e.currentTarget.contains(target) && !target.closest(interactive) && !selectingText();
};

/** Makes a whole row open something, by a click, Enter or Space. */
export const clickableRowProps = (open: () => void) => ({
  onClick: (e: MouseEvent<HTMLTableRowElement>) => {
    if (opensRow(e)) open();
  },
  onKeyDown: (e: KeyboardEvent<HTMLTableRowElement>) => {
    if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    open();
  },
  tabIndex: 0,
});

/**
 * Follows the link `selector` picks in a row, in a new tab with Ctrl, Shift, Cmd or the middle
 * button, as on the link itself. For both `onClick` and `onAuxClick`.
 */
export const followLinkIn = (selector: string) => (e: MouseEvent<HTMLTableRowElement>) => {
  // Right-click is the context menu's.
  if (e.type === "auxclick" && e.button !== 1) return;
  if (!opensRow(e)) return;
  const link = e.currentTarget.querySelector<HTMLAnchorElement>(selector);
  if (!link) return;
  if (e.button === 1 || e.ctrlKey || e.metaKey || e.shiftKey) {
    window.open(link.href, "_blank", "noopener");
  } else {
    link.click();
  }
};

export const clickableRowClass =
  "cursor-pointer focus-visible:bg-muted/50 focus-visible:outline-ring/60 focus-visible:outline-2 focus-visible:-outline-offset-2";
