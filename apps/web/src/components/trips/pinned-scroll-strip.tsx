import { type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * A strip of lanes with one fixed at its left, so a card dragged out of it always has the trips
 * beside it. On a phone the fixed lane is above the strip, and shorter.
 */
export function BesideStrip({
  fixed,
  ...strip
}: {
  readonly name: string;
  readonly fixed: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 md:flex-row md:items-start">
      <div className="max-md:[&_[data-scroll-y]]:max-h-[45dvh] md:pt-3">{fixed}</div>
      <div className="min-w-0 md:flex-1">
        <PinnedScrollStrip {...strip} />
      </div>
    </div>
  );
}

/**
 * A strip that scrolls sideways, with its scroll bar pinned in view at the top and the bottom of
 * the screen: with tall lanes its own is far down the page. The bars carry `name` too, as the
 * sideways-scroll guard (`apps/e2e/tests/sideways.ts`) allows only named strips.
 */
function PinnedScrollStrip({
  name,
  children,
}: {
  readonly name: string;
  readonly children: ReactNode;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState({ scroll: 0, client: 0 });

  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const measure = () => setWidth({ scroll: el.scrollWidth, client: el.clientWidth });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    for (const child of el.children) observer.observe(child);
    return () => observer.disconnect();
  }, []);

  /** Where `follow` last put each one, until its own scroll event arrives. */
  const placed = useRef(new WeakMap<HTMLDivElement, number>());

  /**
   * Moves the other two to where `from` is scrolled. Each then sends its own event, a frame
   * later: that one is dropped, or it would pull `from` back while it is still being dragged.
   */
  const follow = (from: HTMLDivElement) => {
    const echo = placed.current.get(from) === from.scrollLeft;
    placed.current.delete(from);
    if (echo) return;
    for (const el of [strip.current, top.current, bottom.current]) {
      if (el && el !== from && Math.abs(el.scrollLeft - from.scrollLeft) >= 1) {
        el.scrollLeft = from.scrollLeft;
        placed.current.set(el, el.scrollLeft);
      }
    }
  };

  const scrolls = width.scroll > width.client + 1;
  const bar = (ref: typeof top, where: "top" | "bottom") => (
    <div
      ref={ref}
      aria-hidden
      tabIndex={-1}
      data-scroll-x={name}
      data-scroll-bar={where}
      onScroll={(e) => follow(e.currentTarget)}
      className={cn(
        "bg-background/95 supports-backdrop-filter:bg-background/80 sticky z-10 overflow-x-auto overflow-y-hidden py-1 backdrop-blur print:hidden",
        // Drawn always, even where the system hides scroll bars until they are used.
        "[&::-webkit-scrollbar]:h-2.5 [&::-webkit-scrollbar-thumb]:bg-foreground/25 hover:[&::-webkit-scrollbar-thumb]:bg-foreground/40 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-track]:bg-muted [&::-webkit-scrollbar-track]:rounded-full",
        where === "top" ? "top-(--app-header-h)" : "bottom-0",
        !scrolls && "hidden",
        // The strip's margins without its padding, which would skew them.
        "-mx-5 md:ml-0",
      )}
    >
      <div style={{ width: width.scroll }} className="h-px" />
    </div>
  );

  return (
    <div>
      {bar(top, "top")}
      <div
        ref={strip}
        data-scroll-x={name}
        onScroll={(e) => follow(e.currentTarget)}
        // Its own bar would sit under the lanes, far down the page: the pinned ones stand in.
        className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden -mx-5 px-5 pb-2 md:ml-0 md:pl-0"
      >
        {children}
      </div>
      {bar(bottom, "bottom")}
    </div>
  );
}
