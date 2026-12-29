import { useAtomValue } from "@effect/atom-react";
import { ClientOnly } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ScreenTabs } from "@/components/app/screen-tabs";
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
    <ScreenTabs
      label="To order"
      caption
      current={current}
      tabs={tabs.map((tab) => ({
        key: tab,
        ...toOrderTabLinks[tab],
        testId: `to-order-tab-${tab}`,
        badge: (
          <ClientOnly>
            <TabCount tab={tab} />
          </ClientOnly>
        ),
      }))}
    />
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
