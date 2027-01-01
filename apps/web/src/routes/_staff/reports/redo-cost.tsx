import { useAtomValue } from "@effect/atom-react";
import type { RedoCostLine } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CustomerFilter } from "@/components/account-filter";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { ListHead } from "@/components/data-table/frozen";
import { DateFilter, FilterBar } from "@/components/filters";
import { ComplaintLink, CustomerReturnLink, JobLink, OrderLink } from "@/components/links";
import { PeriodFilter } from "@/components/period-filter";
import { QueryView } from "@/components/query-view";
import { codeOf } from "@/components/report/order-report";
import { rangeText, reportRange } from "@/components/report/production-filters";
import {
  ReportActions,
  type ReportColumn,
  type ReportGrouping,
  ReportTable,
} from "@/components/report/report";
import { printTable } from "@/components/report/report-print";
import { statusText } from "@/components/status-badge";
import { formatDate, formatInteger, formatMoney } from "@/lib/format";
import { day, searchParams, string } from "@/lib/search-params";
import { redoCostsQuery } from "@/rpc/production-reports";

export const Route = createFileRoute("/_staff/reports/redo-cost")({
  validateSearch: searchParams({ from: day, to: day, customer: string }),
  component: RedoCostPage,
});

type Line = RedoCostLine;

const title = "Redo cost";
const description =
  "What the material issued to jobs that make goods again cost each week, in Canadian dollars.";
const empty = "No redo jobs were raised or issued material on these dates.";

const because = (l: Line) => `${l.source === "return" ? "Return" : "Complaint"} ${l.sourceNo}`;

const columns: ReadonlyArray<ReportColumn<Line>> = [
  { header: "Job", value: (l) => l.woNo, cell: (l) => <JobLink woNo={l.woNo} /> },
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
  {
    header: "Material",
    value: (l) => l.material,
    numeric: true,
    format: formatMoney,
    total: "sum",
  },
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

const rowKey = (l: Line) => `${l.weekOf}-${l.woNo}`;

/** The material that went into making goods again, by week (docs/departures.md, "Complaints"). */
function RedoCostPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const { from, to } = reportRange(search);
  const customerCode = codeOf(search.customer);
  const atom = redoCostsQuery({ from, to, ...(customerCode ? { customerCode } : {}) });

  return (
    <Page>
      <PageHeader
        eyebrow="Reports"
        title={title}
        description={description}
        actions={
          <ClientOnly
            fallback={
              <ReportActions filename="" columns={csvColumns} rows={undefined} print={undefined} />
            }
          >
            <Actions
              atom={atom}
              filename={`redo-cost-${from}-to-${to}`}
              dates={rangeText(search)}
              customer={customerCode}
            />
          </ClientOnly>
        }
      />
      <Panel contentClassName="space-y-4 print:p-0" className="print:shadow-none">
        <ListHead className="print:hidden">
          <FilterBar>
            <DateFilter
              label="Issued from"
              value={from}
              onChange={(value) => setSearch({ from: value })}
            />
            <DateFilter
              label="Issued to"
              value={to}
              onChange={(value) => setSearch({ to: value })}
            />
            <PeriodFilter from={from} to={to} onChange={setSearch} />
            <CustomerFilter
              value={search.customer}
              onChange={(customer) => setSearch({ customer })}
            />
          </FilterBar>
        </ListHead>
        <QueryView atom={atom}>
          {(rows) => (
            <ReportTable
              label={title}
              rows={rows}
              columns={columns}
              rowKey={rowKey}
              groupBy={byWeek}
              empty={empty}
            />
          )}
        </QueryView>
        <p className="text-muted-foreground text-sm">
          A job is a redo when it was raised from a return for goods scrapped, or when a complaint
          links it or its order. Material is the board and other material issued to it in the week,
          less what came back. Labour, outwork and freight are not in it. A redo raised with nothing
          issued yet shows at $0.00.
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
}: {
  readonly atom: ReturnType<typeof redoCostsQuery>;
  readonly filename: string;
  readonly dates: string;
  readonly customer: string | undefined;
}) {
  const result = useAtomValue(atom);
  const rows = AsyncResult.isSuccess(result) ? result.value : undefined;
  return (
    <ReportActions
      filename={filename}
      columns={csvColumns}
      rows={rows}
      print={
        rows && {
          title,
          description,
          parameters: [
            ["Issued", dates],
            ["Customer", customer ?? "All"],
          ],
          tables: [printTable({ columns, rows, rowKey, groupBy: byWeek, empty })],
        }
      }
    />
  );
}
