import { type IsoDate, type MaterialStockValuation, unitCount } from "@rl-one/domain";
import { materialKinds, materialValuationIncludes } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { CheckboxFilter, SelectFilter } from "@/components/filters";
import { PartLink } from "@/components/links";
import { QueryView } from "@/components/query-view";
import type { ReportColumn } from "@/components/report/report";
import { descriptionColumn, quantity, unitPrice } from "@/components/report/report-columns";
import { valuationNotes } from "@/components/report/report-notes";
import { PartRangeFilter, partsCriteria, partsPayload } from "@/components/report/stock-filters";
import { StockReportPage, StockReportResult } from "@/components/report/stock-report";
import {
  AsAtFilter,
  NoCostFilter,
  noCostColumn,
  ValuationSummary,
  valueColumn,
} from "@/components/report/stock-valuation";
import { useReportSearch } from "@/components/report/use-report-search";
import { AdjustStockAction } from "@/components/stock/adjust-stock-action";
import { PartNo } from "@/components/stock/part-no";
import { date, label, todayIso } from "@/lib/format";
import { boolean, day, literal, searchParams, string } from "@/lib/search-params";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

export const Route = createFileRoute("/_staff/reports/material-stock-valuation")({
  validateSearch: searchParams({
    asAt: day,
    kind: literal(materialKinds),
    include: literal(materialValuationIncludes),
    detailed: boolean,
    noCost: boolean,
    from: string,
    to: string,
  }),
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

const partColumns: ReadonlyArray<ReportColumn<Row>> = [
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
  descriptionColumn,
  { header: "Unit", value: (r) => r.unitCode, cell: (r) => unitCount(r.unitCode) },
];

const palletColumns: ReadonlyArray<ReportColumn<Row>> = [
  {
    header: "Pallet",
    value: (r) => r.palletId,
    cell: (r) => <span className="font-mono">{r.palletId}</span>,
  },
  { header: "Location", value: (r) => r.locationCode },
  { header: "Reference", value: (r) => r.reference },
];

/** `totalValue` covers every part, listed or not. */
const valueColumns = (detailed: boolean, totalValue: number): ReadonlyArray<ReportColumn<Row>> => [
  { header: "Quantity", value: (r) => r.quantity, ...quantity },
  { header: detailed ? "Unit cost" : "Average cost", value: (r) => r.unitCost, ...unitPrice },
  ...(detailed ? [] : [noCostColumn]),
  valueColumn(totalValue, (r) => r.noCostQty ?? r.palletNoCostQty),
];

const includeLabels = {
  all: "All material",
  stock: "Stock sheets only",
  bespoke: "Custom sheets only",
};

function MaterialValuationPage() {
  const [search, setSearch] = useReportSearch(Route);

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
      ...partsPayload(search),
    },
    { reactivityKeys: [stockKey] },
  );
  return (
    <StockReportPage
      title="Material stock valuation"
      actions={<AdjustStockAction quiet />}
      description="Board, rolls and bought-in material on hand at the end of a day, rebuilt from the stock audit."
      filters={
        <>
          <AsAtFilter asAt={asAt} setSearch={setSearch} />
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
          <NoCostFilter search={search} setSearch={setSearch} />
          <PartRangeFilter search={search} setSearch={setSearch} />
        </>
      }
    >
      <QueryView atom={atom}>
        {(valuation) => (
          <StockReportResult
            name="material-stock-valuation"
            rows={rowsOf(valuation, detailed)}
            columns={[
              ...partColumns,
              ...(detailed ? palletColumns : []),
              ...valueColumns(detailed, valuation.totalValue),
            ]}
            rowKey={(r) => r.key}
            criteria={[
              `As at ${date(valuation.asAt)}`,
              includeLabels[search.include ?? "all"],
              ...(search.kind ? [label(search.kind)] : []),
              ...partsCriteria(search),
              ...(search.noCost ? ["Only stock at no cost"] : []),
            ]}
            notes={valuationNotes(valuation, search.noCost ?? false)}
            summary={
              <ValuationSummary valuation={valuation} search={search} setSearch={setSearch} />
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
