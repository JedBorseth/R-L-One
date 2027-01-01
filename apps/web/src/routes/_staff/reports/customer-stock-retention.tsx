import type { IsoDate, RetainedPallet } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { CustomerFilter } from "@/components/account-filter";
import { DateFilter, FilterBar } from "@/components/filters";
import { CustomerLink, JobLink, PartLink } from "@/components/links";
import { QueryView } from "@/components/query-view";
import {
  accountCode,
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
import { ReportWarning } from "@/components/report/valuation-notes";
import { useAccess } from "@/lib/access";
import { addDays, date, money, qty, todayIso } from "@/lib/format";
import { day, searchParams, string } from "@/lib/search-params";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

const reportSearch = searchParams({
  before: day,
  customer: string,
  from: string,
  to: string,
  style: string,
});

export const Route = createFileRoute("/_staff/reports/customer-stock-retention")({
  validateSearch: reportSearch,
  component: CustomerStockRetentionPage,
});

/** The day it was booked in, or that the old system gave none. */
const booked = (p: RetainedPallet) =>
  p.sinceImport ? `Since import, ${date(p.bookedOn)}` : date(p.bookedOn);

const columns: ReadonlyArray<StockReportColumn<RetainedPallet>> = [
  {
    header: "Customer",
    value: (p) => p.customerCode,
    cell: (p) => <CustomerLink code={p.customerCode} />,
  },
  { header: "Customer name", value: (p) => p.customerName, className: "max-w-[12rem] truncate" },
  {
    header: "Part",
    value: (p) => p.partNo,
    cell: (p) => <PartLink partId={p.partId}>{p.partNo}</PartLink>,
  },
  { header: "Description", value: (p) => p.description, className: "max-w-xs truncate" },
  {
    header: "Pallet",
    value: (p) => p.palletId,
    cell: (p) => <span className="font-mono">{p.palletId}</span>,
  },
  { header: "Location", value: (p) => p.locationCode },
  { header: "Reference", value: (p) => p.reference },
  {
    header: "Job",
    value: (p) => p.worksOrderNo,
    cell: (p) => (p.worksOrderNo ? <JobLink woNo={p.worksOrderNo} /> : "Free"),
  },
  { header: "Booked", value: booked },
  {
    header: "Age (days)",
    value: (p) => p.ageDays,
    cell: (p) => (p.sinceImport ? `${qty(p.ageDays)}+` : qty(p.ageDays)),
    format: "qty",
  },
  { header: "Quantity", value: (p) => p.quantity, format: "qty" },
];

/** Without `costs.view` the server sends zero values, so these columns are left out. */
const costColumns: ReadonlyArray<StockReportColumn<RetainedPallet>> = [
  { header: "Unit cost", value: (p) => p.unitCost, format: "price" },
  { header: "Value", value: (p) => p.value, format: "money" },
];

/** Some pallets' real age isn't known: they came over from the old system without a date. */
function SinceImportNote({ count }: { readonly count: number }) {
  if (count === 0) return null;
  return (
    <ReportWarning>
      {count === 1 ? "1 pallet was" : `${qty(count)} pallets were`} already here when the stock came
      over from the old system, with no booking date. They are listed first whatever date you ask
      for, as “Since import”: they are at least that old.
    </ReportWarning>
  );
}

function CustomerStockRetentionPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const showCosts = useAccess().can("costs.view");
  const before = (search.before ?? addDays(todayIso(), -90)) as IsoDate;
  const customerCode = accountCode(search.customer);
  const atom = RlOneClient.query(
    "customerStockRetention",
    {
      bookedBefore: before,
      ...(customerCode ? { customerCode } : {}),
      ...partRangePayload(search),
    },
    { reactivityKeys: [stockKey] },
  );

  return (
    <StockReportPage
      title="Customer stock retention"
      description="Customer pallets still held that were booked into stock on or before a date, oldest first."
      filters={
        <FilterBar>
          <DateFilter
            label="Booked on or before"
            value={before}
            onChange={(value) => setSearch({ before: value })}
          />
          <CustomerFilter
            value={search.customer}
            onChange={(value) => setSearch({ customer: value })}
          />
          <PartRangeFilter value={search} onChange={setSearch} />
          <StyleFilter value={search.style} onChange={(style) => setSearch({ style })} />
        </FilterBar>
      }
    >
      <QueryView atom={atom}>
        {(pallets) => (
          <StockReportResult
            name="customer-stock-retention"
            rows={pallets}
            columns={showCosts ? [...columns, ...costColumns] : columns}
            rowKey={(p) => p.palletId}
            criteria={[
              `Booked on or before ${date(before)}`,
              ...(customerCode ? [`Customer ${customerCode}`] : []),
              ...partRangeCriteria(search),
            ]}
            summary={
              <div className="space-y-2">
                <div className="flex flex-wrap gap-8">
                  {showCosts && (
                    <ReportFigure
                      label="Value held"
                      value={money(pallets.reduce((sum, p) => sum + p.value, 0))}
                    />
                  )}
                  <ReportFigure label="Pallets" value={qty(pallets.length)} />
                </div>
                <SinceImportNote count={pallets.filter((p) => p.sinceImport).length} />
              </div>
            }
            empty="No customer stock held from before that date."
          />
        )}
      </QueryView>
    </StockReportPage>
  );
}
