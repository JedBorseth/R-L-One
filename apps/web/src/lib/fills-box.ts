/**
 * Spread on a button that only puts a number, a date or a few words in a box beside it, where they can
 * be typed just as well ("1,000 @ 2.50" under Quantity). It is for the mouse or a finger: Tab goes from
 * the box to the next box, not to it. As a stop, it took what was typed next, and the first space in
 * that pressed it. A screen reader still finds it. Not for a button that does what can't be typed
 * (docs/ui.md, "Tab in a form").
 */
export const fillsBox = { tabIndex: -1 } as const;
