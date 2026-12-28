import { useAtomValue } from "@effect/atom-react";
import { ClientOnly, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { toOrderCountsAtom } from "@/rpc/queues";
import { type ToOrderTab, toOrderTabLinks, toOrderTabsFor } from "./to-order-links";

/**
 * The "To order" page's tab row (Trello card 117), at the top of each screen that is one of its
 * tabs: Board, Stock sheets, Rolls, Ink, Tooling and POs not sent, each with how many things
 * wait on it. A user sees only the tabs whose screens they could open before.
 */
export function ToOrderTabs({ current }: { readonly current: ToOrderTab }) {
  const { user } = useAccess();
  const tabs = toOrderTabsFor(user.permissions);
  if (tabs.length < 2) return null;
  return (
    <nav aria-label="To order" className="flex flex-col gap-1.5 print:hidden">
      <span className="text-muted-foreground text-xs font-medium">To order</span>
      {/* Wraps on a narrow screen rather than scrolling sideways. */}
      <div className="bg-muted text-muted-foreground flex w-fit max-w-full flex-wrap items-center gap-0.5 rounded-lg p-[3px]">
        {tabs.map((tab) => {
          const active = tab === current;
          return (
            <Link
              key={tab}
              {...toOrderTabLinks[tab].link}
              aria-current={active ? "page" : undefined}
              data-testid={`to-order-tab-${tab}`}
              className={cn(
                "text-foreground/60 hover:text-foreground focus-visible:ring-ring/50 inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium whitespace-nowrap transition-all focus-visible:ring-[3px] focus-visible:outline-none",
                active && "bg-background text-foreground shadow-sm",
              )}
            >
              {toOrderTabLinks[tab].label}
              <ClientOnly>
                <TabCount tab={tab} />
              </ClientOnly>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

/** How many things wait on a tab, as its "Waiting on you" tile counts them. */
function TabCount({ tab }: { readonly tab: ToOrderTab }) {
  const result = useAtomValue(toOrderCountsAtom);
  if (!AsyncResult.isSuccess(result)) return null;
  const count = result.value[tab];
  if (count === null) return null;
  return (
    <span
      className={cn(
        "rounded px-1.5 text-xs tabular",
        count > 0 ? "bg-warning-soft text-warning-ink" : "bg-muted-foreground/15",
      )}
      data-testid={`to-order-count-${tab}`}
    >
      {formatInteger(count)}
    </span>
  );
}
