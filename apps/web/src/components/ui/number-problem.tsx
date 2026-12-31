import { type RefObject, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";

/**
 * Why a number box refused what is in it, under the box. It floats, so it reads the same in a
 * table cell, a form or a row of boxes and moves nothing, and it takes no clicks.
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
  const [at, setAt] = useState<{ readonly top: number; readonly left: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const rect = box.current?.getBoundingClientRect();
      const seen = rect !== undefined && rect.width > 0;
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
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [box]);
  return createPortal(
    <p
      id={id}
      role="alert"
      data-slot="number-problem"
      style={at ?? { visibility: "hidden", top: 0, left: 0 }}
      className="border-destructive/40 bg-popover text-critical-ink pointer-events-none fixed z-[70] max-w-64 rounded-md border px-2.5 py-1.5 text-xs font-medium shadow-md print:hidden"
    >
      {text}
    </p>,
    document.body,
  );
}
