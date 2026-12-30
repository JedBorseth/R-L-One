import { QUOTE_REQUEST_STATUS_LABELS, type QuoteRequest } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { type Column, DataTable } from "@/components/data-table";
import { CustomerLink } from "@/components/links";
import { StatusBadge } from "@/components/status-badge";
import { date, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Due on a day gone by, with the price not out yet. */
export const isLate = (r: QuoteRequest, today: string) =>
  r.dueOn !== null && r.dueOn < today && (r.status === "new" || r.status === "quoting");

/** The quotes started from a request. */
export function RequestQuotes({ request }: { readonly request: QuoteRequest }) {
  if (request.quotes.length === 0) return <>—</>;
  return (
    <span className="flex flex-wrap gap-x-2">
      {request.quotes.map((q) => (
        <Link
          key={q.quoteNo}
          to="/quotes/$quoteNo"
          params={{ quoteNo: String(q.quoteNo) }}
          className="font-mono underline-offset-4 hover:underline"
        >
          {q.reference}
        </Link>
      ))}
    </span>
  );
}

const columns = (today: string): ReadonlyArray<Column<QuoteRequest>> => [
  {
    header: "Request",
    cell: (r) => (
      <Link
        to="/quote-requests/$requestNo"
        params={{ requestNo: String(r.requestNo) }}
        className="font-mono font-medium underline-offset-4 hover:underline"
      >
        {r.requestNo}
      </Link>
    ),
    sort: (r) => r.requestNo,
  },
  { header: "What", cell: (r) => r.title, sort: (r) => r.title, wrap: true },
  {
    header: "Customer",
    cell: (r) =>
      r.customerCode === null ? (
        r.company
      ) : (
        <CustomerLink code={r.customerCode}>{r.company}</CustomerLink>
      ),
    sort: (r) => r.company,
    csv: [
      { header: "Customer code", value: (r) => r.customerCode },
      { header: "Customer", value: (r) => r.company },
    ],
    wrap: true,
  },
  {
    header: "Status",
    cell: (r) => <StatusBadge kind="quoteRequest" status={r.status} />,
    sort: (r) => r.status,
    csv: (r) => QUOTE_REQUEST_STATUS_LABELS[r.status],
  },
  {
    header: "Due",
    cell: (r) => (
      <span className={cn(isLate(r, today) && "text-critical-ink font-medium")}>
        {date(r.dueOn)}
        {isLate(r, today) && " (late)"}
      </span>
    ),
    sort: (r) => r.dueOn,
  },
  {
    header: "Assigned to",
    cell: (r) =>
      r.assignedToName ?? r.assignedTo ?? <span className="text-muted-foreground">Nobody</span>,
    sort: (r) => r.assignedToName ?? r.assignedTo,
    priority: 1,
  },
  {
    header: "Quotes",
    cell: (r) => <RequestQuotes request={r} />,
    csv: (r) => r.quotes.map((q) => q.reference).join(", "),
    priority: 1,
  },
  { header: "Files", cell: (r) => r.files, sort: (r) => r.files, numeric: true, priority: 3 },
];

export function QuoteRequestTable({
  requests,
  empty,
}: {
  readonly requests: ReadonlyArray<QuoteRequest>;
  readonly empty: string;
}) {
  return (
    <DataTable
      label="Quote requests"
      exportAs="quote-requests"
      rows={requests}
      columns={columns(todayIso())}
      rowKey={(r) => r.requestNo}
      linkRows
      empty={empty}
    />
  );
}
