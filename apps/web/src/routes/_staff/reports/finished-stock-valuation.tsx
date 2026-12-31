import type { FinishedValuationLine, IsoDate } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { CustomerFilter } from "@/components/account-filter";
import { CheckboxFilter, DateFilter, FilterBar } from "@/components/filters";
import { CustomerLink, PartLink, SpecLink } from "@/components/links";
import { QueryView } from "@/components/query-view";
import {
  accountCode,
  LocationFilter,
  PartRangeFilter,
  partRangeCriteria,
  partRangePayload,
  StyleFilter,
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
import { date, qty, todayIso } from "@/lib/format";
import { boolean, searchParams, string } from "@/lib/search-params";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

const reportSearch = searchParams({
  asAt: string,
  customer: string,
  location: string,
  from: string,
  to: string,
  style: string,
  noCost: boolean,
});

export const Route = createFileRoute("/_staff/reports/finished-stock-valuation")({
  validateSearch: reportSearch,
  component: FinishedValuationPage,
});

/** `whole`: every part is listed and has its value, so the lines add up to a total worth showing. */
const columnsOf = (whole: boolean): ReadonlyArray<StockReportColumn<FinishedValuationLine>> => [
  {
    header: "Customer",
    value: (l) => l.customerCode,
    cell: (l) => (l.customerCode ? <CustomerLink code={l.customerCode} /> : "—"),
  },
  { header: "Customer name", value: (l) => l.customerName, className: "max-w-[12rem] truncate" },
  {
    header: "Part",
    value: (l) => l.partNo,
    cell: (l) => <PartLink partId={l.partId}>{l.partNo}</PartLink>,
  },
  {
    header: "Item",
    value: (l) => l.specNo,
    cell: (l) => (l.specNo ? <SpecLink specNo={l.specNo} /> : "—"),
  },
  { header: "Description", value: (l) => l.description, className: "max-w-xs truncate" },
  { header: "Quantity", value: (l) => l.quantity, format: "qty" },
  { header: "Average cost", value: (l) => l.averageCost, format: "price" },
  { header: "At no cost", value: (l) => l.noCostQty || null, format: "qty" },
  {
    header: "Value",
    value: (l) => l.value,
    format: "money",
    total: whole,
    cell: (l) => valueText(l.value, l.noCostQty),
  },
  { header: "Last movement", value: (l) => l.lastMovementOn, format: "date" },
];

function FinishedValuationPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const asAt = (search.asAt ?? todayIso()) as IsoDate;
  const customerCode = accountCode(search.customer);
  const atom = RlOneClient.query(
    "finishedStockValuation",
    {
      asAt,
      ...(customerCode ? { customerCode } : {}),
      ...(search.location ? { locationCode: search.location } : {}),
      ...partRangePayload(search),
      ...(search.noCost ? { noCostOnly: true } : {}),
    },
    { reactivityKeys: [stockKey] },
  );

  return (
    <StockReportPage
      title="Finished parts stock valuation"
      actions={<AdjustStockAction quiet />}
      description="Customer stock on hand at the end of a day, rebuilt from the stock audit, with each part's last movement."
      filters={
        <FilterBar>
          <DateFilter label="As at" value={asAt} onChange={(value) => setSearch({ asAt: value })} />
          <CustomerFilter
            value={search.customer}
            onChange={(value) => setSearch({ customer: value })}
          />
          <LocationFilter
            value={search.location}
            onChange={(value) => setSearch({ location: value })}
          />
          <PartRangeFilter value={search} onChange={setSearch} />
          <StyleFilter value={search.style} onChange={(style) => setSearch({ style })} />
          <CheckboxFilter
            label="Only stock at no cost"
            checked={search.noCost ?? false}
            onChange={(checked) => setSearch({ noCost: checked || undefined })}
          />
        </FilterBar>
      }
    >
      <QueryView atom={atom}>
        {(valuation) => (
          <StockReportResult
            name="finished-stock-valuation"
            rows={valuation.lines}
            columns={columnsOf(
              valuation.lines.length === valuation.lineCount && valuation.totalValue > 0,
            )}
            rowKey={(l) => l.partId}
            criteria={[
              `As at ${date(valuation.asAt)}`,
              `Total value ${totalValueText(valuation)}`,
              ...(customerCode ? [`Customer ${customerCode}`] : []),
              ...(search.location ? [`Location ${search.location}`] : []),
              ...partRangeCriteria(search),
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
              search.noCost
                ? "No finished stock held at no cost."
                : "No finished stock held at that date."
            }
          />
        )}
      </QueryView>
    </StockReportPage>
  );
}
