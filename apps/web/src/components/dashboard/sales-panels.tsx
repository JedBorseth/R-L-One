import { useAtomValue } from "@effect/atom-react";
import { addLeadDays, type QuoteFollowUpDue, type QuoteSummary } from "@rl-one/domain";
import { Link, useRouteContext } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Code, Panel, StatusBadge } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger, formatMoneyCompact } from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import { dashboardSummaryQuery } from "@/rpc/dashboard";
import { myQuoteFollowUpsAtom, readyToSendQuery } from "@/rpc/quotes";
import { quotingSetupAtom } from "@/rpc/quoting-setup";
import { leadTimesAtom } from "@/rpc/setup";

/*
 * Panels a sales rep asked for (docs/auth.md, "Dashboards"): the quotes ready to go out, the
 * lead times to promise, and the sent quotes due a follow-up. Each loads on its own and
 * renders nothing when the user may not call what it needs.
 */

/** How many rows a list panel shows before "View all". */
const SHOWN = 8;

const row = "hover:bg-muted/60 flex items-baseline gap-2 rounded-md px-2 py-1.5 text-sm";

type Whose = "mine" | "everyone";

/** Whose quotes Ready to send lists, kept in this browser per user (default: their own). */
const whoseKey = (userId: string) => `rl-one:ready-to-send:${userId}`;
const readWhose = (userId: string): Whose => {
  // Storage can be blocked, so every access may throw.
  try {
    return localStorage.getItem(whoseKey(userId)) === "everyone" ? "everyone" : "mine";
  } catch {
    return "mine";
  }
};
const storeWhose = (userId: string, whose: Whose) => {
  try {
    localStorage.setItem(whoseKey(userId), whose);
  } catch {
    // The panel works without remembering.
  }
};

/**
 * Drafts that can go to the customer now: priced, and approved or not needing approval. The
 * viewer's own quotes (those they started) unless they switch to everyone's, like Quote
 * follow-ups beside it.
 */
export function ReadyToSendPanel() {
  const { can, canCall } = useAccess();
  const { user } = useRouteContext({ from: "/_staff" });
  const [whose, setWhose] = useState<Whose>(() => readWhose(user.id));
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
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            aria-label="Whose quotes"
            value={whose}
            onValueChange={(v) => {
              if (v !== "mine" && v !== "everyone") return;
              setWhose(v);
              storeWhose(user.id, v);
            }}
          >
            <ToggleGroupItem value="mine" className="h-7 px-2 text-xs">
              Mine
            </ToggleGroupItem>
            <ToggleGroupItem value="everyone" className="h-7 px-2 text-xs">
              Everyone
            </ToggleGroupItem>
          </ToggleGroup>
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
