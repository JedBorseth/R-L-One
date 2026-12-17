import { useAtomValue } from "@effect/atom-react";
import type { OrderStage, OrdersByStage } from "@rl-one/domain";
import { Link, type LinkProps } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowRightIcon } from "lucide-react";
import { useMemo } from "react";
import { Panel } from "@/components/app/page";
import { chartColor, DonutChart } from "@/components/charts/charts";
import { Skeleton } from "@/components/ui/skeleton";
import { type Access, useAccess } from "@/lib/access";
import { formatInteger, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { ordersByStageAtom } from "@/rpc/dashboard";

interface StageDefinition {
  readonly label: string;
  readonly detail: string;
  /** The list the stage is worked from, and who may open it; left out where there is none. */
  readonly list?: { readonly link: LinkProps; readonly allowed: (access: Access) => boolean };
}

/** What each stage is called, here and on "Orders I'm following". */
export const stageLabel = (stage: OrderStage): string => STAGES[stage].label;

const STAGES: Record<OrderStage, StageDefinition> = {
  waiting_materials: {
    label: "Waiting for materials",
    detail: "Board, bought-in goods or stock not here yet",
    list: { link: { to: "/board-to-order" }, allowed: ({ can }) => can("costs.view") },
  },
  waiting_production: {
    label: "Waiting for production",
    detail: "Materials here, job not started",
    list: {
      link: { to: "/production", search: { list: "open" } },
      allowed: ({ can }) => can("production.view"),
    },
  },
  in_production: {
    label: "In production",
    detail: "Job started, not all in stock",
    list: {
      link: { to: "/production", search: { list: "in_progress" } },
      allowed: ({ can }) => can("production.view"),
    },
  },
  ready_to_ship: {
    label: "Ready to ship",
    detail: "In stock, nothing shipped yet",
    list: { link: { to: "/despatch" }, allowed: ({ can }) => can("despatch.view") },
  },
  part_shipped: { label: "Part shipped", detail: "Some shipped, the rest still to go" },
};

/** Open sales orders by how far they have got: a ring, and each stage's count and share. */
export function OrderStagesPanel() {
  const access = useAccess();
  const result = useAtomValue(queryIf(access.canCall("ordersByStage"), () => ordersByStageAtom));
  const orders = AsyncResult.isSuccess(result) ? result.value : undefined;
  if (orders === null) return null;
  return (
    <Panel
      title="Orders by stage"
      description="Open sales orders, each counted once, at the stage of its furthest-behind line"
    >
      {AsyncResult.isFailure(result) ? (
        <p className="text-critical-ink py-6 text-center text-sm">
          This couldn't load. Try reloading the page.
        </p>
      ) : !orders ? (
        <Skeleton role="status" aria-busy="true" aria-label="Loading" className="h-64 w-full" />
      ) : orders.total === 0 ? (
        <p className="text-muted-foreground py-6 text-center text-sm">No open orders.</p>
      ) : (
        <Stages orders={orders} access={access} />
      )}
    </Panel>
  );
}

function Stages({
  orders: { total, stages },
  access,
}: {
  readonly orders: OrdersByStage;
  readonly access: Access;
}) {
  const parts = useMemo(
    () => stages.map((s) => ({ label: STAGES[s.stage].label, value: s.orders })),
    [stages],
  );
  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row">
      <div className="relative w-38 shrink-0">
        <DonutChart data={parts} ariaLabel="Open orders by stage" height={152} />
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-semibold tracking-tight tabular">
            {formatInteger(total)}
          </span>
          <span className="text-muted-foreground text-xs">
            open {total === 1 ? "order" : "orders"}
          </span>
        </div>
      </div>
      <ul aria-label="Orders by stage" className="w-full min-w-0 flex-1 space-y-0.5">
        {stages.map(({ stage, orders }, i) => {
          const { label, detail, list } = STAGES[stage];
          const link = list?.allowed(access) ? list.link : undefined;
          const share = formatPercent(orders / total);
          const body = (
            <>
              <span
                aria-hidden="true"
                className="mt-1 size-2.5 shrink-0 rounded-[3px]"
                style={{ background: chartColor(i) }}
              />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1 font-medium">
                  {label}
                  {link && (
                    <ArrowRightIcon className="text-muted-foreground size-3.5 opacity-0 transition-opacity group-hover:opacity-100" />
                  )}
                </span>
                <span className="text-muted-foreground block text-xs">{detail}</span>
              </span>
              <span className="min-w-8 text-right font-semibold tabular">
                {formatInteger(orders)}
              </span>
              <span className="text-muted-foreground w-12 text-right tabular">{share}</span>
            </>
          );
          const row = "flex items-start gap-2.5 rounded-md px-2 py-1.5 text-sm";
          return (
            <li key={stage}>
              {link ? (
                <Link
                  {...link}
                  aria-label={`${label}: ${formatInteger(orders)}, ${share}`}
                  className={cn(row, "hover:bg-muted/60 group transition-colors")}
                >
                  {body}
                </Link>
              ) : (
                <div className={row}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
