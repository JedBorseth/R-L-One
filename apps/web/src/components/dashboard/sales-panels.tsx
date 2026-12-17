import { useAtomValue } from "@effect/atom-react";
import {
  addLeadDays,
  type IsoDate,
  ORDER_STAGES,
  type QuoteFollowUpDue,
  type QuoteSummary,
  type SalesOrderSummary,
} from "@rl-one/domain";
import { Link, useRouteContext } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowRightIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { Code, Panel, StatusBadge } from "@/components/app/page";
import { useMyRepCode, useRepNames } from "@/components/customers/rep-label";
import { OrderStageBadge, orderStageLabel } from "@/components/orders/order-stage";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAccess } from "@/lib/access";
import {
  formatDate,
  formatDayMonth,
  formatDue,
  formatInteger,
  formatMoneyCompact,
  weekAhead,
} from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import { dashboardSummaryQuery } from "@/rpc/dashboard";
import { despatchKey } from "@/rpc/despatch";
import { ORDER_PAGE_LIMIT, salesOrdersKey } from "@/rpc/orders";
import { myQuoteFollowUpsAtom, readyToSendQuery } from "@/rpc/quotes";
import { quotingSetupAtom } from "@/rpc/quoting-setup";
import { leadTimesAtom } from "@/rpc/setup";
import { RlOneClient } from "@/rpc-client";

/*
 * Panels a sales rep asked for (docs/auth.md, "Dashboards"): their orders due this week and
 * how far production has got with each, the quotes ready to go out, the lead times to promise,
 * and the sent quotes due a follow-up. Each loads on its own and
 * renders nothing when the user may not call what it needs.
 */

/** How many rows a list panel shows before "View all". */
const SHOWN = 8;

const row = "hover:bg-muted/60 flex items-baseline gap-2 rounded-md px-2 py-1.5 text-sm";

type Whose = "mine" | "everyone";

/** A panel that shows the viewer's own or everyone's. */
type WhosePanel = "ready-to-send" | "my-orders";

/** Whose a panel lists, kept in this browser per user (default: their own). */
const whoseKey = (panel: WhosePanel, userId: string) => `rl-one:${panel}:${userId}`;
const readWhose = (panel: WhosePanel, userId: string): Whose => {
  // Storage can be blocked, so every access may throw.
  try {
    return localStorage.getItem(whoseKey(panel, userId)) === "everyone" ? "everyone" : "mine";
  } catch {
    return "mine";
  }
};
const storeWhose = (panel: WhosePanel, userId: string, whose: Whose) => {
  try {
    localStorage.setItem(whoseKey(panel, userId), whose);
  } catch {
    // The panel works without remembering.
  }
};

