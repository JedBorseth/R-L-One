import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { FilePenLineIcon, GaugeIcon, HourglassIcon, SendIcon, TrophyIcon } from "lucide-react";
import { StatCard } from "@/components/app/page";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { formatInteger, formatMoneyCompact, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { quoteSummaryQuery } from "@/rpc/quotes";

/** Drafts, quotes waiting on customers, win rate and approvals waiting on me. */
export function QuoteStats() {
  const summaryResult = useAtomValue(quoteSummaryQuery({}));
  const summary = AsyncResult.isSuccess(summaryResult) ? summaryResult.value : undefined;

  // A failed query shows a dash rather than a skeleton that never resolves.
  const failed = AsyncResult.isFailure(summaryResult);
  const pending = (isFailed: boolean) => (isFailed ? "—" : <ValueSkeleton />);

  const seePrices = useAccess().can("prices.view");
  const sentValue = summary?.sentValue ?? 0;
  const expired = summary?.expiredCount ?? 0;
  const won = summary?.wonCount ?? 0;
  const lost = summary?.lostCount ?? 0;

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
      <StatCard
        label="Drafts in progress"
        icon={FilePenLineIcon}
        value={summary ? formatInteger(summary.draftCount) : pending(failed)}
        footer={summary && <span>not sent yet</span>}
      />
      <StatCard
        label="Waiting on customer"
        icon={SendIcon}
        value={summary ? formatInteger(summary.sentCount) : pending(failed)}
        footer={
          summary && (
            <span>
              {seePrices ? `${formatMoneyCompact(sentValue)} at top quantity` : "sent"}
              {expired > 0 && <span className="text-warning-ink"> · {expired} expired</span>}
            </span>
          )
        }
      />
      {/* Pipeline values are selling values: zero from the server without `prices.view`. */}
      {seePrices && (
        <StatCard
          label="Weighted pipeline"
          icon={GaugeIcon}
          value={
            summary ? (
              <span data-testid="weighted-pipeline">
                {formatMoneyCompact(summary.weightedValue)}
              </span>
            ) : (
              pending(AsyncResult.isFailure(summaryResult))
            )
          }
          footer={
            summary && (
              <span>
                of {formatMoneyCompact(summary.openValue)} open × win chance
                {summary.unratedCount > 0 && (
                  <span className="text-warning-ink"> · {summary.unratedCount} unrated</span>
                )}
              </span>
            )
          }
        />
      )}
      <StatCard
        label="Win rate"
        icon={TrophyIcon}
        value={
          summary ? (won + lost > 0 ? formatPercent(won / (won + lost)) : "—") : pending(failed)
        }
        footer={
          summary && (
            <span>
              {won} won · {lost} lost
            </span>
          )
        }
      />
      <StatCard
        label="Needs my approval"
        icon={HourglassIcon}
        value={
          summary ? (
            <span className={cn(summary.awaitingMyApprovalCount > 0 && "text-warning-ink")}>
              {formatInteger(summary.awaitingMyApprovalCount)}
            </span>
          ) : (
            pending(failed)
          )
        }
        footer={summary && <span>submitted and waiting for you</span>}
      />
    </div>
  );
}

function ValueSkeleton() {
  return <Skeleton role="status" aria-busy="true" aria-label="Loading" className="h-7 w-20" />;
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
