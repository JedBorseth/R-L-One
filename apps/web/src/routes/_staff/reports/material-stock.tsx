import { type MaterialStockLine, unitCount } from "@rl-one/domain";
import { materialKinds, materialStockShows } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { CheckboxFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { PartLink } from "@/components/links";
import { QueryView } from "@/components/query-view";
import {
  PartRangeFilter,
  partRangeCriteria,
  partRangePayload,
} from "@/components/report/stock-filters";
import {
  type StockReportColumn,
  StockReportPage,
  StockReportResult,
} from "@/components/report/stock-report";
import { AdjustStockAction } from "@/components/stock/adjust-stock-action";
import { categoryLabels } from "@/components/stock/model";
import { PartNo } from "@/components/stock/part-no";
import { label } from "@/lib/format";
import { boolean, literal, searchParams, string } from "@/lib/search-params";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

const reportSearch = searchParams({
  show: literal(materialStockShows),
  kind: literal(materialKinds),
  stockBoard: boolean,
  q: string,
  from: string,
  to: string,
});

export const Route = createFileRoute("/_staff/reports/material-stock")({
  validateSearch: reportSearch,
  component: MaterialStockPage,
});

const showLabels = {
  held: "Stock, on order or required",
  required: "Required by open jobs",
  all: "Every material part",
} as const;

const columns: ReadonlyArray<StockReportColumn<MaterialStockLine>> = [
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
  { header: "Description", value: (l) => l.description, className: "max-w-xs truncate" },
  { header: "Grade", priority: "phone", value: (l) => l.grade },
  { header: "Unit", priority: 3, value: (l) => l.unitCode, cell: (l) => unitCount(l.unitCode) },
  { header: "Stock", value: (l) => l.physical, format: "qty" },
  { header: "Allocated", priority: "phone", value: (l) => l.allocated, format: "qty" },
  { header: "Free", value: (l) => l.free, format: "qty" },
  { header: "Set aside", priority: "phone", value: (l) => l.setAside, format: "qty" },
  { header: "On order", value: (l) => l.onOrder, format: "qty" },
  { header: "Required", priority: 2, value: (l) => l.required, format: "qty" },
  { header: "Available", value: (l) => l.available, format: "qty" },
  { header: "Minimum", priority: 2, value: (l) => l.minStock, format: "qty" },
];

function MaterialStockPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const atom = RlOneClient.query(
    "materialStockList",
    {
      ...(search.show ? { show: search.show } : {}),
      ...(search.kind ? { kind: search.kind } : {}),
      ...(search.stockBoard ? { stockBoardOnly: true } : {}),
      ...(search.q ? { search: search.q } : {}),
      ...partRangePayload(search, false),
    },
    { reactivityKeys: [stockKey] },
  );
  const criteria = [
    showLabels[search.show ?? "held"],
    ...(search.kind ? [label(search.kind)] : []),
    ...(search.stockBoard ? ["Stock sheets only"] : []),
    ...(search.q ? [`Matching “${search.q}”`] : []),
    ...partRangeCriteria(search, false),
  ];

  return (
    <StockReportPage
      title="Material stock list"
      actions={<AdjustStockAction quiet />}
      description="Stock, on order and what open jobs still need. Set aside is board that came other than ordered and is not accepted. Available = stock − set aside + on order − required; below zero is short."
      filters={
        <FilterBar>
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
          <PartRangeFilter value={search} onChange={setSearch} />
          <CheckboxFilter
            label="Stock sheets only"
            checked={search.stockBoard ?? false}
            onChange={(checked) => setSearch({ stockBoard: checked || undefined })}
          />
        </FilterBar>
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
