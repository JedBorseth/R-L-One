import { QUOTE_REQUEST_STATUS_LABELS, type QuoteRequest } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { Fragment } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { OneLine } from "@/components/one-line";
import { StatusBadge } from "@/components/status-badge";
import { todayIso } from "@/lib/format";
import { customerColumn, DueOn, filesColumn, titleColumn } from "./request-columns";

/** Due on a day gone by, with the price not out yet. */
export const isLate = (r: QuoteRequest, today: string) =>
  r.dueOn !== null && r.dueOn < today && (r.status === "new" || r.status === "quoting");

export function RequestQuotes({ request }: { readonly request: QuoteRequest }) {
  if (request.quotes.length === 0) return <>—</>;
  return request.quotes.map((q, i) => (
    <Fragment key={q.quoteNo}>
      {i > 0 && ", "}
      <Link
        to="/quotes/$quoteNo"
        params={{ quoteNo: String(q.quoteNo) }}
        className="font-mono underline-offset-4 hover:underline"
      >
        {q.reference}
      </Link>
    </Fragment>
  ));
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
  titleColumn("What"),
  {
    ...customerColumn,
    csv: [
      { header: "Customer code", value: (r) => r.customerCode },
      { header: "Customer", value: (r) => r.company },
    ],
  },
  {
    header: "Status",
    cell: (r) => <StatusBadge kind="quoteRequest" status={r.status} />,
    sort: (r) => r.status,
    csv: (r) => QUOTE_REQUEST_STATUS_LABELS[r.status],
  },
  {
    header: "Due",
    cell: (r) => <DueOn on={r.dueOn} late={isLate(r, today)} />,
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
    cell: (r) => (
      <OneLine text={r.quotes.map((q) => q.reference).join(", ")}>
        <RequestQuotes request={r} />
      </OneLine>
    ),
    csv: (r) => r.quotes.map((q) => q.reference).join(", "),
    priority: "phone",
  },
  filesColumn,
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
