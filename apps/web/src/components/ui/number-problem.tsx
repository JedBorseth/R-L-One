import { type RefObject, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

/** A dialog, a sheet or a popover. */
const OVER_PAGE = '[role="dialog"], [role="alertdialog"]';

/** Whether `box` is behind something the page scrolls under, such as its header or a table's. */
const isUnderStuck = (box: Element, rect: DOMRect): boolean => {
  const over = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
  for (let at = over; at !== null && !at.contains(box); at = at.parentElement) {
    if (getComputedStyle(at).position === "sticky") return true;
  }
  return false;
};

/**
 * Why a number box refused what is in it, under the box. It floats, so it reads the same in a
 * table cell, a form or a row of boxes and moves nothing, and it takes no clicks. It shows only
 * while the box does: not for one in a tab that is not open, or scrolled out of view. It lies just
 * over what its box is in, so a dialog opened later covers it: the page's own is under every
 * dialog, and a dialog's comes right after that dialog on the page, before the next one.
 */
export function NumberProblem({
  id,
  box,
  text,
}: {
  readonly id: string;
  readonly box: RefObject<HTMLInputElement | null>;
  readonly text: string;
}) {
  const [host, setHost] = useState<{
    readonly node: HTMLElement;
    readonly inDialog: boolean;
  } | null>(null);
  useLayoutEffect(() => {
    let top: Element | null = box.current?.closest(OVER_PAGE) ?? null;
    const inDialog = top !== null;
    while (top?.parentElement && top.parentElement !== document.body) top = top.parentElement;
    const node = document.createElement("div");
    document.body.insertBefore(node, top?.nextSibling ?? null);
    setHost({ node, inDialog });
    return () => {
      node.remove();
    };
  }, [box]);
  const [at, setAt] = useState<{ readonly top: number; readonly left: number } | null>(null);
  useLayoutEffect(() => {
    const node = box.current;
    if (node === null) return;
    /** Whether most of it is inside the window and whatever it scrolls in. */
    let inView = true;
    const place = () => {
      const rect = node.getBoundingClientRect();
      const seen = inView && rect.width > 0 && !isUnderStuck(node, rect);
      const left = seen ? Math.max(8, Math.min(rect.left, window.innerWidth - 264)) : 0;
      setAt((was) =>
        !seen
          ? null
          : was?.top === rect.bottom + 4 && was.left === left
            ? was
            : { top: rect.bottom + 4, left },
      );
    };
    place();
    // Also tells when the box is hidden or shown again without a scroll, as a tab does.
    const view = new IntersectionObserver(
      (entries) => {
        inView = (entries.at(-1)?.intersectionRatio ?? 0) >= 0.5;
        place();
      },
      { threshold: [0, 0.5, 1] },
    );
    view.observe(node);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      view.disconnect();
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [box]);
  if (host === null) return null;
  return createPortal(
    <p
      id={id}
      role="alert"
      data-slot="number-problem"
      style={at ?? { visibility: "hidden", top: 0, left: 0 }}
      className={cn(
        host.inDialog ? "z-50" : "z-40",
        "border-destructive/40 bg-popover text-critical-ink pointer-events-none fixed max-w-64 rounded-md border px-2.5 py-1.5 text-xs font-medium shadow-md print:hidden",
      )}
    >
      {text}
    </p>,
    host.node,
  );
}
