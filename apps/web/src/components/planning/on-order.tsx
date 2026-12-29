import { useAtomValue } from "@effect/atom-react";
import { STOCK_ON_ORDER_LIMIT, type StockOnOrder, type StockOnOrderLine } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PackageCheckIcon, TriangleAlertIcon } from "lucide-react";
import { Code, EmptyMessage, Panel, StatusBadge } from "@/components/app/page";
import { cellWithNote } from "@/components/data-table/condensed";
import {
  DataTable,
  DataTableColumnHeader,
  DataTableSkeleton,
  DataTableToolbar,
  useDataTable,
} from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { DataTableScrollRows } from "@/components/data-table/infinite";
import { JobLink, OrderRef, PurchaseOrderLink } from "@/components/links";
import { DueDate } from "@/components/purchasing/po-meta";
import { PartNo } from "@/components/stock/part-no";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger, formatNumber, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import { stockOnOrderQuery } from "@/rpc/queues";

/**
 * The planning page's "On order" view: stock bought that has not all arrived, the job each line
 * is for, and which jobs are planned to run before their stock is due. A line leaves it when it
 * is received in full, closed or cancelled.
 */

const unitOf = (line: StockOnOrderLine) =>
  line.kind === "board" ? "sheets" : line.kind === "roll" ? "lb" : line.unitCode;

/** How a line bears on the plan: what the last column says and the filter offers. */
type Effect = "early" | "waiting" | "covered" | "stock";
const effectOf = ({ job }: StockOnOrderLine): Effect =>
  job === null ? "stock" : job.runsBeforeStock ? "early" : job.waiting ? "waiting" : "covered";
const effectOptions: ReadonlyArray<{ readonly value: Effect; readonly label: string }> = [
  { value: "early", label: "Runs before its stock" },
  { value: "waiting", label: "Waiting for stock" },
  { value: "covered", label: "Not held up" },
  { value: "stock", label: "For stock" },
];
const effectLabel = (effect: Effect) => effectOptions.find((o) => o.value === effect)?.label ?? "";

function PoCell({ line }: { readonly line: StockOnOrderLine }) {
  const canOpen = useAccess().canCall("getPurchaseOrder");
  return (
    <div className={cellWithNote}>
      {canOpen ? <PurchaseOrderLink poNo={line.poNo} /> : <Code>{line.poNo}</Code>}
      <span className="text-muted-foreground text-xs">Line {line.lineNo}</span>
    </div>
  );
}

function JobCell({ line }: { readonly line: StockOnOrderLine }) {
  const { job } = line;
  return (
    <div className={cn(cellWithNote, "max-w-52 compact:max-w-80")}>
      {job !== null ? (
        <JobLink woNo={job.woNo} />
      ) : line.orderNo !== null ? (
        <OrderRef customerPo={line.customerPo} orderNo={line.orderNo} />
      ) : (
        <span>For stock</span>
      )}
      {(job !== null || line.orderNo !== null) && (
        <span className="text-muted-foreground truncate text-xs">
          {line.customerName ?? "Stock job"}
        </span>
      )}
    </div>
  );
}

const helper = createDataTableColumns<StockOnOrderLine>();
const columns = helper.columns([
  helper.accessor((l) => `${l.poNo}/${l.lineNo}`, {
    id: "po",
    header: ({ column }) => <DataTableColumnHeader column={column} title="PO" />,
    cell: ({ row }) => <PoCell line={row.original} />,
    meta: { label: "PO" },
  }),
  helper.accessor("supplierName", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Supplier" />,
    cell: (info) => <span className="block max-w-44 truncate">{info.getValue()}</span>,
    meta: { label: "Supplier", facet: {} },
  }),
  helper.accessor((l) => `${l.partNo} ${l.grade} ${l.description}`, {
    id: "item",
    header: "Board or item",
    enableSorting: false,
    cell: ({ row: { original: l } }) => (
      <div className={cn(cellWithNote, "max-w-60 compact:max-w-80")}>
        <PartNo partNo={l.partNo} width16ths={l.deckle16ths} length16ths={l.chop16ths} />
        <span className="text-muted-foreground truncate text-xs">
          {[l.grade, l.fluteCode].filter(Boolean).join(" ") || l.description}
        </span>
      </div>
    ),
    meta: { label: "Board or item" },
  }),
  helper.accessor("quantity", {
    header: "Ordered",
    cell: (info) => formatNumber(info.getValue()),
    meta: { priority: 2, label: "Ordered", align: "right" },
  }),
  helper.accessor("receivedQty", {
    header: "Received",
    cell: (info) => formatNumber(info.getValue()),
    meta: { priority: 2, label: "Received", align: "right" },
  }),
  helper.accessor("outstandingQty", {
    header: "To come",
    cell: ({ row: { original: l } }) => (
      <span>
        <span className="font-semibold">{formatNumber(l.outstandingQty)}</span>{" "}
        <span className="text-muted-foreground text-xs">{unitOf(l)}</span>
      </span>
    ),
    meta: { label: "To come", align: "right" },
  }),
  helper.accessor((l) => l.dueOn ?? "9999", {
    id: "due",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Stock due" />,
    cell: ({ row: { original: l } }) =>
      l.dueOn === null ? (
        <span className="text-muted-foreground">No date</span>
      ) : (
        <DueDate dueOn={l.dueOn} stacked />
      ),
    meta: { label: "Stock due" },
  }),
  helper.accessor((l) => `${l.job?.woNo ?? ""} ${l.customerName ?? ""} ${l.customerPo}`, {
    id: "job",
    header: "For",
    enableSorting: false,
    cell: ({ row }) => <JobCell line={row.original} />,
    meta: { label: "For" },
  }),
  helper.accessor((l) => l.job?.dueOn ?? "9999", {
    id: "jobDue",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Job due" />,
    cell: ({ row: { original: l } }) => <DueDate dueOn={l.job?.dueOn ?? null} stacked />,
    meta: { priority: 1, label: "Job due" },
  }),
  helper.accessor((l) => effectOf(l), {
    id: "plan",
    header: "Next step",
    enableSorting: false,
    enableGlobalFilter: false,
    filterFn: "oneOf",
    cell: ({ row: { original: l } }) => <NextStep line={l} />,
    meta: { label: "Plan", facet: { options: effectOptions } },
  }),
]);

