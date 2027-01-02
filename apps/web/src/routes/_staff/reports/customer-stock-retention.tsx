import type { IsoDate, RetainedPallet } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { DateFilter } from "@/components/filters";
import { JobLink } from "@/components/links";
import { QueryView } from "@/components/query-view";
import type { ReportColumn } from "@/components/report/report";
import {
  amount,
  customerColumn,
  descriptionColumn,
  partColumn,
  quantity,
  unitPrice,
} from "@/components/report/report-columns";
import { counted, noteIf } from "@/components/report/report-notes";
import {
  FinishedPartsFilter,
  partsCriteria,
  partsPayload,
} from "@/components/report/stock-filters";
import { ReportFigure, StockReportPage, StockReportResult } from "@/components/report/stock-report";
import { useReportSearch } from "@/components/report/use-report-search";
import { useAccess } from "@/lib/access";
import { addDays, date, formatMoney, qty, todayIso } from "@/lib/format";
import { day, searchParams, string } from "@/lib/search-params";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

export const Route = createFileRoute("/_staff/reports/customer-stock-retention")({
  validateSearch: searchParams({
    before: day,
    customer: string,
    from: string,
    to: string,
    style: string,
  }),
  component: CustomerStockRetentionPage,
});

/** The day it was booked in, or that the old system gave none. */
const booked = (p: RetainedPallet) =>
  p.sinceImport ? `Since import, ${date(p.bookedOn)}` : date(p.bookedOn);

const columns: ReadonlyArray<ReportColumn<RetainedPallet>> = [
  customerColumn,
  { header: "Customer name", value: (p) => p.customerName, className: "max-w-[12rem] truncate" },
  partColumn,
  descriptionColumn,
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
    ...quantity,
  },
  { header: "Quantity", value: (p) => p.quantity, ...quantity },
];

/** Without `costs.view` the server sends zero values, so these columns are left out. */
const costColumns: ReadonlyArray<ReportColumn<RetainedPallet>> = [
  { header: "Unit cost", value: (p) => p.unitCost, ...unitPrice },
  { header: "Value", value: (p) => p.value, ...amount },
];

/** Some pallets' real age isn't known: they came over from the old system without a date. */
const sinceImportNotes = (pallets: number) =>
  noteIf(
    pallets > 0,
    `${counted(pallets, "pallet was", "pallets were")} already here when the stock came over from the old system, with no booking date. They are listed first whatever date you ask for, as “Since import”: they are at least that old.`,
  );

function CustomerStockRetentionPage() {
  const [search, setSearch] = useReportSearch(Route);

  const showCosts = useAccess().can("costs.view");
  const before = (search.before ?? addDays(todayIso(), -90)) as IsoDate;
  const atom = RlOneClient.query(
    "customerStockRetention",
    {
      bookedBefore: before,
      ...partsPayload(search),
    },
    { reactivityKeys: [stockKey] },
  );

  return (
    <StockReportPage
      title="Customer stock retention"
      description="Customer pallets still held that were booked into stock on or before a date, oldest first."
      filters={
        <>
          <DateFilter
            label="Booked on or before"
            value={before}
            onChange={(value) => setSearch({ before: value })}
          />
          <FinishedPartsFilter search={search} setSearch={setSearch} />
        </>
      }
    >
      <QueryView atom={atom}>
        {(pallets) => (
          <StockReportResult
            name="customer-stock-retention"
            rows={pallets}
            columns={showCosts ? [...columns, ...costColumns] : columns}
            rowKey={(p) => p.palletId}
            criteria={[`Booked on or before ${date(before)}`, ...partsCriteria(search)]}
            summary={
              <div className="space-y-2">
                <div className="flex flex-wrap gap-8">
                  {showCosts && (
                    <ReportFigure
                      label="Value held"
                      value={formatMoney(pallets.reduce((sum, p) => sum + p.value, 0))}
                    />
                  )}
                  <ReportFigure label="Pallets" value={qty(pallets.length)} />
                </div>
              </div>
            }
            notes={sinceImportNotes(pallets.filter((p) => p.sinceImport).length)}
            empty="No customer stock held from before that date."
          />
        )}
      </QueryView>
    </StockReportPage>
  );
}
