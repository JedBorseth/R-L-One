import { type MinimumStockLine, type MinimumStockMode, unitCount } from "@rl-one/domain";
import { minimumStockModes, stockPartKinds } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { SelectFilter } from "@/components/filters";
import { CustomerCell } from "@/components/purchasing/cells";
import { QueryView } from "@/components/query-view";
import type { ReportColumn } from "@/components/report/report";
import { quantity } from "@/components/report/report-columns";
import {
  FinishedPartsFilter,
  partsCriteria,
  partsPayload,
} from "@/components/report/stock-filters";
import { StockReportPage, StockReportResult } from "@/components/report/stock-report";
import { useReportSearch } from "@/components/report/use-report-search";
import { categoryLabels } from "@/components/stock/model";
import { SheetPartLink } from "@/components/stock/sheet-part-link";
import { Badge } from "@/components/ui/badge";
import { label } from "@/lib/format";
import { literal, searchParams, string } from "@/lib/search-params";
import { describePartNo } from "@/lib/units";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

export const Route = createFileRoute("/_staff/reports/minimum-stock")({
  validateSearch: searchParams({
    mode: literal(minimumStockModes),
    kind: literal(stockPartKinds),
    customer: string,
    from: string,
    to: string,
    style: string,
  }),
  component: MinimumStockPage,
});

const modeLabels: Record<MinimumStockMode, string> = {
  available: "Free + on order below minimum (board: less what jobs need)",
  physical: "Physical stock below minimum",
  availableLessOrders: "Free + on order less what orders still need below minimum",
  all: "Every part with a minimum",
};

const columns: ReadonlyArray<ReportColumn<MinimumStockLine>> = [
  {
    header: "Part",
    value: (l) => l.partNo,
    cell: (l) => <SheetPartLink part={l} />,
  },
  { header: "Type", value: (l) => categoryLabels[l.category] },
  {
    header: "Description",
    value: (l) => describePartNo(l.description),
    className: "max-w-xs truncate",
  },
  {
    header: "Customer",
    value: (l) => [l.customerCode, l.customerName].filter(Boolean).join(" ") || null,
    cell: (l) => <CustomerCell code={l.customerCode} name={l.customerName} />,
  },
  { header: "Unit", value: (l) => l.unitCode, cell: (l) => unitCount(l.unitCode) },
  { header: "Minimum", value: (l) => l.minStock, ...quantity },
  { header: "Re-order level", value: (l) => l.reorderLevel, ...quantity },
  { header: "Physical", value: (l) => l.physical, ...quantity },
  { header: "Free", value: (l) => l.free, ...quantity },
  { header: "On order", value: (l) => l.onOrder, ...quantity },
  { header: "Required", value: (l) => l.required, ...quantity },
  { header: "Shortfall", value: (l) => l.shortfall, ...quantity },
  {
    header: "Re-order",
    value: (l) => (l.toReorder ? "Re-order" : ""),
    cell: (l) => (l.toReorder ? <Badge variant="destructive">Re-order</Badge> : null),
  },
];

function MinimumStockPage() {
  const [search, setSearch] = useReportSearch(Route);

  const mode = search.mode ?? "available";
  const atom = RlOneClient.query(
    "minimumStockList",
    {
      mode,
      ...(search.kind ? { kind: search.kind } : {}),
      ...partsPayload(search),
    },
    { reactivityKeys: [stockKey] },
  );

  return (
    <StockReportPage
      title="Minimum stock list"
      description="Stocked parts against their minimum and re-order levels: the re-order list. A part is flagged to re-order when it is below its minimum, or at or below its re-order level. On order is for stock, not for a job. Required is open order lines for finished parts, open jobs' sheets for board and pounds for rolls, and what open kits need, whether or not stock is held for them."
      filters={
        <>
          <SelectFilter
            label="Show"
            value={search.mode === "available" ? undefined : search.mode}
            options={[
              ["physical", modeLabels.physical],
              ["availableLessOrders", modeLabels.availableLessOrders],
              ["all", modeLabels.all],
            ]}
            allLabel={modeLabels.available}
            onChange={(value) => setSearch({ mode: value })}
          />
          <SelectFilter
            label="Kind"
            value={search.kind}
            options={stockPartKinds}
            onChange={(value) => setSearch({ kind: value })}
          />
          <FinishedPartsFilter search={search} setSearch={setSearch} />
        </>
      }
    >
      <QueryView atom={atom}>
        {(rows) => (
          <StockReportResult
            name="minimum-stock"
            rows={rows}
            columns={columns}
            rowKey={(l) => l.partId}
            criteria={[
              modeLabels[mode],
              ...(search.kind ? [label(search.kind)] : []),
              ...partsCriteria(search),
            ]}
            empty="No parts are due to re-order."
          />
        )}
      </QueryView>
    </StockReportPage>
  );
}
