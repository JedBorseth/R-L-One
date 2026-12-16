import type { KeyboardEvent, MouseEvent } from "react";

/** Clicks on these inside a row do their own thing rather than open the row. */
export const interactive =
  "a, button, input, select, textarea, label, [role=checkbox], [role=menuitem]";

/** The user dragged across text to select it: that click should not open the row. */
export const selectingText = () => (window.getSelection()?.toString() ?? "") !== "";

/**
 * Whether a click on a row means "open this row": not on a button, link or field inside it,
 * not the end of a text selection, and not bubbled up from a portal (a dialog or menu opened
 * from the row is a React child of the row but not inside it on the page).
 */
export const opensRow = (e: MouseEvent<HTMLElement>) => {
  const target = e.target as Element;
  return e.currentTarget.contains(target) && !target.closest(interactive) && !selectingText();
};

/**
 * The props that make a table row open something when clicked, or when focused and Enter or
 * Space is pressed: what a row with an Edit button at the far end of a wide table needs, so
 * the user can click anywhere on it instead.
 */
export const clickableRowProps = (open: () => void) => ({
  onClick: (e: MouseEvent<HTMLTableRowElement>) => {
    if (opensRow(e)) open();
  },
  onKeyDown: (e: KeyboardEvent<HTMLTableRowElement>) => {
    // Only the row itself: Enter on a button inside the row is that button's.
    if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    open();
  },
  tabIndex: 0,
});

/**
 * A click handler for a row that goes where one of its links goes (`selector` picks it):
 * Ctrl-, Shift-, Cmd- and middle-click open it in a new tab, as on the link itself. Pass it as
 * both `onClick` and `onAuxClick`.
 */
export const followLinkIn = (selector: string) => (e: MouseEvent<HTMLTableRowElement>) => {
  // Right-click is the context menu's; only the middle button opens a tab.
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

/** The look of a row that opens on click. */
export const clickableRowClass =
  "cursor-pointer focus-visible:bg-muted/50 focus-visible:outline-ring/60 focus-visible:outline-2 focus-visible:-outline-offset-2";
