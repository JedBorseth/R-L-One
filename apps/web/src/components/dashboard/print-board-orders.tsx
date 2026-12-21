import { useAtomValue } from "@effect/atom-react";
import type { BoardOrderKind } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowRightIcon, LayersIcon, type LucideIcon, PrinterIcon } from "lucide-react";
import { Panel } from "@/components/app/page";
import { Skeleton } from "@/components/ui/skeleton";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { workQueuesQuery } from "@/rpc/queues";

const TILES: ReadonlyArray<{
  readonly kind: BoardOrderKind;
  readonly label: string;
  readonly detail: string;
  readonly icon: LucideIcon;
}> = [
  { kind: "stock", label: "Stock board", detail: "stock sheets and re-orders", icon: LayersIcon },
  { kind: "job", label: "Job orders", detail: "board bought for jobs", icon: PrinterIcon },
];

/**
 * "Print board orders" (Trello card 67): how many board POs on each tab of the Print board
 * orders page are raised and not yet printed or sent, each opening its tab. The counts come
 * with the work queues, which leave them out (null) for staff who cannot mark POs printed.
 */
export function PrintBoardOrdersPanel({ today }: { readonly today: string }) {
  const result = useAtomValue(workQueuesQuery(today));
  if (AsyncResult.isFailure(result)) return null;
  const counts = AsyncResult.isSuccess(result) ? result.value : undefined;
  if (counts && counts.stockBoardOrdersToPrint === null) return null;
  const count = (kind: BoardOrderKind) =>
    (kind === "stock" ? counts?.stockBoardOrdersToPrint : counts?.jobBoardOrdersToPrint) ?? 0;
  return (
    <Panel title="Print board orders" description="Board POs raised, not yet printed or sent">
      {counts === undefined ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Skeleton className="h-[72px] rounded-lg" />
          <Skeleton className="h-[72px] rounded-lg" />
        </div>
      ) : (
        <ul aria-label="Print board orders" className="grid gap-3 sm:grid-cols-2">
          {TILES.map((t) => {
            const n = count(t.kind);
            const Icon = t.icon;
            return (
              <li key={t.kind}>
                <Link
                  to="/purchasing/board-orders"
                  search={{ tab: t.kind }}
                  aria-label={`${t.label} to print: ${formatInteger(n)}`}
                  className="hover:bg-muted/60 group flex h-full items-start gap-3 rounded-lg border p-3 transition-colors"
                >
                  <span
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-lg",
                      n > 0 ? "bg-warning-soft text-warning-ink" : "bg-muted text-muted-foreground",
                    )}
                  >
                    <Icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span
                        className={cn(
                          "text-xl font-semibold tracking-tight tabular",
                          n === 0 && "text-muted-foreground",
                        )}
                      >
                        {formatInteger(n)}
                      </span>
                      <ArrowRightIcon className="text-muted-foreground size-3.5 opacity-0 transition-opacity group-hover:opacity-100" />
                    </span>
                    <span className="block text-sm leading-snug font-medium">{t.label}</span>
                    <span className="text-muted-foreground block text-xs">{t.detail}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
