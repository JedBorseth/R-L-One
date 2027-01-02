import { useAtomValue } from "@effect/atom-react";
import type { JobCloseOut } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Panel } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { fillColumn, OneLine } from "@/components/one-line";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger, formatNumber } from "@/lib/format";
import { describePartNo } from "@/lib/units";
import { queryIf } from "@/rpc/allowed";
import { jobCloseOutsQuery } from "@/rpc/close-out";

/** The job's reconciliations, newest first; nothing when it has none. */
export function ReconciliationsPanel({ woNo }: { readonly woNo: number }) {
  const { canCall } = useAccess();
  const result = useAtomValue(queryIf(canCall("listJobCloseOuts"), () => jobCloseOutsQuery(woNo)));
  const rows = AsyncResult.getOrElse(result, () => null) ?? [];
  if (rows.length === 0) return null;
  return (
    <Panel title="Reconciliations" description="Planned against what really happened, as saved">
      <Table className={condensedTable}>
        <TableHeader>
          <TableRow>
            <TableHead>On</TableHead>
            <TableHead>By</TableHead>
            <TableHead>Board</TableHead>
            {["Sheets", "Good", "Scrap", "Pallets", "Unaccounted"].map((name) => (
              <TableHead key={name} className="text-right">
                {name}
              </TableHead>
            ))}
            <TableHead>Reason</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <ReconciliationRow key={r.id} row={r} />
          ))}
        </TableBody>
      </Table>
    </Panel>
  );
}

const fromTo = (before: number, after: number) =>
  before === after ? formatNumber(after) : `${formatNumber(before)} → ${formatNumber(after)}`;

const Figure = ({ children }: { readonly children: string }) => (
  <TableCell className="text-right tabular-nums">{children}</TableCell>
);

function ReconciliationRow({ row }: { readonly row: JobCloseOut }) {
  return (
    <TableRow>
      <TableCell className="tabular">{formatDate(row.createdAt)}</TableCell>
      <TableCell>
        <OneLine className="max-w-36">{row.createdBy}</OneLine>
      </TableCell>
      <TableCell>
        <span data-whole="">
          {row.actualBoardPartNo === null ? "—" : describePartNo(row.actualBoardPartNo)}
        </span>
        {row.boardSwitched && (
          <Badge variant="outline" className="ml-2">
            Substitute
          </Badge>
        )}
      </TableCell>
      <Figure>{fromTo(row.issuedSheets, row.actualSheets)}</Figure>
      <Figure>{fromTo(row.bookedGood, row.actualGood)}</Figure>
      <Figure>{fromTo(row.bookedScrap, row.actualScrap)}</Figure>
      <Figure>{fromTo(row.bookedPallets, row.actualPallets)}</Figure>
      <Figure>
        {row.unaccounted === null
          ? "—"
          : `${formatInteger(row.unaccounted)}${row.variancePct !== null ? ` (${formatNumber(row.variancePct)}%)` : ""}`}
      </Figure>
      <TableCell className={fillColumn}>
        <OneLine fill>{row.reason}</OneLine>
      </TableCell>
    </TableRow>
  );
}
