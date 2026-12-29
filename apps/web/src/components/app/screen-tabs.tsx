import { Link, type LinkProps } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface ScreenTab {
  readonly key: string;
  readonly label: string;
  readonly link: LinkProps;
  /** After the label, such as how many things wait on the tab. */
  readonly badge?: ReactNode;
  readonly testId?: string;
}

/**
 * A row of links across the top of screens that are tabs of one page, each at its own address.
 * The sidebar lists only the page (`NavItem.tabOf`), so every tab must show this row.
 */
export function ScreenTabs({
  label,
  tabs,
  current,
  caption = false,
}: {
  /** What the tabs are of, for screen readers; written above them with `caption`. */
  readonly label: string;
  readonly tabs: ReadonlyArray<ScreenTab>;
  readonly current: string;
  readonly caption?: boolean;
}) {
  return (
    <nav aria-label={label} className="flex flex-col gap-1.5 print:hidden">
      {caption && <span className="text-muted-foreground text-xs font-medium">{label}</span>}
      {/* Wraps on a narrow screen rather than scrolling sideways. */}
      <div className="bg-muted text-muted-foreground flex w-fit max-w-full flex-wrap items-center gap-0.5 rounded-lg p-[3px]">
        {tabs.map((tab) => {
          const active = tab.key === current;
          return (
            <Link
              key={tab.key}
              {...tab.link}
              aria-current={active ? "page" : undefined}
              data-testid={tab.testId}
              className={cn(
                "text-foreground/60 hover:text-foreground focus-visible:ring-ring/50 inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium whitespace-nowrap transition-all focus-visible:ring-[3px] focus-visible:outline-none",
                active && "bg-background text-foreground shadow-sm",
              )}
            >
              {tab.label}
              {tab.badge}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
