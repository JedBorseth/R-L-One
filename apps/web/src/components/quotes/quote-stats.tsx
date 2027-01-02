import { useAtomValue } from "@effect/atom-react";
import type { QuoteListSummary } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  FilePenLineIcon,
  GaugeIcon,
  HourglassIcon,
  type LucideIcon,
  SendIcon,
  TrophyIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { StatCard } from "@/components/app/page";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { formatInteger, formatMoneyCompact, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { quoteSummaryQuery } from "@/rpc/quotes";

/** Drafts, quotes waiting on customers, win rate and approvals waiting on me. */
export function QuoteStats() {
  const result = useAtomValue(quoteSummaryQuery({}));
  const seePrices = useAccess().can("prices.view");
  const card = (
    label: string,
    icon: LucideIcon,
    value: (totals: QuoteListSummary) => ReactNode,
    footer: (totals: QuoteListSummary) => ReactNode,
  ) => (
    <StatCard
      label={label}
      icon={icon}
      value={
        AsyncResult.isSuccess(result) ? (
          value(result.value)
        ) : // A failed query shows a dash rather than a skeleton that never resolves.
        AsyncResult.isFailure(result) ? (
          "—"
        ) : (
          <Skeleton role="status" aria-busy="true" aria-label="Loading" className="h-7 w-20" />
        )
      }
      footer={AsyncResult.isSuccess(result) && <span>{footer(result.value)}</span>}
    />
  );
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
      {card(
        "Drafts in progress",
        FilePenLineIcon,
        (q) => formatInteger(q.draftCount),
        () => "not sent yet",
      )}
      {card(
        "Waiting on customer",
        SendIcon,
        (q) => formatInteger(q.sentCount),
        (q) => (
          <>
            {seePrices ? `${formatMoneyCompact(q.sentValue)} at top quantity` : "sent"}
            {q.expiredCount > 0 && (
              <span className="text-warning-ink"> · {q.expiredCount} expired</span>
            )}
          </>
        ),
      )}
      {/* Pipeline values are selling values: zero from the server without `prices.view`. */}
      {seePrices &&
        card(
          "Weighted pipeline",
          GaugeIcon,
          (q) => <span data-testid="weighted-pipeline">{formatMoneyCompact(q.weightedValue)}</span>,
          (q) => (
            <>
              of {formatMoneyCompact(q.openValue)} open × win chance
              {q.unratedCount > 0 && (
                <span className="text-warning-ink"> · {q.unratedCount} unrated</span>
              )}
            </>
          ),
        )}
      {card(
        "Win rate",
        TrophyIcon,
        ({ wonCount: won, lostCount: lost }) =>
          won + lost > 0 ? formatPercent(won / (won + lost)) : "—",
        (q) => `${q.wonCount} won · ${q.lostCount} lost`,
      )}
      {card(
        "Needs my approval",
        HourglassIcon,
        (q) => (
          <span className={cn(q.awaitingMyApprovalCount > 0 && "text-warning-ink")}>
            {formatInteger(q.awaitingMyApprovalCount)}
          </span>
        ),
        () => "submitted and waiting for you",
      )}
    </div>
  );
}

export function QuoteStatsSkeleton() {
  return (
    <div
      className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
      role="status"
      aria-busy="true"
      aria-label="Loading"
    >
      {["a", "b", "c", "d", "e"].map((k) => (
        <div key={k} className="bg-card shadow-card h-[118px] rounded-xl p-5">
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="mt-4 h-7 w-20" />
        </div>
      ))}
    </div>
  );
}
