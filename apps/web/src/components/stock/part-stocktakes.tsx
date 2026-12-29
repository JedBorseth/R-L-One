import { useAtomValue } from "@effect/atom-react";
import type { PartStocktake } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type Column, DataTable } from "@/components/data-table";
import { OneLine } from "@/components/one-line";
import { Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { dateTime, qty } from "@/lib/format";
import { cn } from "@/lib/utils";
import { partStocktakesAtom } from "@/rpc/stocktakes";

const LIMIT = 50;

const signed = (value: number | null) =>
  value === null ? "—" : value > 0 ? `+${qty(value)}` : qty(value);

const columns: ReadonlyArray<Column<PartStocktake>> = [
  {
    header: "Stocktake",
    cell: (s) => (
      <Link
        to="/stock/stocktakes/$stocktakeId"
        params={{ stocktakeId: String(s.stocktakeId) }}
        className="font-mono font-medium underline-offset-4 hover:underline"
      >
        {s.stocktakeId}
      </Link>
    ),
    sort: (s) => s.stocktakeId,
  },
  {
    header: "Description",
    priority: 3,
    cell: (s) => <OneLine fill>{s.description}</OneLine>,
    sort: (s) => s.description,
    className: "w-full",
  },
  { header: "Status", cell: (s) => <StatusBadge status={s.status} />, sort: (s) => s.status },
  { header: "Location", cell: (s) => s.locationCode, sort: (s) => s.locationCode },
  { header: "Book", cell: (s) => qty(s.bookQty), numeric: true, sort: (s) => s.bookQty },
  {
    header: "Counted",
    cell: (s) =>
      s.countedQty === null ? (
        <span className="text-muted-foreground">Not counted</span>
      ) : (
        qty(s.countedQty)
      ),
    numeric: true,
    sort: (s) => s.countedQty,
  },
  {
    header: "Variance",
    cell: (s) => (
      <span
        className={cn(
          s.variance !== null && s.variance < 0 && "text-critical-ink",
          s.variance !== null && s.variance > 0 && "text-emerald-700 dark:text-emerald-300",
        )}
      >
        {signed(s.variance)}
      </span>
    ),
    numeric: true,
    sort: (s) => s.variance,
  },
  {
    header: "Last counted",
    priority: 2,
    cell: (s) => dateTime(s.lastCountedAt),
    sort: (s) => s.lastCountedAt?.toISOString(),
  },
  {
    header: "Counted by",
    priority: 3,
    cell: (s) => <OneLine>{s.lastCountedBy}</OneLine>,
    sort: (s) => s.lastCountedBy,
  },
  {
    header: "Posted",
    priority: 2,
    cell: (s) => dateTime(s.postedAt),
    sort: (s) => s.postedAt?.toISOString(),
  },
  {
    header: "Posted by",
    priority: 3,
    cell: (s) => <OneLine>{s.postedBy}</OneLine>,
    sort: (s) => s.postedBy,
  },
];

/**
 * The stocktakes a part was counted on, newest first: the old system's stocktake history on
 * spec stock (`PCKt001sa`). A count that agreed with stock leaves no movement, so this is where
 * it shows. Left out while it loads and for a part no stocktake has listed.
 */
export function PartStocktakes({ partId }: { readonly partId: number }) {
  const atom = partStocktakesAtom(partId, LIMIT);
  const result = useAtomValue(atom);
  if (AsyncResult.isInitial(result)) return null;
  if (AsyncResult.isSuccess(result) && result.value.length === 0) return null;
  return (
    <Section title="Stocktakes">
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={columns}
            rowKey={(s) => s.lineId}
            limit={LIMIT}
            empty="No stocktakes."
          />
        )}
      </QueryView>
    </Section>
  );
}
