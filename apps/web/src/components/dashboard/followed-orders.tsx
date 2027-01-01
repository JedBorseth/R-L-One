import { useAtomValue } from "@effect/atom-react";
import {
  type FollowedLine,
  type ListFollowedLinesInput,
  ORDER_STAGES,
  type OrderStage,
  TRACKING_STEP_OF,
  TRACKING_STEPS,
  type TrackingStep,
} from "@rl-one/domain";
import { Link, useRouteContext } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowRightIcon, StarIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Code, Panel } from "@/components/app/page";
import { useMyRepCode } from "@/components/customers/rep-label";
import { orderStageLabel } from "@/components/orders/order-stage";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { MY_CUSTOMERS } from "@/components/watching/follow-filters";
import { StarButton, useSetStars, type Watched } from "@/components/watching/stars";
import { useAccess } from "@/lib/access";
import { formatDate, formatDue, formatInteger, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { FOLLOWED_SHOWN, followedLinesQuery } from "@/rpc/dashboard";

/*
 * "Orders I'm following" (docs/sales.md, "Following orders"): the order lines someone starred,
 * or those of their own customers, each from the customer's PO to delivery. Its stages are
 * those of "Orders by stage", worked out by the same rules on the server.
 */

type Show = ListFollowedLinesInput["show"];

/** Which of the two it showed last, kept in this browser per user. */
const showKey = (userId: string) => `rl-one:followed-orders:${userId}`;
const readShow = (userId: string): Show => {
  // Storage can be blocked, so every access may throw.
  try {
    return localStorage.getItem(showKey(userId)) === "my_customers" ? "my_customers" : "starred";
  } catch {
    return "starred";
  }
};
const storeShow = (userId: string, show: Show) => {
  try {
    localStorage.setItem(showKey(userId), show);
  } catch {
    // The panel works without remembering.
  }
};

export function FollowedOrdersPanel({ today }: { readonly today: string }) {
  const { canCall } = useAccess();
  const { user } = useRouteContext({ from: "/_staff" });
  const linked = !!useMyRepCode();
  const [chosen, setChosen] = useState<Show>(() => readShow(user.id));
  // "My customers" means nothing to someone linked to no rep.
  const show = linked ? chosen : "starred";
  const result = useAtomValue(
    queryIf(canCall("listFollowedLines"), () => followedLinesQuery(today, show)),
  );
  const followed = AsyncResult.isSuccess(result) ? result.value : undefined;
  if (followed === null) return null;
  const mine = show === "my_customers";
  return (
    <Panel
      title="Orders I'm following"
      description={
        followed && followed.total > followed.lines.length
          ? `The ${followed.lines.length} most urgent of ${formatInteger(followed.total)} lines, from PO to delivery`
          : "Each line from the customer's PO to delivery. Delivered ones leave after a week."
      }
      action={
        <div className="flex items-center justify-end gap-1 max-sm:flex-col-reverse max-sm:items-end">
          {linked && (
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              aria-label="Which orders"
              value={show}
              onValueChange={(v) => {
                if (v !== "starred" && v !== "my_customers") return;
                setChosen(v);
                storeShow(user.id, v);
              }}
            >
              <ToggleGroupItem value="starred" className="h-7 px-2 text-xs">
                Starred
              </ToggleGroupItem>
              <ToggleGroupItem value="my_customers" className="h-7 px-2 text-xs">
                My customers
              </ToggleGroupItem>
            </ToggleGroup>
          )}
          <Button variant="ghost" size="sm" className="text-muted-foreground h-7 px-2" asChild>
            <Link
              to="/orders"
              search={mine ? { rep: MY_CUSTOMERS } : { rep: "all", starred: true }}
            >
              View all
              <ArrowRightIcon />
            </Link>
          </Button>
        </div>
      }
    >
      {AsyncResult.isFailure(result) ? (
        <p className="text-critical-ink py-6 text-center text-sm">
          This couldn't load. Try reloading the page.
        </p>
      ) : !followed ? (
        <div role="status" aria-busy="true" aria-label="Loading" className="space-y-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : followed.lines.length === 0 ? (
        mine ? (
          <p className="text-muted-foreground py-6 text-center text-sm">
            None of your customers has an open order.
          </p>
        ) : (
          <NothingStarred />
        )
      ) : (
        <Lines lines={followed.lines} />
      )}
    </Panel>
  );
}

function NothingStarred() {
  return (
    <div className="flex flex-col items-center gap-1.5 py-6 text-center text-sm">
      <StarIcon aria-hidden className="text-brand size-5" />
      <p className="font-medium">Star an order to follow it here</p>
      <p className="text-muted-foreground max-w-md text-xs">
        Click the star beside an order in Sales orders, Order schedule, Production or Shipping. You
        see how far it has got here, and the bell tells you when it is made, shipped and delivered.
      </p>
      <Button variant="outline" size="sm" className="mt-1.5" asChild>
        <Link to="/orders">Go to Sales orders</Link>
      </Button>
    </div>
  );
}

/**
 * On a wide screen a row is one line: star, customer, item, PO, quantity, due, progress. On a
 * laptop the item goes under the customer, and on a phone everything is stacked.
 */
const COLUMNS =
  "grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_5rem_8.5rem_minmax(13rem,1.2fr)] lg:items-center 2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)_5rem_8.5rem_minmax(18rem,1.2fr)]";

function Lines({ lines }: { readonly lines: ReadonlyArray<FollowedLine> }) {
  return (
    <div className="-mx-2">
      <div
        aria-hidden
        className="text-muted-foreground hidden items-center gap-1 border-b px-2 pb-1.5 text-xs font-medium lg:flex"
      >
        <span className="w-7 shrink-0 compact:w-6" />
        <span className={cn("grid flex-1 gap-x-4", COLUMNS)}>
          <span className="2xl:hidden">Customer and item</span>
          <span className="hidden 2xl:block">Customer</span>
          <span className="hidden 2xl:block">Item</span>
          <span>Customer PO</span>
          <span className="text-right">Quantity</span>
          <span>Due</span>
          <span>Progress</span>
        </span>
      </div>
      <ul aria-label="Orders I'm following" className="divide-border/60 divide-y">
        {lines.slice(0, FOLLOWED_SHOWN).map((line) => (
          <li
            key={line.salesOrderLineId}
            data-testid="followed-line"
            className="hover:bg-muted/60 flex items-start gap-1 rounded-md px-2 py-2 transition-colors lg:items-center compact:py-1"
          >
            <UnstarButton line={line} />
            <Link
              to="/orders/$orderNo"
              params={{ orderNo: String(line.orderNo) }}
              className="focus-visible:ring-ring/50 min-w-0 flex-1 rounded-sm text-sm outline-none focus-visible:ring-[3px]"
            >
              <span className={cn("grid gap-x-4 gap-y-1", COLUMNS)}>
                <span className="col-span-2 min-w-0 leading-tight lg:col-span-1 2xl:contents">
                  <span className="block truncate font-medium" title={line.customerName}>
                    {line.customerName}
                  </span>
                  <span
                    className="text-muted-foreground flex min-w-0 items-baseline gap-1.5 text-xs"
                    title={`${line.partNo} ${line.description}`}
                  >
                    <Code className="shrink-0">{line.partNo}</Code>
                    <span className="truncate">{line.description}</span>
                  </span>
                </span>
                <span className="flex min-w-0 items-baseline gap-1.5 leading-tight lg:block 2xl:flex">
                  <span className="truncate lg:block">
                    {line.customerPo ? (
                      <>
                        <span className="text-muted-foreground lg:hidden">PO </span>
                        {line.customerPo}
                      </>
                    ) : (
                      <span className="text-warning-ink">No PO yet</span>
                    )}
                  </span>
                  <Code className="text-muted-foreground text-xs">
                    {line.orderNo}/{line.lineNo}
                  </Code>
                </span>
                <span className="tabular lg:text-right">
                  {formatNumber(line.quantity)}
                  <span className="text-muted-foreground lg:hidden"> ordered</span>
                </span>
                <Due line={line} />
                <Progress line={line} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The row's star: on when its order, job or item is watched. Taking it off stops every one it
 * is followed through, says which, and offers to put them back, because the row goes with it.
 */
function UnstarButton({ line }: { readonly line: FollowedLine }) {
  const set = useSetStars();
  const { jobNos, itemNo } = line.through;
  const through: ReadonlyArray<Watched> = [
    ...jobNos.map((jobNo) => ({ kind: "job" as const, key: String(jobNo) })),
    ...(itemNo === null ? [] : [{ kind: "spec" as const, key: itemNo }]),
  ];
  const names = { salesOrder: "order", job: "job", spec: "item" } as const;
  return (
    <StarButton
      row={{ orderNo: line.orderNo }}
      name={`order ${line.orderNo}`}
      through={through}
      onStopped={(stopped) =>
        toast(
          `Stopped following ${stopped
            .map(({ kind, key }) => `${names[kind as keyof typeof names]} ${key}`)
            .join(" and ")}`,
          { action: { label: "Undo", onClick: () => void set(stopped, true) } },
        )
      }
    />
  );
}

function Due({ line }: { readonly line: FollowedLine }) {
  return (
    <span className="tabular col-span-2 flex flex-wrap items-baseline gap-x-1.5 lg:col-span-1">
      <span className="text-muted-foreground lg:hidden">Due</span>
      <span className={cn(line.late && "text-critical-ink font-medium")}>
        {formatDate(line.dueOn)}
      </span>
      {line.deliveredOn === null && line.stage !== "shipped" && (
        <span className={cn("text-xs", line.late ? "text-critical-ink" : "text-muted-foreground")}>
          {formatDue(line.dueOn)}
        </span>
      )}
    </span>
  );
}

const STEP_LABELS: Record<TrackingStep, string> = {
  po_received: "PO received",
  materials: "Materials",
  production: "Production",
  ready_to_ship: "Ready to ship",
  shipped: "Shipped",
  delivered: "Delivered",
};

const PROBLEMS = {
  short: "Delivered short",
  damaged: "Delivered damaged",
  refused: "Refused at the door",
  not_delivered: "Came back, not delivered",
} as const;

const isOrderStage = (stage: string): stage is OrderStage =>
  (ORDER_STAGES as ReadonlyArray<string>).includes(stage);

/** Where the line is, in words. */
const stageWords = (line: FollowedLine): string => {
  if (line.stage === "part_shipped") {
    return `Part shipped: ${formatNumber(line.despatchedQty)} of ${formatNumber(line.quantity)}`;
  }
  if (isOrderStage(line.stage)) return orderStageLabel[line.stage];
  if (line.deliveryProblem) {
    const on = line.deliveredOn ?? line.shippedOn;
    return `${PROBLEMS[line.deliveryProblem]}${line.deliveredOn && on ? `, ${formatDate(on)}` : ""}`;
  }
  // All that will ship has: a line closed short says how much of it that was.
  const closedShort =
    line.despatchedQty < line.quantity
      ? `: ${formatNumber(line.despatchedQty)} of ${formatNumber(line.quantity)}, closed short`
      : "";
  if (line.deliveredOn) return `Delivered ${formatDate(line.deliveredOn)}${closedShort}`;
  return `Shipped${line.shippedOn ? ` ${formatDate(line.shippedOn)}` : ""}${closedShort}`;
};

/** The six steps as a bar each, the ones done filled, and the one it is on in words. */
function Progress({ line }: { readonly line: FollowedLine }) {
  const at = TRACKING_STEPS.indexOf(TRACKING_STEP_OF[line.stage]);
  const delivered = line.stage === "delivered";
  return (
    <span className="col-span-2 min-w-0 leading-tight lg:col-span-1 2xl:flex 2xl:items-center 2xl:gap-3">
      <span className="flex min-w-0 flex-1 items-baseline justify-between gap-2 text-xs">
        <span
          className={cn(
            "truncate font-medium",
            line.deliveryProblem === "refused"
              ? "text-critical-ink"
              : line.deliveryProblem
                ? "text-warning-ink"
                : delivered && "text-success-ink",
          )}
        >
          {stageWords(line)}
        </span>
        <span className="text-muted-foreground shrink-0">
          <span className="sr-only">step </span>
          {at + 1} of {TRACKING_STEPS.length}
        </span>
      </span>
      <span aria-hidden className="mt-1 flex gap-1 2xl:mt-0 2xl:w-28 2xl:shrink-0">
        {TRACKING_STEPS.map((step, i) => {
          // The PO can come after the work has started: its step says so until it does.
          const missing = step === "po_received" && line.customerPo === "";
          const done = !missing && (i < at || delivered);
          return (
            <span
              key={step}
              title={missing ? "No PO yet" : STEP_LABELS[step]}
              data-step={step}
              data-state={missing ? "missing" : done ? "done" : i === at ? "current" : "todo"}
              className={cn(
                "h-1.5 flex-1 rounded-full",
                missing
                  ? "border-warning bg-warning-soft border"
                  : done
                    ? "bg-brand"
                    : i === at
                      ? "bg-brand/40 ring-brand ring-1 ring-inset"
                      : "bg-muted-foreground/15",
              )}
            />
          );
        })}
      </span>
    </span>
  );
}
