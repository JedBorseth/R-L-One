import { useAtomValue } from "@effect/atom-react";
import {
  type IsoDate,
  ORDER_STAGES,
  type QuoteFollowUpDue,
  type QuoteSummary,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo } from "react";
import { Code, Panel, StatusBadge } from "@/components/app/page";
import { useMyRepCode, useRepNames } from "@/components/customers/rep-label";
import {
  AllClear,
  Figure,
  loaded,
  PanelFailed,
  PanelList,
  plural,
  QueryPanel,
  usePanelQuery,
  useRemembered,
  ViewAll,
} from "@/components/dashboard/panel";
import { OrderStageBadge, orderStageLabel } from "@/components/orders/order-stage";
import { Skeleton } from "@/components/ui/skeleton";
import { type Whose, WhoseToggle } from "@/components/whose-toggle";
import { useAccess } from "@/lib/access";
import { formatDate, formatDue, formatInteger, formatMoneyCompact, weekAhead } from "@/lib/format";
import { wholeListAtom } from "@/lib/paged-list";
import { useProposedDueDate } from "@/lib/proposed-due-date";
import { dashboardSummaryQuery } from "@/rpc/dashboard";
import { despatchKey } from "@/rpc/despatch";
import { salesOrdersKey } from "@/rpc/orders";
import { myQuoteFollowUpsAtom, readyToSendQuery } from "@/rpc/quotes";
import { leadTimesAtom } from "@/rpc/setup";

/*
 * Panels a sales rep asked for (docs/auth.md, "Dashboards"): their orders due this week and
 * how far production has got with each, the quotes ready to go out, the lead times to promise,
 * and the sent quotes due a follow-up. Each loads on its own and
 * renders nothing when the user may not call what it needs.
 */

/** How many rows a list panel shows before "View all". */
const SHOWN = 8;

/** Open orders with a line due by `dueBy`, of one rep's customers or everyone's. */
const ordersDueQuery = (dueBy: string, repCode: string | null) =>
  wholeListAtom(
    "pageSalesOrders",
    {
      status: "open",
      dueBy: dueBy as IsoDate,
      ...(repCode === null ? {} : { repCodes: [repCode] }),
    },
    {
      reactivityKeys: [salesOrdersKey, despatchKey],
      rowKey: (order) => order.orderNo,
    },
  );

/**
 * The orders a rep has to watch this week: their customers' open orders with a line due in
 * the next 7 days, late ones first, and how far production has got with each. A rep (Setup › Users)
 * sees theirs and can switch to everyone's; anyone else sees everyone's.
 */
