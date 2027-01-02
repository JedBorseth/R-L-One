import type { RedoCostLine } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { CustomerFilter } from "@/components/account-filter";
import { ComplaintLink, CustomerReturnLink, OrderLink } from "@/components/links";
import { codeOf } from "@/components/report/order-report";
import type { ReportColumn, ReportGrouping } from "@/components/report/report";
import { jobColumn, money } from "@/components/report/report-columns";
import {
  DateRangeFilter,
  rangeFilename,
  rangeText,
  reportRange,
} from "@/components/report/report-filters";
import { ReportPage } from "@/components/report/report-page";
import { useReportSearch } from "@/components/report/use-report-search";
import { statusText } from "@/components/status-badge";
import { formatDate, formatInteger } from "@/lib/format";
import { day, searchParams, string } from "@/lib/search-params";
import { redoCostsQuery } from "@/rpc/production-reports";

export const Route = createFileRoute("/_staff/reports/redo-cost")({
  validateSearch: searchParams({ from: day, to: day, customer: string }),
  component: RedoCostPage,
});

type Line = RedoCostLine;

const because = (l: Line) => `${l.source === "return" ? "Return" : "Complaint"} ${l.sourceNo}`;

const columns: ReadonlyArray<ReportColumn<Line>> = [
  jobColumn,
  { header: "Raised", value: (l) => l.raisedOn, cell: (l) => formatDate(l.raisedOn), priority: 2 },
  { header: "Status", value: (l) => statusText(l.status), priority: 2 },
  { header: "Customer", value: (l) => l.customerName, className: "max-w-48 truncate" },
  { header: "Item", value: (l) => l.partNo },
  {
    header: "Description",
    value: (l) => l.description,
    className: "max-w-48 truncate",
    priority: 3,
  },
  {
    header: "Because of",
    value: because,
    cell: (l) =>
      l.source === "return" ? (
        <CustomerReturnLink returnNo={l.sourceNo}>{because(l)}</CustomerReturnLink>
      ) : (
        <>
          Complaint <ComplaintLink complaintNo={l.sourceNo} />
        </>
      ),
  },
  { header: "Reason", value: (l) => l.reason },
  {
    header: "First order",
    value: (l) => l.originalOrderNo,
    cell: (l) => (l.originalOrderNo === null ? "—" : <OrderLink orderNo={l.originalOrderNo} />),
    priority: 1,
  },
  { header: "Quantity", value: (l) => l.quantity, numeric: true, format: formatInteger },
  { header: "Material", value: (l) => l.material, ...money },
];

const byWeek: ReportGrouping<Line> = {
  key: (l) => l.weekOf,
  label: (rows) => `Week of ${formatDate(rows[0]!.weekOf)}`,
};

/** The CSV has no week headings, so each row says its week. */
const csvColumns: ReadonlyArray<ReportColumn<Line>> = [
  { header: "Week of", value: (l) => l.weekOf },
  ...columns,
];

/** The material that went into making goods again, by week (docs/departures.md, "Complaints"). */
function RedoCostPage() {
  const [search, setSearch] = useReportSearch(Route);
  const range = reportRange(search);
  const customerCode = codeOf(search.customer);
  return (
    <ReportPage
      title="Redo cost"
      description="What the material issued to jobs that make goods again cost each week, in Canadian dollars."
      filename={rangeFilename("redo-cost", search)}
      atom={redoCostsQuery({ ...range, ...(customerCode ? { customerCode } : {}) })}
      content={(rows) => ({
        rows,
        columns,
        csvColumns,
        rowKey: (l: Line) => `${l.weekOf}-${l.woNo}`,
        groupBy: byWeek,
        empty: "No redo jobs were raised or issued material on these dates.",
      })}
      parameters={[
        ["Issued", rangeText(range)],
        ["Customer", customerCode ?? "All"],
      ]}
      filters={
        <>
          <DateRangeFilter label="Issued" range={range} onChange={setSearch} />
          <CustomerFilter
            value={search.customer}
            onChange={(customer) => setSearch({ customer })}
          />
        </>
      }
      footer={
        <p className="text-muted-foreground text-sm">
          A job is a redo when it was raised from a return for goods scrapped, or when a complaint
          links it or its order. Material is the board and other material issued to it in the week,
          less what came back. Labour, outwork and freight are not in it. A redo raised with nothing
          issued yet shows at $0.00.
        </p>
      }
    />
  );
}
