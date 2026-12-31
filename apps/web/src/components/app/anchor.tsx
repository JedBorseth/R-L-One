import { useRouterState } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef } from "react";

/** What says the person is moving about the page themselves. */
const MOVES = ["wheel", "touchmove", "pointerdown", "keydown"] as const;

/** Long enough for the slowest part of a page to load. */
const SETTLED_MS = 20_000;

/**
 * A part of a page a link opens straight on (`hash="follow-ups"`). What it holds loads after the
 * page does, so it brings itself into view when it is there: the browser looks too early. What is
 * above it may load later still (the planning board pushed its lists far down the page), so it
 * stays in view as the page grows, until the person moves.
 */
export function Anchor({ id, children }: { readonly id: string; readonly children: ReactNode }) {
  const wanted = useRouterState({ select: (s) => s.location.hash === id });
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!wanted) return;
    const show = () => ref.current?.scrollIntoView({ block: "start" });
    show();
    const grown = new ResizeObserver(show);
    grown.observe(document.body);
    const stop = () => {
      grown.disconnect();
      clearTimeout(settled);
      for (const move of MOVES) window.removeEventListener(move, stop, true);
    };
    const settled = setTimeout(stop, SETTLED_MS);
    for (const move of MOVES) window.addEventListener(move, stop, { capture: true, passive: true });
    return stop;
  }, [wanted]);
  return (
    <div ref={ref} id={id} className="scroll-mt-20">
      {children}
    </div>
  );
}