/** Mine / Everyone, for a panel's header. */
function WhoseToggle({
  label,
  whose,
  onChange,
}: {
  readonly label: string;
  readonly whose: Whose;
  readonly onChange: (whose: Whose) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      aria-label={label}
      value={whose}
      onValueChange={(v) => {
        if (v === "mine" || v === "everyone") onChange(v);
      }}
    >
      <ToggleGroupItem value="mine" className="h-7 px-2 text-xs">
        Mine
      </ToggleGroupItem>
      <ToggleGroupItem value="everyone" className="h-7 px-2 text-xs">
        Everyone
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

/** Open orders with a line due by `dueBy`, of one rep's customers or everyone's. */
const ordersDueQuery = (dueBy: string, repCode: string | null) =>
  RlOneClient.query(
    "pageSalesOrders",
    {
      status: "open",
      dueBy: dueBy as IsoDate,
      ...(repCode === null ? {} : { repCodes: [repCode] }),
      limit: ORDER_PAGE_LIMIT,
    },
    { reactivityKeys: [salesOrdersKey, despatchKey] },
  );

/**
 * The orders a rep has to watch this week: their customers' open orders with a line due in
 * the next 7 days, late ones first, and how far production has got with each. A rep (Setup › Users)
 * sees theirs and can switch to everyone's; anyone else sees everyone's.
 */
export function MyOrdersPanel({ today }: { readonly today: string }) {
  const { user } = useRouteContext({ from: "/_staff" });
  const myRep = useMyRepCode();
  const repNames = useRepNames();
  const [chosen, setChosen] = useState<Whose>(() => readWhose("my-orders", user.id));
  const mine = myRep ? chosen === "mine" : false;
  const dueBy = weekAhead(today);
  const atom = useMemo(
    () => (myRep === undefined ? null : ordersDueQuery(dueBy, mine ? myRep : null)),
    [dueBy, mine, myRep],
  );
  return (
    <Panel
      title={mine ? "My orders this week" : "Orders this week"}
      description={
        mine && myRep
          ? `${repNames.get(myRep) ?? myRep}'s open orders due by ${formatDate(dueBy)} or late, and where production has got to`
          : `Open orders due by ${formatDate(dueBy)} or late, and where production has got to`
      }
      action={
        <div className="flex items-center gap-1">
          {myRep && (
            <WhoseToggle
              label="Whose orders"
              whose={chosen}
              onChange={(v) => {
                setChosen(v);
                storeWhose("my-orders", user.id, v);
              }}
            />
          )}
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground -mr-2 h-7 gap-1 px-2"
            asChild
          >
            <Link
              to="/orders"
              search={myRep && !mine ? { view: "week", rep: "all" } : { view: "week" }}
            >
              View all
              <ArrowRightIcon className="size-3.5" />
            </Link>
          </Button>
        </div>
      }
    >
      {atom === null ? <ListSkeleton /> : <OrdersDue atom={atom} today={today} mine={mine} />}
      {myRep === null && (
        <p className="text-muted-foreground mt-3 text-xs">
          To see only your customers' orders here, ask an admin to set your sales rep in Setup ›
          Users.
        </p>
      )}
    </Panel>
  );
}

function OrdersDue({
  atom,
  today,
  mine,
}: {
  readonly atom: ReturnType<typeof ordersDueQuery>;
  readonly today: string;
  readonly mine: boolean;
}) {
  const result = useAtomValue(atom);
  const orders = useMemo(
    () =>
      AsyncResult.isSuccess(result)
        ? [...result.value.rows].sort(
            (a, b) => (a.nextDueOn ?? "").localeCompare(b.nextDueOn ?? "") || a.orderNo - b.orderNo,
          )
        : undefined,
    [result],
  );
  if (AsyncResult.isFailure(result)) return <Failed />;
  if (!orders) return <ListSkeleton />;
  if (orders.length === 0) {
    return (
      <Empty>{mine ? "None of your orders is due this week." : "No order is due this week."}</Empty>
    );
  }
  const late = orders.filter((o) => o.nextDueOn !== null && o.nextDueOn < today).length;
  const stages = ORDER_STAGES.map((stage) => ({
    stage,
    count: orders.filter((o) => o.stage === stage).length,
  })).filter((s) => s.count > 0);
  return (
    <div className="space-y-3">
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Orders this week by stage">
        <li>
          <span className="font-semibold tabular">{formatInteger(orders.length)}</span>{" "}
          <span className="text-muted-foreground">due</span>
        </li>
        {late > 0 && (
          <li className="text-warning-ink">
            <span className="font-semibold tabular">{formatInteger(late)}</span> late
          </li>
        )}
        {stages.map(({ stage, count }) => (
          <li key={stage}>
            <span className="font-semibold tabular">{formatInteger(count)}</span>{" "}
            <span className="text-muted-foreground">{orderStageLabel[stage].toLowerCase()}</span>
          </li>
        ))}
      </ul>
      <ul className="-mx-2" aria-label="Orders due this week">
        {orders.slice(0, SHOWN).map((o) => (
          <li key={o.orderNo}>
            <OrderDueRow order={o} today={today} />
          </li>
        ))}
      </ul>
      {orders.length > SHOWN && (
        <p className="text-muted-foreground text-xs">
          {formatInteger(orders.length - SHOWN)} more in View all.
        </p>
      )}
    </div>
  );
}

function OrderDueRow({
  order,
  today,
}: {
  readonly order: SalesOrderSummary;
  readonly today: string;
}) {
  const due = order.nextDueOn;
  const late = due !== null && due < today;
  return (
    <Link to="/orders/$orderNo" params={{ orderNo: String(order.orderNo) }} className={row}>
      <Code>{order.orderNo}</Code>
      <span className="min-w-0 flex-1 truncate">
        {order.customerName}
        {order.customerPo && (
          <span className="text-muted-foreground"> · PO {order.customerPo}</span>
        )}
      </span>
      {due !== null && (
        <span
          className={
            late ? "text-warning-ink text-xs tabular" : "text-muted-foreground text-xs tabular"
          }
        >
          {formatDayMonth(due)} · {formatDue(due, today)}
        </span>
      )}
      <OrderStageBadge stage={order.stage} />
    </Link>
  );
}

/**
 * Drafts that can go to the customer now: priced, and approved or not needing approval. The
 * viewer's own quotes (those they started) unless they switch to everyone's, like Quote
 * follow-ups beside it.
 */
export function ReadyToSendPanel() {
  const { can, canCall } = useAccess();
  const { user } = useRouteContext({ from: "/_staff" });
  const [whose, setWhose] = useState<Whose>(() => readWhose("ready-to-send", user.id));
  const mine = whose === "mine";
  const result = useAtomValue(queryIf(canCall("listQuotes"), () => readyToSendQuery(mine)));
  const quotes = AsyncResult.isSuccess(result) ? result.value : undefined;
  if (quotes === null) return null;
  return (
    <Panel
      title="Ready to send"
      description={
        quotes
          ? `${plural(quotes.length, mine ? "quote of yours" : "quote", mine ? "quotes of yours" : "quotes")} approved or not needing approval, not sent yet`
          : "Approved quotes not sent yet"
      }
      action={
        <div className="flex items-center gap-1">
          <WhoseToggle
            label="Whose quotes"
            whose={whose}
            onChange={(v) => {
              setWhose(v);
              storeWhose("ready-to-send", user.id, v);
            }}
          />
          <ViewAll to="/quotes" search={{ tab: "draft" }} />
        </div>
      }
    >
      {AsyncResult.isFailure(result) ? (
        <Failed />
      ) : !quotes ? (
        <ListSkeleton />
      ) : quotes.length === 0 ? (
        <Empty>
          {mine ? "None of your quotes is waiting to go out." : "No quote is waiting to go out."}
        </Empty>
      ) : (
        <ul className="-mx-2" aria-label="Quotes ready to send">
          {quotes.slice(0, SHOWN).map((q) => (
            <li key={q.quoteNo}>
              <QuoteRow quote={q} showMoney={can("prices.view")} />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function QuoteRow({
  quote,
  showMoney,
}: {
  readonly quote: QuoteSummary;
  readonly showMoney: boolean;
}) {
  return (
    <Link to="/quotes/$quoteNo" params={{ quoteNo: String(quote.quoteNo) }} className={row}>
      <Code>{quote.reference}</Code>
      <span className="min-w-0 flex-1 truncate">
        {quote.customerName ?? quote.customerCode ?? "No customer"}
        {quote.title && <span className="text-muted-foreground"> · {quote.title}</span>}
      </span>
      {quote.approvalStatus === "approved" && <StatusBadge tone="success">Approved</StatusBadge>}
      {showMoney && quote.topTotal !== null && (
        <span className="text-muted-foreground text-xs tabular">
          {formatMoneyCompact(quote.topTotal)}
        </span>
      )}
    </Link>
  );
}

/**
 * The lead times to promise: the days a new order line is proposed due in (Setup › Document
 * numbers), the lead time printed on quotes (quoting settings), and how busy the plant is.
 */
export function LeadTimesPanel({ today }: { readonly today: string }) {
  const { canCall } = useAccess();
  const leadResult = useAtomValue(leadTimesAtom);
  const setupResult = useAtomValue(queryIf(canCall("getQuotingSetup"), () => quotingSetupAtom));
  const dailyResult = useAtomValue(
    queryIf(canCall("dashboardSummary"), () => dashboardSummaryQuery(today)),
  );
  const lead = AsyncResult.isSuccess(leadResult) ? leadResult.value : undefined;
  const setup = AsyncResult.isSuccess(setupResult) ? setupResult.value : undefined;
  const daily = AsyncResult.isSuccess(dailyResult) ? dailyResult.value : undefined;
  return (
    <Panel
      title="Lead times"
      description={
        lead ? `Set ${formatDate(lead.updatedAt)} on Setup › Document numbers` : "What to promise"
      }
      action={
        canCall("listNumberSequences") ? (
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground -mr-2 h-7 gap-1 px-2"
            asChild
          >
            <Link to="/setup/sequences">
              Change
              <ArrowRightIcon className="size-3.5" />
            </Link>
          </Button>
        ) : undefined
      }
    >
      {AsyncResult.isFailure(leadResult) ? (
        <Failed />
      ) : !lead ? (
        <ListSkeleton />
      ) : (
        <dl className="grid gap-4 sm:grid-cols-3" aria-label="Lead times">
          <Figure
            label="New orders"
            value={lead.salesDays > 0 ? plural(lead.salesDays, "day", "days") : "Not set"}
            detail={
              lead.salesDays > 0 ? (
                `Taken today: due ${formatDate(addLeadDays(today, lead.salesDays))}`
              ) : canCall("setLeadTimes") && canCall("listNumberSequences") ? (
                <>
                  Due dates are typed on each order.{" "}
                  <Link to="/setup/sequences" className="text-foreground underline">
                    Set it on Setup › Document numbers
                  </Link>
                </>
              ) : (
                "Due dates are typed on each order until someone sets it on Setup › Document numbers"
              )
            }
          />
          {setup !== null && (
            <Figure
              label="On quotes"
              value={setup ? plural(setup.settings.leadTimeDays, "day", "days") : <ValueSkeleton />}
              detail="Printed on the customer's quote"
            />
          )}
          {daily !== null && (
            <Figure
              label="In the plant"
              value={
                daily ? (
                  plural(daily.jobs.open + daily.jobs.inProgress, "job", "jobs")
                ) : (
                  <ValueSkeleton />
                )
              }
              detail={
                daily
                  ? `${formatInteger(daily.jobs.inProgress)} running · ${formatInteger(daily.lateJobs.count)} past due`
                  : " "
              }
            />
          )}
        </dl>
      )}
    </Panel>
  );
}

function Figure({
  label,
  value,
  detail,
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly detail: ReactNode;
}) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs font-medium">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tracking-tight tabular">{value}</dd>
      <dd className="text-muted-foreground mt-0.5 text-xs">{detail}</dd>
    </div>
  );
}

/**
 * The signed-in user's sent quotes due a follow-up, in two groups: the first chase and the
 * second (quoting settings), each most recently sent first.
 */
export function QuoteFollowUpsPanel({ today }: { readonly today: string }) {
  const { canCall } = useAccess();
  const result = useAtomValue(queryIf(canCall("listMyQuoteFollowUps"), () => myQuoteFollowUpsAtom));
  const data = AsyncResult.isSuccess(result) ? result.value : undefined;
  if (data === null) return null;
  const groups = data
    ? (
        [
          { round: 1, label: afterLabel(data.firstDays, "First follow-up") },
          { round: 2, label: afterLabel(data.secondDays, "Second follow-up") },
        ] as const
      )
        .map((g) => ({ ...g, items: data.due.filter((d) => d.round === g.round) }))
        .filter((g) => g.items.length > 0)
    : [];
  return (
    <Panel
      title="Quote follow-ups"
      description={
        data
          ? `${plural(data.due.length, "sent quote", "sent quotes")} of yours to chase`
          : "Sent quotes to chase"
      }
      action={<ViewAll to="/quotes" search={{ tab: "sent" }} />}
    >
      {AsyncResult.isFailure(result) ? (
        <Failed />
      ) : !data ? (
        <ListSkeleton />
      ) : data.due.length === 0 ? (
        <Empty>No quote is due a follow-up.</Empty>
      ) : (
        <div className="space-y-4">
          {groups.map((group) => (
            <section key={group.round} aria-label={group.label}>
              <h3 className="text-muted-foreground mb-1 text-xs font-medium">
                {group.label} · {group.items.length}
              </h3>
              <ul className="-mx-2">
                {group.items.slice(0, SHOWN).map((item) => (
                  <li key={item.taskId}>
                    <FollowUpRow item={item} today={today} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Panel>
  );
}

function FollowUpRow({ item, today }: { readonly item: QuoteFollowUpDue; readonly today: string }) {
  const late = item.dueOn < today;
  return (
    <Link to="/quotes/$quoteNo" params={{ quoteNo: String(item.quoteNo) }} className={row}>
      <Code>{item.reference}</Code>
      <span className="min-w-0 flex-1 truncate">
        {item.customerName ?? item.customerCode ?? "No customer"}
        {item.title && <span className="text-muted-foreground"> · {item.title}</span>}
      </span>
      <span className={late ? "text-warning-ink text-xs" : "text-muted-foreground text-xs"}>
        {item.sentAt ? `Sent ${formatDate(item.sentAt)}` : `Due ${formatDate(item.dueOn)}`}
      </span>
    </Link>
  );
}

/** "First follow-up: 5 days after sending" from the quoting settings. */
const afterLabel = (days: number, name: string) =>
  days > 0 ? `${name}: ${plural(days, "working day", "working days")} after sending` : name;

function ViewAll({
  to,
  search,
}: {
  readonly to: "/quotes";
  readonly search: { readonly tab: "draft" | "sent" };
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="text-muted-foreground -mr-2 h-7 gap-1 px-2"
      asChild
    >
      <Link to={to} search={search}>
        View all
        <ArrowRightIcon className="size-3.5" />
      </Link>
    </Button>
  );
}

function Empty({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex h-32 flex-col items-center justify-center gap-2 text-center">
      <StatusBadge tone="success">All clear</StatusBadge>
      <p className="text-muted-foreground text-sm">{children}</p>
    </div>
  );
}

function Failed() {
  return (
    <p className="text-critical-ink py-6 text-center text-sm">
      This couldn't load. Try reloading the page.
    </p>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-2">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-6 w-full" />
      ))}
    </div>
  );
}

function ValueSkeleton() {
  return <Skeleton className="h-7 w-20" />;
}

const plural = (n: number, one: string, many: string) =>
  `${formatInteger(n)} ${n === 1 ? one : many}`;
