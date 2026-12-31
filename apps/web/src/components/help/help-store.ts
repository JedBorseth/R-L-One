import { useSyncExternalStore } from "react";

/*
 * Whether the Help panel is open, and on which page. The user menu and ⌘K open it, and the staff
 * layout shows it.
 */

/** `screen` lists the pages about the screen on show; a path opens that page. */
export type HelpView = { readonly at: "screen" } | { readonly at: "page"; readonly path: string };

let view: HelpView | null = null;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Opens Help for the screen on show, or on the page at `path`; null closes it. */
export const showHelp = (next: HelpView | null) => {
  view = next;
  for (const listener of listeners) listener();
};

export const useHelpView = () =>
  useSyncExternalStore(
    subscribe,
    () => view,
    () => null,
  );
