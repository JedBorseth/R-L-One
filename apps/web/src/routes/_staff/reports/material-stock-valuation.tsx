import type { IsoDate, MaterialStockValuation } from "@rl-one/domain";
import { materialKinds, materialValuationIncludes } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { CheckboxFilter, DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { PartLink } from "@/components/links";
import { QueryView } from "@/components/query-view";
import {
  PartRangeFilter,
  partRangeCriteria,
  partRangePayload,
} from "@/components/report/stock-filters";
import {
  ReportFigure,
  type StockReportColumn,
  StockReportPage,
  StockReportResult,
} from "@/components/report/stock-report";
import {
  cutText,
  noCostCriteria,
  totalValueText,
  ValuationNotes,
  valueText,
} from "@/components/report/valuation-notes";
import { AdjustStockAction } from "@/components/stock/adjust-stock-action";
import { PartNo } from "@/components/stock/part-no";
import { date, label, qty, todayIso } from "@/lib/format";
import { boolean, literal, searchParams, string } from "@/lib/search-params";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

const reportSearch = searchParams({
  asAt: string,
  kind: literal(materialKinds),
  include: literal(materialValuationIncludes),
  detailed: boolean,
  noCost: boolean,
  from: string,
  to: string,
});

export const Route = createFileRoute("/_staff/reports/material-stock-valuation")({
  validateSearch: reportSearch,
  component: MaterialValuationPage,
});

/** One printed row: a part, or one of its pallets in the detailed report. */
interface Row {
  readonly key: string;
  readonly partId: number;
  readonly partNo: string;
  readonly kind: string;
  readonly description: string;
  readonly unitCode: string;
  readonly palletId: number | null;
  readonly locationCode: string | null;
  readonly reference: string | null;
  readonly quantity: number;
  readonly unitCost: number;
  /** Of the quantity, what should have a cost and has none; null on a pallet's own row. */
  readonly noCostQty: number | null;
  /** The same for a pallet, in the detailed report. */
  readonly palletNoCostQty: number | null;
  readonly value: number;
}

const rowsOf = (valuation: MaterialStockValuation, detailed: boolean): ReadonlyArray<Row> =>
  valuation.lines.flatMap((line): ReadonlyArray<Row> => {
    const part = {
      partId: line.partId,
      partNo: line.partNo,
      kind: line.kind,
      description: line.description,
      unitCode: line.unitCode,
    };
    return detailed
      ? line.pallets.map((p) => ({
          ...part,
          key: `${line.partId}-${p.palletId}`,
          palletId: p.palletId,
          locationCode: p.locationCode,
          reference: p.reference,
          quantity: p.quantity,
          unitCost: p.unitCost,
          noCostQty: null,
          palletNoCostQty: line.noCostQty > 0 && p.unitCost === 0 ? p.quantity : null,
          value: p.value,
        }))
      : [
          {
            ...part,
            key: String(line.partId),
            palletId: null,
            locationCode: null,
            reference: null,
            quantity: line.quantity,
            unitCost: line.averageCost,
            noCostQty: line.noCostQty || null,
            palletNoCostQty: null,
            value: line.value,
          },
        ];
  });

const partColumns: ReadonlyArray<StockReportColumn<Row>> = [
  {
    header: "Part",
    value: (r) => r.partNo,
    cell: (r) => (
      <PartLink partId={r.partId}>
        <PartNo partNo={r.partNo} inline plain />
      </PartLink>
    ),
  },
  { header: "Kind", value: (r) => label(r.kind) },
  { header: "Description", value: (r) => r.description, className: "max-w-xs truncate" },
  { header: "Unit", value: (r) => r.unitCode },
];

const palletColumns: ReadonlyArray<StockReportColumn<Row>> = [
  {
    header: "Pallet",
    value: (r) => r.palletId,
    cell: (r) => <span className="font-mono">{r.palletId}</span>,
  },
  { header: "Location", value: (r) => r.locationCode },
  { header: "Reference", value: (r) => r.reference },
];

/** `whole`: every part is listed and has its value, so the lines add up to a total worth showing. */
const valueColumns = (detailed: boolean, whole: boolean): ReadonlyArray<StockReportColumn<Row>> => [
  { header: "Quantity", value: (r) => r.quantity, format: "qty" },
  { header: detailed ? "Unit cost" : "Average cost", value: (r) => r.unitCost, format: "price" },
  ...(detailed
    ? []
    : [{ header: "At no cost", value: (r: Row) => r.noCostQty, format: "qty" } as const]),
  {
    header: "Value",
    value: (r) => r.value,
    format: "money",
    total: whole,
    cell: (r) => valueText(r.value, r.noCostQty ?? r.palletNoCostQty),
  },
];

const includeLabels = {
  all: "All material",
  stock: "Stock sheets only",
  bespoke: "Custom sheets only",
};

function MaterialValuationPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const asAt = (search.asAt ?? todayIso()) as IsoDate;
  const detailed = search.detailed ?? false;
  const atom = RlOneClient.query(
    "materialStockValuation",
    {
      asAt,
      ...(search.kind ? { kind: search.kind } : {}),
      ...(search.include ? { include: search.include } : {}),
      ...(detailed ? { detailed: true } : {}),
      ...(search.noCost ? { noCostOnly: true } : {}),
      ...partRangePayload(search, false),
    },
    { reactivityKeys: [stockKey] },
  );
  const columnsOf = (whole: boolean) => [
    ...partColumns,
    ...(detailed ? palletColumns : []),
    ...valueColumns(detailed, whole),
  ];

  return (
    <StockReportPage
      title="Material stock valuation"
      actions={<AdjustStockAction quiet />}
      description="Board, rolls and bought-in material on hand at the end of a day, rebuilt from the stock audit."
      filters={
        <FilterBar>
          <DateFilter label="As at" value={asAt} onChange={(value) => setSearch({ asAt: value })} />
          <SelectFilter
            label="Kind"
            value={search.kind}
            options={materialKinds}
            onChange={(value) => setSearch({ kind: value })}
          />
          <SelectFilter
            label="Include"
            value={search.include === "all" ? undefined : search.include}
            options={[
              ["stock", includeLabels.stock],
              ["bespoke", includeLabels.bespoke],
            ]}
            allLabel={includeLabels.all}
            onChange={(value) => setSearch({ include: value })}
          />
          <CheckboxFilter
            label="List each pallet"
            checked={detailed}
            onChange={(checked) => setSearch({ detailed: checked || undefined })}
          />
          <CheckboxFilter
            label="Only stock at no cost"
            checked={search.noCost ?? false}
            onChange={(checked) => setSearch({ noCost: checked || undefined })}
          />
          <PartRangeFilter value={search} onChange={setSearch} />
        </FilterBar>
      }
    >
      <QueryView atom={atom}>
        {(valuation) => (
          <StockReportResult
            name="material-stock-valuation"
            rows={rowsOf(valuation, detailed)}
            columns={columnsOf(
              valuation.lines.length === valuation.lineCount && valuation.totalValue > 0,
            )}
            rowKey={(r) => r.key}
            criteria={[
              `As at ${date(valuation.asAt)}`,
              includeLabels[search.include ?? "all"],
              ...(search.kind ? [label(search.kind)] : []),
              ...partRangeCriteria(search, false),
              ...(search.noCost ? ["Only stock at no cost"] : []),
              ...noCostCriteria(valuation.noCostLines, search.noCost ?? false),
              ...[cutText(valuation.lines.length, valuation.lineCount, "parts") ?? []].flat(),
            ]}
            summary={
              <div className="space-y-2">
                <div className="flex flex-wrap gap-8">
                  <ReportFigure label="Total value" value={totalValueText(valuation)} />
                  <ReportFigure label="Parts" value={qty(valuation.lineCount)} />
                  <ReportFigure label="Parts at no cost" value={qty(valuation.noCostLines)} />
                </div>
                <ValuationNotes
                  valuation={valuation}
                  noCostOnly={search.noCost ?? false}
                  onNoCostOnly={(only) => setSearch({ noCost: only || undefined })}
                />
                <p className="text-muted-foreground text-xs">{valuation.basis}</p>
              </div>
            }
            empty={
              search.noCost ? "No material held at no cost." : "No material held at that date."
            }
          />
        )}
      </QueryView>
    </StockReportPage>
  );
}
