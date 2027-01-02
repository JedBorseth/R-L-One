import type { FinishedValuationLine, IsoDate } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { SpecLink } from "@/components/links";
import { QueryView } from "@/components/query-view";
import type { ReportColumn } from "@/components/report/report";
import {
  customerColumn,
  dateColumn,
  descriptionColumn,
  partColumn,
  quantity,
  unitPrice,
} from "@/components/report/report-columns";
import { valuationNotes } from "@/components/report/report-notes";
import {
  FinishedPartsFilter,
  partsCriteria,
  partsPayload,
} from "@/components/report/stock-filters";
import { StockReportPage, StockReportResult } from "@/components/report/stock-report";
import {
  AsAtFilter,
  NoCostFilter,
  noCostColumn,
  ValuationSummary,
  valueColumn,
} from "@/components/report/stock-valuation";
import { useReportSearch } from "@/components/report/use-report-search";
import { totalValueText } from "@/components/report/valuation-notes";
import { AdjustStockAction } from "@/components/stock/adjust-stock-action";
import { date, todayIso } from "@/lib/format";
import { boolean, day, searchParams, string } from "@/lib/search-params";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

export const Route = createFileRoute("/_staff/reports/finished-stock-valuation")({
  validateSearch: searchParams({
    asAt: day,
    customer: string,
    location: string,
    from: string,
    to: string,
    style: string,
    noCost: boolean,
  }),
  component: FinishedValuationPage,
});

/** `totalValue` covers every part, listed or not. */
const columns = (totalValue: number): ReadonlyArray<ReportColumn<FinishedValuationLine>> => [
  customerColumn,
  { header: "Customer name", value: (l) => l.customerName, className: "max-w-[12rem] truncate" },
  partColumn,
  {
    header: "Item",
    value: (l) => l.specNo,
    cell: (l) => (l.specNo ? <SpecLink specNo={l.specNo} /> : "—"),
  },
  descriptionColumn,
  { header: "Quantity", value: (l) => l.quantity, ...quantity },
  { header: "Average cost", value: (l) => l.averageCost, ...unitPrice },
  noCostColumn,
  valueColumn(totalValue, (l) => l.noCostQty),
  dateColumn("Last movement", (l) => l.lastMovementOn),
];

function FinishedValuationPage() {
  const [search, setSearch] = useReportSearch(Route);

  const asAt = (search.asAt ?? todayIso()) as IsoDate;
  const atom = RlOneClient.query(
    "finishedStockValuation",
    {
      asAt,
      ...partsPayload(search),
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
        <>
          <AsAtFilter asAt={asAt} setSearch={setSearch} />
          <FinishedPartsFilter search={search} setSearch={setSearch} withLocation />
          <NoCostFilter search={search} setSearch={setSearch} />
        </>
      }
    >
      <QueryView atom={atom}>
        {(valuation) => (
          <StockReportResult
            name="finished-stock-valuation"
            rows={valuation.lines}
            columns={columns(valuation.totalValue)}
            rowKey={(l) => l.partId}
            criteria={[
              `As at ${date(valuation.asAt)}`,
              `Total value ${totalValueText(valuation)}`,
              ...partsCriteria(search),
              ...(search.noCost ? ["Only stock at no cost"] : []),
            ]}
            notes={valuationNotes(valuation, search.noCost ?? false)}
            summary={
              <ValuationSummary valuation={valuation} search={search} setSearch={setSearch} />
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
