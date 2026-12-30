import { DESIGN_REQUEST_STATUS_LABELS, type DesignRequest, isDesignClosed } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { StatusBadge as Badge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { CustomerLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { StatusBadge } from "@/components/status-badge";
import { date, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Past its due date, with the drawing not in yet. */
const isLate = (r: DesignRequest, today: string) =>
  r.dueOn !== null && r.dueOn < today && !isDesignClosed(r.status) && r.status !== "review";

/** When the drawing is due, saying so when it is late. */
export function DesignDue({ request: r }: { readonly request: DesignRequest }) {
  const late = isLate(r, todayIso());
  return (
    <span className={cn(late && "text-critical-ink font-medium")}>
      {date(r.dueOn)}
      {late && " (late)"}
    </span>
  );
}

export function RushBadge() {
  return <Badge tone="critical">Rush</Badge>;
}

const columns: ReadonlyArray<Column<DesignRequest>> = [
  {
    header: "Request",
    cell: (r) => (
      <Link
        to="/design-requests/$requestNo"
        params={{ requestNo: String(r.requestNo) }}
        className="font-mono font-medium underline-offset-4 hover:underline"
      >
        {r.requestNo}
      </Link>
    ),
    sort: (r) => r.requestNo,
  },
  {
    header: "What to draw",
    cell: (r) => <OneLine fill>{r.title}</OneLine>,
    sort: (r) => r.title,
    className: fillColumn,
  },
  {
    header: "Rush",
    cell: (r) => (r.rush ? <RushBadge /> : ""),
    sort: (r) => (r.rush ? 0 : 1),
    csv: (r) => (r.rush ? "Rush" : ""),
  },
  {
    header: "Customer",
    cell: (r) => (
      <OneLine text={r.company}>
        {r.customerCode === null ? (
          r.company
        ) : (
          <CustomerLink code={r.customerCode}>{r.company}</CustomerLink>
        )}
      </OneLine>
    ),
    sort: (r) => r.company,
    csv: (r) => r.company,
  },
  {
    header: "Status",
    cell: (r) => <StatusBadge kind="designRequest" status={r.status} />,
    sort: (r) => r.status,
    csv: (r) => DESIGN_REQUEST_STATUS_LABELS[r.status],
  },
  { header: "Due", cell: (r) => <DesignDue request={r} />, sort: (r) => r.dueOn },
  { header: "CAD number", cell: (r) => r.cadNo, sort: (r) => r.cadNo, priority: 1 },
  {
    header: "Sent by",
    cell: (r) => r.createdByName ?? "",
    sort: (r) => r.createdByName,
    priority: 2,
  },
  { header: "Files", cell: (r) => r.files, sort: (r) => r.files, numeric: true, priority: 3 },
  {
    header: "Comments",
    cell: (r) => r.comments,
    sort: (r) => r.comments,
    numeric: true,
    priority: 3,
  },
];

export function DesignRequestTable({
  requests,
  empty,
}: {
  readonly requests: ReadonlyArray<DesignRequest>;
  readonly empty: string;
}) {
  return (
    <DataTable
      label="Design requests"
      exportAs="design-requests"
      rows={requests}
      columns={columns}
      rowKey={(r) => r.requestNo}
      linkRows
      empty={empty}
    />
  );
}
