import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { LayersIcon, PrinterIcon } from "lucide-react";
import { Panel } from "@/components/app/page";
import { loaded, QueueTile } from "@/components/dashboard/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { workQueuesQuery } from "@/rpc/queues";

/**
 * "Print board orders" (Trello card 67): how many board POs on each tab of the Print board
 * orders page are raised and not yet printed or sent, each opening its tab. The counts come
 * with the work queues, which leave them out (null) for staff who cannot mark POs printed.
 */
export function PrintBoardOrdersPanel({ today }: { readonly today: string }) {
  const result = useAtomValue(workQueuesQuery(today));
  if (AsyncResult.isFailure(result)) return null;
  const counts = loaded(result);
  if (counts && counts.stockBoardOrdersToPrint === null) return null;
  return (
    <Panel title="Print board orders" description="Board POs raised, not yet printed or sent">
      {counts === undefined ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Skeleton className="h-[72px] rounded-lg" />
          <Skeleton className="h-[72px] rounded-lg" />
        </div>
      ) : (
        <ul aria-label="Print board orders" className="grid gap-3 sm:grid-cols-2">
          <QueueTile
            link={{ to: "/purchasing/board-orders", search: { tab: "stock" } }}
            label="Stock board"
            name="Stock board to print"
            detail="stock sheets and re-orders"
            icon={LayersIcon}
            count={counts.stockBoardOrdersToPrint ?? 0}
          />
          <QueueTile
            link={{ to: "/purchasing/board-orders", search: { tab: "job" } }}
            label="Job orders"
            name="Job orders to print"
            detail="board bought for jobs"
            icon={PrinterIcon}
            count={counts.jobBoardOrdersToPrint ?? 0}
          />
        </ul>
      )}
    </Panel>
  );
}
