import { useRouterState } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef } from "react";

/**
 * A part of a page a link opens straight on (`hash="follow-ups"`). What it holds loads after the
 * page does, so it brings itself into view once, when it is there: the browser looks too early.
 */
export function Anchor({ id, children }: { readonly id: string; readonly children: ReactNode }) {
  const wanted = useRouterState({ select: (s) => s.location.hash === id });
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (wanted) ref.current?.scrollIntoView({ block: "start" });
  }, [wanted]);
  return (
    <div ref={ref} id={id} className="scroll-mt-20">
      {children}
    </div>
  );
}
