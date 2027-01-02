import { DESIGN_REQUEST_STATUS_LABELS, type DesignRequest, isDesignClosed } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { MessageSquareIcon, PaperclipIcon } from "lucide-react";
import { StatusBadge as Badge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { CustomerLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { column } from "@/components/setup/setup-parts";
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
  column(
    "What to draw",
    (r) => r.title,
    (title) => <OneLine fill>{title}</OneLine>,
    {
      className: fillColumn,
    },
  ),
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
  column(
    "Sent by",
    (r) => r.createdByName,
    (name) => name ?? "",
    { priority: 2 },
  ),
  { header: "Files", cell: (r) => r.files, sort: (r) => r.files, numeric: true, priority: 3 },
  {
    header: "Comments",
    cell: (r) => r.comments,
    sort: (r) => r.comments,
    numeric: true,
    priority: 3,
  },
];

/** One request on a phone, all of it a link: what the table's columns say, stacked. */
function RequestCard({ request: r }: { readonly request: DesignRequest }) {
  return (
    <Link
      to="/design-requests/$requestNo"
      params={{ requestNo: String(r.requestNo) }}
      className="hover:bg-muted/50 grid gap-1.5 py-3"
    >
      <span className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-mono font-medium">{r.requestNo}</span>
        <StatusBadge kind="designRequest" status={r.status} />
        {r.rush && <RushBadge />}
      </span>
      <span className="font-medium break-words">{r.title}</span>
      {r.company !== "" && (
        <span className="text-muted-foreground text-sm break-words">{r.company}</span>
      )}
      <span className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        {r.dueOn !== null && (
          <span>
            Due <DesignDue request={r} />
          </span>
        )}
        {r.cadNo !== "" && <span className="break-words">CAD {r.cadNo}</span>}
        {(
          [
            [PaperclipIcon, r.files, "file"],
            [MessageSquareIcon, r.comments, "comment"],
          ] as const
        ).map(
          ([Icon, count, noun]) =>
            count > 0 && (
              <span key={noun} className="flex items-center gap-1">
                <Icon className="size-3.5" aria-hidden />
                {count}
                <span className="sr-only">{count === 1 ? noun : `${noun}s`}</span>
              </span>
            ),
        )}
      </span>
    </Link>
  );
}

/** The requests as a table, or stacked where a table would scroll sideways: up to a tablet. */
export function DesignRequestTable({
  requests,
  empty,
}: {
  readonly requests: ReadonlyArray<DesignRequest>;
  readonly empty: string;
}) {
  return (
    <>
      <div className="hidden lg:block print:block">
        <DataTable
          label="Design requests"
          exportAs="design-requests"
          rows={requests}
          columns={columns}
          rowKey={(r) => r.requestNo}
          linkRows
          empty={empty}
        />
      </div>
      <div className="lg:hidden print:hidden">
        {requests.length === 0 ? (
          <p className="text-muted-foreground py-6 text-center text-sm">{empty}</p>
        ) : (
          <ul aria-label="Design requests" className="divide-y border-y">
            {requests.map((r) => (
              <li key={r.requestNo}>
                <RequestCard request={r} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
