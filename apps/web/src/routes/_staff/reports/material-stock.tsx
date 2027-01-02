import { type MaterialStockLine, unitCount } from "@rl-one/domain";
import { materialKinds, materialStockShows } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { CheckboxFilter, SearchFilter, SelectFilter } from "@/components/filters";
import { PartLink } from "@/components/links";
import { QueryView } from "@/components/query-view";
import type { ReportColumn } from "@/components/report/report";
import { descriptionColumn, quantity } from "@/components/report/report-columns";
import { PartRangeFilter, partsCriteria, partsPayload } from "@/components/report/stock-filters";
import { StockReportPage, StockReportResult } from "@/components/report/stock-report";
import { useReportSearch } from "@/components/report/use-report-search";
import { AdjustStockAction } from "@/components/stock/adjust-stock-action";
import { categoryLabels } from "@/components/stock/model";
import { PartNo } from "@/components/stock/part-no";
import { label } from "@/lib/format";
import { boolean, literal, searchParams, string } from "@/lib/search-params";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

export const Route = createFileRoute("/_staff/reports/material-stock")({
  validateSearch: searchParams({
    show: literal(materialStockShows),
    kind: literal(materialKinds),
    stockBoard: boolean,
    q: string,
    from: string,
    to: string,
  }),
  component: MaterialStockPage,
});

const showLabels = {
  held: "Stock, on order or required",
  required: "Required by open jobs",
  all: "Every material part",
} as const;

const columns: ReadonlyArray<ReportColumn<MaterialStockLine>> = [
  {
    header: "Part",
    value: (l) => l.partNo,
    cell: (l) => (
      <PartLink partId={l.partId}>
        <PartNo partNo={l.partNo} inline plain graded />
      </PartLink>
    ),
  },
  { header: "Type", priority: 2, value: (l) => categoryLabels[l.category] },
  descriptionColumn,
  { header: "Grade", priority: "phone", value: (l) => l.grade },
  { header: "Unit", priority: 3, value: (l) => l.unitCode, cell: (l) => unitCount(l.unitCode) },
  { header: "Stock", value: (l) => l.physical, ...quantity },
  { header: "Allocated", priority: "phone", value: (l) => l.allocated, ...quantity },
  { header: "Free", value: (l) => l.free, ...quantity },
  { header: "Set aside", priority: "phone", value: (l) => l.setAside, ...quantity },
  { header: "On order", value: (l) => l.onOrder, ...quantity },
  { header: "Required", priority: 2, value: (l) => l.required, ...quantity },
  { header: "Available", value: (l) => l.available, ...quantity },
  { header: "Minimum", priority: 2, value: (l) => l.minStock, ...quantity },
];

function MaterialStockPage() {
  const [search, setSearch] = useReportSearch(Route);

  const atom = RlOneClient.query(
    "materialStockList",
    {
      ...(search.show ? { show: search.show } : {}),
      ...(search.kind ? { kind: search.kind } : {}),
      ...(search.stockBoard ? { stockBoardOnly: true } : {}),
      ...(search.q ? { search: search.q } : {}),
      ...partsPayload(search),
    },
    { reactivityKeys: [stockKey] },
  );
  const criteria = [
    showLabels[search.show ?? "held"],
    ...(search.kind ? [label(search.kind)] : []),
    ...(search.stockBoard ? ["Stock sheets only"] : []),
    ...(search.q ? [`Matching “${search.q}”`] : []),
    ...partsCriteria(search),
  ];

  return (
    <StockReportPage
      title="Material stock list"
      actions={<AdjustStockAction quiet />}
      description="Stock, on order and what open jobs still need. Set aside is board that came other than ordered and is not accepted. Available = stock − set aside + on order − required; below zero is short."
      filters={
        <>
          <SelectFilter
            label="Show"
            value={search.show === "held" ? undefined : search.show}
            options={[
              ["required", showLabels.required],
              ["all", showLabels.all],
            ]}
            allLabel={showLabels.held}
            onChange={(value) => setSearch({ show: value })}
          />
          <SelectFilter
            label="Kind"
            value={search.kind}
            options={materialKinds}
            onChange={(value) => setSearch({ kind: value })}
          />
          <SearchFilter
            label="Part"
            value={search.q ?? ""}
            placeholder="Part number or description"
            onChange={(value) => setSearch({ q: value || undefined })}
          />
          <PartRangeFilter search={search} setSearch={setSearch} />
          <CheckboxFilter
            label="Stock sheets only"
            checked={search.stockBoard ?? false}
            onChange={(checked) => setSearch({ stockBoard: checked || undefined })}
          />
        </>
      }
    >
      <QueryView atom={atom}>
        {(rows) => (
          <StockReportResult
            name="material-stock"
            rows={rows}
            columns={columns}
            rowKey={(l) => l.partId}
            criteria={criteria}
            empty="No material matches."
          />
        )}
      </QueryView>
    </StockReportPage>
  );
}
