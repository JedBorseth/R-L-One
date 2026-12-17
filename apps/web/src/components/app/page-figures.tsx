import { useRouteContext } from "@tanstack/react-router";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { figuresHidden, rememberFigures } from "./hidden-figures";

/** The list pages with figures at the top. The path is also the key the choice is kept under. */
export type FiguresPage =
  | "/customers"
  | "/despatch"
  | "/invoices"
  | "/orders"
  | "/production"
  | "/purchasing"
  | "/quotes"
  | "/stock"
  | "/stock/board"
  | "/suppliers";

/**
 * The stat tiles and charts at the top of a list page, under a button that hides them so the
 * list starts near the top of the screen. The choice is kept in this browser per user and per
 * page (`hidden-figures.ts`); figures show until someone hides them.
 *
 * Hidden figures are not mounted, so a query read inside `children` does not run: read what
 * only the figures need in there. Wrap the loading skeleton's tiles as well, so a page whose
 * figures are hidden never shows them while it loads.
 */
export function PageFigures({
  page,
  children,
}: {
  readonly page: FiguresPage;
  readonly children: ReactNode;
}) {
  const { user } = useRouteContext({ from: "/_staff" });
  const [shown, setShown] = useState(() => !figuresHidden(user.id, page));
  const id = useId();
  const toggle = () => {
    setShown(!shown);
    rememberFigures(user.id, page, !shown);
  };
  return (
    // The button sits in the gap between the page's blocks, so it costs the list little height.
    <div
      className={cn(
        "-mt-3 flex flex-col items-end gap-2 compact:-mt-1.5 compact:gap-1.5",
        !shown && "-mb-3 compact:-mb-1.5",
      )}
    >
      <Button
        variant="ghost"
        size="xs"
        className="text-muted-foreground"
        aria-expanded={shown}
        aria-controls={id}
        onClick={toggle}
      >
        {shown ? <ChevronUpIcon /> : <ChevronDownIcon />}
        {shown ? "Hide figures" : "Show figures"}
      </Button>
      <div id={id} hidden={!shown} className="flex w-full flex-col gap-6">
        {shown && children}
      </div>
    </div>
  );
}
