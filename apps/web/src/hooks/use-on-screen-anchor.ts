import { useRef } from "react";

/**
 * Where a popover hangs from when its trigger may leave the screen while it is open: a notice that
 * loads above it pushes the page down, or the page is scrolled. The popover would follow the
 * trigger off the screen, its buttons with it; this keeps it at the edge the trigger went over.
 * `trigger` goes on the button, `virtualRef` on a `PopoverAnchor`.
 */
export function useOnScreenAnchor<T extends HTMLElement>() {
  const trigger = useRef<T>(null);
  const virtualRef = useRef({
    /** What Floating UI watches for moving and scrolling. */
    get contextElement() {
      return trigger.current ?? undefined;
    },
    getBoundingClientRect: () => {
      const rect = trigger.current?.getBoundingClientRect() ?? new DOMRect();
      const lowest = window.innerHeight - rect.height;
      return new DOMRect(rect.x, Math.max(0, Math.min(rect.y, lowest)), rect.width, rect.height);
    },
  });
  return { trigger, virtualRef };
}
