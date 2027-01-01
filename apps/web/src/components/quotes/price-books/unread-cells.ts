import { useEffect, useState } from "react";
import { sayStopped } from "@/lib/unread-number";

/** A book's own number cell (`NumCell`) with something typed that can't be read or used. */
const UNREAD = "input[data-book-cell][data-unread]";

/**
 * The open tab's cells holding something that can't be read. Such text is never in the draft, so
 * the draft alone says nothing changed. `ref` goes on the tabs.
 */
export function useUnreadCells() {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [any, setAny] = useState(false);
  useEffect(() => {
    if (!root) return;
    const look = () => setAny(root.querySelector(UNREAD) !== null);
    look();
    const changes = new MutationObserver(look);
    changes.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-unread"],
    });
    return () => changes.disconnect();
  }, [root]);
  return {
    ref: setRoot,
    any,
    /** Goes to the first one and says what is wrong with it; false when there is none. */
    stop: (): boolean => {
      const cell = root?.querySelector<HTMLInputElement>(UNREAD);
      if (!cell) return false;
      sayStopped(cell, cell.dataset.unread ?? "");
      return true;
    },
  };
}