export function MyOrdersPanel({ today }: { readonly today: string }) {
  const myRep = useMyRepCode();
  const repNames = useRepNames();
  const [chosen, choose] = useRemembered<Whose>("my-orders", "mine", "everyone");
  const mine = !!myRep && chosen === "mine";
  const dueBy = weekAhead(today);
  const atom = useMemo(
    () => (myRep === undefined ? null : ordersDueQuery(dueBy, mine ? myRep : null)),
    [dueBy, mine, myRep],
  );
  return (
    <Panel
      title={mine ? "My orders this week" : "Orders this week"}
      description={`${mine ? `${repNames.get(myRep) ?? myRep}'s open orders` : "Open orders"} due by ${formatDate(dueBy)} or late, and where production has got to`}
      action={
        <div className="flex items-center gap-1">
          {myRep && <WhoseToggle label="Whose orders" whose={chosen} onChange={choose} />}
          <ViewAll
            to="/orders"
            search={myRep && !mine ? { view: "week", rep: "all" } : { view: "week" }}
          />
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
        ? [...result.value].sort(
            (a, b) => (a.nextDueOn ?? "").localeCompare(b.nextDueOn ?? "") || a.orderNo - b.orderNo,
          )
        : undefined,
    [result],
  );
  if (AsyncResult.isFailure(result)) return <PanelFailed />;
  if (!orders) return <ListSkeleton />;
  if (orders.length === 0) {
    return (
      <AllClear height="h-32">
        {mine ? "None of your orders is due this week." : "No order is due this week."}
      </AllClear>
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
      <PanelList
        label="Orders due this week"
        rows={orders.slice(0, SHOWN)}
        rowKey={(o) => o.orderNo}
        link={(o) => ({ to: "/orders/$orderNo", params: { orderNo: String(o.orderNo) } })}
      >
        {(o) => (
          <>
            <Code>{o.orderNo}</Code>
            <Who name={o.customerName} about={o.customerPo && `PO ${o.customerPo}`} />
            {o.nextDueOn !== null && (
              <span
                className={
                  o.nextDueOn < today
                    ? "text-warning-ink text-xs tabular"
                    : "text-muted-foreground text-xs tabular"
                }
              >
                {formatDate(o.nextDueOn)} · {formatDue(o.nextDueOn, today)}
              </span>
            )}
            <OrderStageBadge stage={o.stage} />
          </>
        )}
      </PanelList>
      {orders.length > SHOWN && (
        <p className="text-muted-foreground text-xs">
          {formatInteger(orders.length - SHOWN)} more in View all.
        </p>
      )}
    </div>
  );
}

/** Whose a row is, and what about it. */
const Who = ({ name, about }: { readonly name: string; readonly about: string | null }) => (
  <span className="min-w-0 flex-1 truncate">
    {name}
    {about && <span className="text-muted-foreground"> · {about}</span>}
  </span>
);

const quoteLink = ({ quoteNo }: { readonly quoteNo: number }) =>
  ({ to: "/quotes/$quoteNo", params: { quoteNo: String(quoteNo) } }) as const;
const quoteFor = (q: QuoteSummary | QuoteFollowUpDue) =>
  q.customerName ?? q.customerCode ?? "No customer";

/**
 * Drafts that can go to the customer now: priced, and approved or not needing approval. The
 * viewer's own quotes (those they started) unless they switch to everyone's, like Quote
 * follow-ups beside it.
 */
export function ReadyToSendPanel() {
  const { can } = useAccess();
  const [whose, choose] = useRemembered<Whose>("ready-to-send", "mine", "everyone");
  const mine = whose === "mine";
  const result = usePanelQuery("listQuotes", () => readyToSendQuery(mine));
  const count = loaded(result)?.length;
  return (
    <QueryPanel
      result={result}
      title="Ready to send"
      description={
        count === undefined
          ? "Approved quotes not sent yet"
          : `${plural(count, "quote")}${mine ? " of yours" : ""} approved or not needing approval, not sent yet`
      }
      action={
        <div className="flex items-center gap-1">
          <WhoseToggle label="Whose quotes" whose={whose} onChange={choose} />
          <ViewAll to="/quotes" search={{ tab: "draft" }} />
        </div>
      }
      loading={<ListSkeleton />}
    >
      {(quotes) =>
        quotes.length === 0 ? (
          <AllClear height="h-32">
            {mine ? "None of your quotes is waiting to go out." : "No quote is waiting to go out."}
          </AllClear>
        ) : (
          <PanelList
            label="Quotes ready to send"
            rows={quotes.slice(0, SHOWN)}
            rowKey={(q) => q.quoteNo}
            link={quoteLink}
          >
            {(q) => (
              <>
                <Code>{q.reference}</Code>
                <Who name={quoteFor(q)} about={q.title} />
                {q.approvalStatus === "approved" && (
                  <StatusBadge tone="success">Approved</StatusBadge>
                )}
                {can("prices.view") && q.topTotal !== null && (
                  <span className="text-muted-foreground text-xs tabular">
                    {formatMoneyCompact(q.topTotal)}
                  </span>
                )}
              </>
            )}
          </PanelList>
        )
      }
    </QueryPanel>
  );
}

/**
 * The lead times to promise: the days a new order line, and an order raised from a quote, is
 * proposed due in (Setup › Document numbers), and how busy the plant is.
 */
export function LeadTimesPanel({ today }: { readonly today: string }) {
  const { canCall } = useAccess();
  const result = useAtomValue(leadTimesAtom);
  const set = loaded(result);
  const daily = loaded(usePanelQuery("dashboardSummary", () => dashboardSummaryQuery(today)));
  const dueOn = useProposedDueDate(today);
  return (
    <QueryPanel
      result={result}
      title="Lead times"
      description={
        set ? `Set ${formatDate(set.updatedAt)} on Setup › Document numbers` : "What to promise"
      }
      action={canCall("listNumberSequences") && <ViewAll to="/setup/sequences">Change</ViewAll>}
      loading={<ListSkeleton />}
    >
      {(lead) => (
        <dl className="grid gap-4 sm:grid-cols-2" aria-label="Lead times">
          <Figure
            label="New orders"
            value={lead.salesDays > 0 ? plural(lead.salesDays, "day") : "Not set"}
            detail={
              lead.salesDays > 0 ? (
                dueOn === null ? (
                  <ValueSkeleton />
                ) : (
                  `Taken today: due ${formatDate(dueOn)}`
                )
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
          {daily !== null && (
            <Figure
              label="In the plant"
              value={
                daily ? plural(daily.jobs.open + daily.jobs.inProgress, "job") : <ValueSkeleton />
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
    </QueryPanel>
  );
}

/**
 * The signed-in user's sent quotes due a follow-up, in two groups: the first chase and the
 * second (quoting settings), each most recently sent first.
 */
export function QuoteFollowUpsPanel({ today }: { readonly today: string }) {
  const result = usePanelQuery("listMyQuoteFollowUps", () => myQuoteFollowUpsAtom);
  const count = loaded(result)?.due.length;
  return (
    <QueryPanel
      result={result}
      title="Quote follow-ups"
      description={
        count === undefined
          ? "Sent quotes to chase"
          : `${plural(count, "sent quote")} of yours to chase`
      }
      action={<ViewAll to="/quotes" search={{ tab: "sent" }} />}
      loading={<ListSkeleton />}
    >
      {({ due, firstDays, secondDays }) =>
        due.length === 0 ? (
          <AllClear height="h-32">No quote is due a follow-up.</AllClear>
        ) : (
          <div className="space-y-4">
            <FollowUps
              label={afterLabel(firstDays, "First follow-up")}
              items={due.filter((d) => d.round === 1)}
              today={today}
            />
            <FollowUps
              label={afterLabel(secondDays, "Second follow-up")}
              items={due.filter((d) => d.round === 2)}
              today={today}
            />
          </div>
        )
      }
    </QueryPanel>
  );
}

/** "First follow-up: 5 days after sending" from the quoting settings. */
const afterLabel = (days: number, name: string) =>
  days > 0 ? `${name}: ${plural(days, "working day")} after sending` : name;

function FollowUps({
  label,
  items,
  today,
}: {
  readonly label: string;
  readonly items: ReadonlyArray<QuoteFollowUpDue>;
  readonly today: string;
}) {
  if (items.length === 0) return null;
  return (
    <section aria-label={label}>
      <h3 className="text-muted-foreground mb-1 text-xs font-medium">
        {label} · {items.length}
      </h3>
      <PanelList rows={items.slice(0, SHOWN)} rowKey={(item) => item.taskId} link={quoteLink}>
        {(item) => (
          <>
            <Code>{item.reference}</Code>
            <Who name={quoteFor(item)} about={item.title} />
            <span
              className={
                item.dueOn < today ? "text-warning-ink text-xs" : "text-muted-foreground text-xs"
              }
            >
              {item.sentAt ? `Sent ${formatDate(item.sentAt)}` : `Due ${formatDate(item.dueOn)}`}
            </span>
          </>
        )}
      </PanelList>
    </section>
  );
}

const ListSkeleton = () => (
  <div className="space-y-2">
    {[0, 1, 2].map((i) => (
      <Skeleton key={i} className="h-6 w-full" />
    ))}
  </div>
);

const ValueSkeleton = () => <Skeleton className="h-7 w-20" />;