/** The job's next step and whether its stock will be here for it. */
function NextStep({ line }: { readonly line: StockOnOrderLine }) {
  const { job } = line;
  if (job === null) return <span className="text-muted-foreground">—</span>;
  const effect = effectOf(line);
  return (
    <div className={cn(cellWithNote, "items-start gap-0.5")}>
      <span className={cn(effect === "early" && "text-critical-ink font-medium")}>
        {job.nextMachineCode === null ? (
          <span className="text-muted-foreground">No step to run</span>
        ) : (
          <>
            <span className="font-mono text-xs font-semibold">{job.nextMachineCode}</span>{" "}
            {job.nextPlannedOn === null ? "not planned" : formatDate(job.nextPlannedOn)}
          </>
        )}
      </span>
      {effect === "early" ? (
        <StatusBadge tone="critical">{effectLabel(effect)}</StatusBadge>
      ) : (
        <span className="text-muted-foreground text-xs">{effectLabel(effect)}</span>
      )}
    </div>
  );
}

/** How many lines are on order, for the view's tab. */
export function OnOrderCount() {
  const result = useAtomValue(stockOnOrderQuery(todayIso()));
  if (!AsyncResult.isSuccess(result)) return null;
  return (
    <span className="bg-muted-foreground/15 rounded px-1.5 text-xs tabular">
      {formatInteger(result.value.total)}
    </span>
  );
}

export function OnOrderView() {
  const result = useAtomValue(stockOnOrderQuery(todayIso()));
  return (
    <Panel
      title="Stock on order"
      description="Board, rolls and bought-in parts on purchase orders that haven't all come in. A line drops off when it is received in full or closed. Jobs planned to run before their stock is due come first, then the soonest due. Outwork is under the board."
      contentClassName="space-y-4"
    >
      {AsyncResult.isSuccess(result) ? (
        <OnOrderTable view={result.value} />
      ) : AsyncResult.isFailure(result) ? (
        <EmptyMessage
          icon={TriangleAlertIcon}
          title="Couldn't load what is on order"
          description="The server didn't answer. Reload the page to try again."
        />
      ) : (
        <DataTableSkeleton columns={10} />
      )}
    </Panel>
  );
}

function OnOrderTable({ view }: { readonly view: StockOnOrder }) {
  const { lines, total } = view;
  const table = useDataTable({ data: lines, columns, getRowId: (l) => String(l.poLineId) });
  if (total === 0) {
    return (
      <EmptyMessage
        icon={PackageCheckIcon}
        title="Nothing on order"
        description="Everything bought has come in."
      />
    );
  }
  const early = new Set(lines.flatMap((l) => (l.job?.runsBeforeStock ? [l.job.woNo] : []))).size;
  return (
    <>
      {early > 0 && (
        <p
          role="status"
          className="bg-critical-soft text-critical-ink flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium"
        >
          <TriangleAlertIcon className="size-4 shrink-0" />
          {formatInteger(early)} {early === 1 ? "job is" : "jobs are"} planned to run before{" "}
          {early === 1 ? "its" : "their"} stock is due.
        </p>
      )}
      <DataTableToolbar table={table} searchPlaceholder="Job, customer, PO, board…" />
      <DataTable table={table} />
      <DataTableScrollRows table={table} noun="lines" />
      {total > lines.length && (
        <p className="text-muted-foreground text-xs">
          Showing the first {formatInteger(STOCK_ON_ORDER_LIMIT)} of {formatInteger(total)} lines.
          The order book lists them all.
        </p>
      )}
    </>
  );
}
