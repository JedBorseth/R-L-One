import { useAtomValue } from "@effect/atom-react";
import { type JobProfitLine, marginPctOf } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CustomerFilter } from "@/components/account-filter";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { ListHead } from "@/components/data-table/frozen";
import { DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { JobLink, OrderLink } from "@/components/links";
import { QueryView } from "@/components/query-view";
import { codeOf } from "@/components/report/order-report";
import { rangeText, reportRange } from "@/components/report/production-filters";
import {
  ReportActions,
  type ReportColumn,
  type ReportGrouping,
  ReportTable,
  roundTo,
} from "@/components/report/report";
import { printTable } from "@/components/report/report-print";
import { ReportWarning } from "@/components/report/valuation-notes";
import { followPayload, RepFilter, useRepName } from "@/components/watching/follow-filters";
import { formatDate, formatInteger, formatMoney } from "@/lib/format";
import { jobCostGap } from "@/lib/job-cost-gap";
import { literal, searchParams, string } from "@/lib/search-params";
import { jobProfitQuery } from "@/rpc/production-reports";

const groupings = ["customer", "rep"] as const;

const jobProfitSearch = searchParams({
  from: string,
  to: string,
  customer: string,
  rep: string,
  by: literal(groupings),
});

export const Route = createFileRoute("/_staff/reports/job-profit")({
  validateSearch: jobProfitSearch,
  component: JobProfitPage,
});

type Line = JobProfitLine;

const title = "Gross profit by job";
const description =
  "What each completed job sold for, what it was quoted to cost, and what it cost, in Canadian dollars.";
const empty = "No jobs sold on an order were completed on these dates.";

/** Gross profit at a cost; null unless both are known. */
const profit = (sales: number | null, cost: number | null) =>
  sales === null || cost === null ? null : roundTo(sales - cost);

const pct = (value: number) => `${value.toFixed(1)}%`;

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

const money = { numeric: true, format: formatMoney, total: "sum" } as const;

const columns: ReadonlyArray<ReportColumn<Line>> = [
  {
    header: "Completed",
    value: (l) => l.completedOn,
    cell: (l) => formatDate(l.completedOn),
  },
  { header: "Job", value: (l) => l.woNo, cell: (l) => <JobLink woNo={l.woNo} /> },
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
  {
    header: "Quoted margin",
    value: marginOf(quoted),
    numeric: true,
    format: pct,
    total: pooledMargin(quoted),
  },
  {
    header: "Margin",
    value: marginOf(actual),
    numeric: true,
    format: pct,
    total: pooledMargin(actual),
  },
  {
    header: "Check",
    value: (l) => checkOf(l) ?? "",
    cell: (l) => <span className="text-warning-ink">{checkOf(l)}</span>,
  },
];

/** Jobs with nothing booked to them: their profit is not known, and no $0.00. */
function NoCostNote({ rows }: { readonly rows: ReadonlyArray<Line> }) {
  const none = rows.filter((l) => l.actualCost === null).length;
  if (none === 0) return null;
  return (
    <ReportWarning>
      {none === rows.length
        ? "No costs recorded: nothing was booked to these jobs, so their profit isn't known."
        : `${none === 1 ? "1 job has" : `${formatInteger(none)} jobs have`} no costs recorded. The actual cost and gross profit totals leave ${none === 1 ? "it" : "them"} out; the sales total doesn't.`}
    </ReportWarning>
  );
}

/** Jobs whose cost looks short: their margin, and the totals with them in, read too high. */
function CostGapNote({ rows }: { readonly rows: ReadonlyArray<Line> }) {
  const short = rows.filter((l) => jobCostGap(l) !== null).length;
  if (short === 0) return null;
  return (
    <ReportWarning>
      {short === 1 ? "1 job looks" : `${formatInteger(short)} jobs look`} short of costs, so{" "}
      {short === 1 ? "its margin" : "their margins"} and the totals may read too high. The Check
      column says why: book the material or time on the job.
    </ReportWarning>
  );
}

const groupBy: Record<(typeof groupings)[number], ReportGrouping<Line>> = {
  customer: {
    key: (l) => l.customerCode,
    label: (rows) => `${rows[0]!.customerCode} ${rows[0]!.customerName}`,
  },
  rep: {
    key: (l) => l.repName ?? l.repCode ?? "",
    label: (rows) => rows[0]!.repName ?? rows[0]!.repCode ?? "No rep",
  },
};

const rowKey = (l: Line) => String(l.woNo);

/**
 * OrderlineBOX's Gross Profit Analysis (PCKp035), by job: what the jobs completed in a range
 * sold for against what they were quoted to cost and what they cost (docs/departures.md, "Job
 * margin and gross profit by job").
 */
function JobProfitPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const { from, to } = reportRange(search);
  const customerCode = codeOf(search.customer);
  const atom = jobProfitQuery({
    from,
    to,
    ...(customerCode ? { customerCode } : {}),
    ...followPayload({ rep: search.rep }),
  });
  const grouping = search.by && groupBy[search.by];

  return (
    <Page>
      <PageHeader
        eyebrow="Reports"
        title={title}
        description={description}
        actions={
          <ClientOnly
            fallback={
              <ReportActions filename="" columns={columns} rows={undefined} print={undefined} />
            }
          >
            <Actions
              atom={atom}
              filename={`gross-profit-by-job-${from}-to-${to}`}
              dates={rangeText(search)}
              customer={customerCode}
              rep={search.rep}
              grouping={grouping}
            />
          </ClientOnly>
        }
      />
      <Panel contentClassName="space-y-4 print:p-0" className="print:shadow-none">
        <ListHead className="print:hidden">
          <FilterBar>
            <DateFilter
              label="Completed from"
              value={from}
              onChange={(value) => setSearch({ from: value })}
            />
            <DateFilter
              label="Completed to"
              value={to}
              onChange={(value) => setSearch({ to: value })}
            />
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
          </FilterBar>
        </ListHead>
        <QueryView atom={atom}>
          {(rows) => (
            <>
              <NoCostNote rows={rows} />
              <CostGapNote rows={rows} />
              <ReportTable
                label={title}
                rows={rows}
                columns={columns}
                rowKey={rowKey}
                {...(grouping ? { groupBy: grouping } : {})}
                empty={empty}
              />
            </>
          )}
        </QueryView>
        <p className="text-muted-foreground text-sm">
          Sales are what shipped at the line's price (what was ordered, while some is still to
          ship), before tax, charges and freight. Actual cost is board and other material issued,
          labour booked, outwork and sundries bought for the job, and the freight, duty and other
          supplier charges on what was bought for it; overheads and our own deliveries are not in
          it. A dash means no cost is recorded.
        </p>
      </Panel>
    </Page>
  );
}

function Actions({
  atom,
  filename,
  dates,
  customer,
  rep,
  grouping,
}: {
  readonly atom: ReturnType<typeof jobProfitQuery>;
  readonly filename: string;
  readonly dates: string;
  readonly customer: string | undefined;
  readonly rep: string | undefined;
  /** How the screen groups the rows, as the print does. */
  readonly grouping: ReportGrouping<Line> | undefined;
}) {
  const result = useAtomValue(atom);
  const rows = AsyncResult.isSuccess(result) ? result.value : undefined;
  const repName = useRepName(rep);
  return (
    <ReportActions
      filename={filename}
      columns={columns}
      rows={rows}
      print={
        rows && {
          title,
          description,
          parameters: [
            ["Completed", dates],
            ["Customer", customer ?? "All"],
            ["Rep", repName],
          ],
          tables: [
            printTable({
              columns,
              rows,
              rowKey,
              ...(grouping ? { groupBy: grouping } : {}),
              empty,
            }),
          ],
        }
      }
    />
  );
}
