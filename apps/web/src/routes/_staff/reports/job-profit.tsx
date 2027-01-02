import { type JobProfitLine, marginPctOf } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { CustomerFilter } from "@/components/account-filter";
import { SelectFilter } from "@/components/filters";
import { OrderLink } from "@/components/links";
import { codeOf } from "@/components/report/order-report";
import { type ReportColumn, type ReportGrouping, roundTo } from "@/components/report/report";
import { byCustomer, dateColumn, jobColumn, money } from "@/components/report/report-columns";
import {
  DateRangeFilter,
  rangeFilename,
  rangeText,
  reportRange,
} from "@/components/report/report-filters";
import { jobProfitNotes } from "@/components/report/report-notes";
import { ReportPage } from "@/components/report/report-page";
import { useReportSearch } from "@/components/report/use-report-search";
import { followPayload, RepFilter, useRepName } from "@/components/watching/follow-filters";
import { formatInteger } from "@/lib/format";
import { jobCostGap } from "@/lib/job-cost-gap";
import { day, literal, searchParams, string } from "@/lib/search-params";
import { jobProfitQuery } from "@/rpc/production-reports";

const groupings = ["customer", "rep"] as const;

export const Route = createFileRoute("/_staff/reports/job-profit")({
  validateSearch: searchParams({
    from: day,
    to: day,
    customer: string,
    rep: string,
    by: literal(groupings),
  }),
  component: JobProfitPage,
});

type Line = JobProfitLine;

/** Gross profit at a cost; null unless both are known. */
const profit = (sales: number | null, cost: number | null) =>
  sales === null || cost === null ? null : roundTo(sales - cost);

const percent = { numeric: true, format: (value: number) => `${value.toFixed(1)}%` } as const;

/**
 * The margin of several jobs together: their profit over their sales, counting only jobs with
 * both, so a job with no cost recorded does not pass for all profit.
 */
const pooledMargin =
  (cost: (l: Line) => number | null) =>
  (rows: ReadonlyArray<Line>): number | null => {
    const known = rows.filter((l) => l.sales !== null && cost(l) !== null);
    const sales = known.reduce((sum, l) => sum + (l.sales ?? 0), 0);
    const costs = known.reduce((sum, l) => sum + (cost(l) ?? 0), 0);
    return marginPctOf(sales, costs);
  };

const quoted = (l: Line) => l.quotedCost;
const actual = (l: Line) => l.actualCost;
const marginOf = (cost: (l: Line) => number | null) => (l: Line) => {
  const margin = l.sales === null ? null : marginPctOf(l.sales, cost(l));
  return margin === null ? null : roundTo(margin, 1);
};

const checkOf = (l: Line) => (l.actualCost === null ? "No costs recorded" : jobCostGap(l));

const columns: ReadonlyArray<ReportColumn<Line>> = [
  dateColumn("Completed", (l) => l.completedOn),
  jobColumn,
  {
    header: "Order",
    value: (l) => `${l.orderNo}/${l.lineNo}`,
    cell: (l) => <OrderLink orderNo={l.orderNo}>{`${l.orderNo}/${l.lineNo}`}</OrderLink>,
  },
  { header: "Customer", value: (l) => l.customerName, className: "max-w-48 truncate" },
  { header: "Rep", value: (l) => l.repName ?? l.repCode ?? "", priority: 2 },
  { header: "Item", value: (l) => l.partNo },
  {
    header: "Description",
    value: (l) => l.description,
    className: "max-w-48 truncate",
    priority: 3,
  },
  { header: "Sold", value: (l) => l.soldQty, numeric: true, format: formatInteger },
  { header: "Sales", value: (l) => l.sales, ...money },
  { header: "Quoted cost", value: quoted, ...money },
  { header: "Material", value: (l) => l.material, ...money, priority: 1 },
  { header: "Labour", value: (l) => l.labour, ...money, priority: 1 },
  { header: "Outwork and sundries", value: (l) => l.outwork, ...money, priority: 1 },
  { header: "Landed charges", value: (l) => l.landed, ...money, priority: 1 },
  { header: "Actual cost", value: actual, ...money },
  { header: "Gross profit", value: (l) => profit(l.sales, l.actualCost), ...money },
  { header: "Quoted margin", value: marginOf(quoted), ...percent, total: pooledMargin(quoted) },
  { header: "Margin", value: marginOf(actual), ...percent, total: pooledMargin(actual) },
  {
    header: "Check",
    value: (l) => checkOf(l) ?? "",
    cell: (l) => <span className="text-warning-ink">{checkOf(l)}</span>,
  },
];

const groupBy: Record<(typeof groupings)[number], ReportGrouping<Line>> = {
  customer: byCustomer,
  rep: {
    key: (l) => l.repName ?? l.repCode ?? "",
    label: (rows) => rows[0]!.repName ?? rows[0]!.repCode ?? "No rep",
  },
};

/**
 * OrderlineBOX's Gross Profit Analysis (PCKp035), by job: what the jobs completed in a range
 * sold for against what they were quoted to cost and what they cost (docs/departures.md, "Job
 * margin and gross profit by job").
 */
function JobProfitPage() {
  const [search, setSearch] = useReportSearch(Route);
  const range = reportRange(search);
  const customerCode = codeOf(search.customer);
  return (
    <ReportPage
      title="Gross profit by job"
      description="What each completed job sold for, what it was quoted to cost, and what it cost, in Canadian dollars."
      filename={rangeFilename("gross-profit-by-job", search)}
      atom={jobProfitQuery({
        ...range,
        ...(customerCode ? { customerCode } : {}),
        ...followPayload({ rep: search.rep }),
      })}
      content={(rows) => ({
        rows,
        columns,
        rowKey: (l: Line) => String(l.woNo),
        groupBy: search.by && groupBy[search.by],
        notes: jobProfitNotes(rows),
        empty: "No jobs sold on an order were completed on these dates.",
      })}
      parameters={[
        ["Completed", rangeText(range)],
        ["Customer", customerCode ?? "All"],
      ]}
      useMoreParameters={() => [["Rep", useRepName(search.rep)]]}
      filters={
        <>
          <DateRangeFilter label="Completed" range={range} onChange={setSearch} />
          <CustomerFilter
            value={search.customer}
            onChange={(customer) => setSearch({ customer })}
          />
          <ClientOnly
            fallback={
              <SelectFilter label="Rep" value={undefined} options={[]} onChange={() => {}} />
            }
          >
            <RepFilter value={search.rep} onChange={(rep) => setSearch({ rep })} />
          </ClientOnly>
          <SelectFilter
            label="Group by"
            value={search.by}
            options={[
              ["customer", "Customer"],
              ["rep", "Rep"],
            ]}
            allLabel="None"
            onChange={(by) => setSearch({ by })}
          />
        </>
      }
      footer={
        <p className="text-muted-foreground text-sm">
          Sales are what shipped at the line's price (what was ordered, while some is still to
          ship), before tax, charges and freight. Actual cost is board and other material issued,
          labour booked, outwork and sundries bought for the job, and the freight, duty and other
          supplier charges on what was bought for it; overheads and our own deliveries are not in
          it. A dash means no cost is recorded.
        </p>
      }
    />
  );
}
