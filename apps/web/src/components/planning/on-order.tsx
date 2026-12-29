import { useAtomValue } from "@effect/atom-react";
import { STOCK_ON_ORDER_LIMIT, type StockOnOrder, type StockOnOrderLine } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PackageCheckIcon, TriangleAlertIcon } from "lucide-react";
import { Code, EmptyMessage, Panel, StatusBadge } from "@/components/app/page";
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
import { boardSize } from "@/components/stock/part-no";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger, formatNumber, todayIso } from "@/lib/format";
import { stockOnOrderQuery } from "@/rpc/queues";

/**
 * The planning page's "On order" view: stock bought that has not all arrived, the job each line
 * is for, and which jobs are planned to run before their stock is due. A line leaves it when it
 * is received in full, closed or cancelled.
 */

const unitOf = (line: StockOnOrderLine) =>
  line.kind === "board" ? "sheets" : line.kind === "roll" ? "lb" : line.unitCode;

/** How a line bears on the plan: what the Plan column says and the filter offers. */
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

const dash = <span className="text-muted-foreground">—</span>;

function PoCell({ line }: { readonly line: StockOnOrderLine }) {
  const canOpen = useAccess().canCall("getPurchaseOrder");
  return canOpen ? <PurchaseOrderLink poNo={line.poNo} /> : <Code>{line.poNo}</Code>;
}

/** The job the line is for, else the order, else stock. */
function ForCell({ line }: { readonly line: StockOnOrderLine }) {
  const canOpen = useAccess().canCall("getSalesOrder");
  if (line.job !== null) return <JobLink woNo={line.job.woNo} />;
  if (line.orderNo === null) return <span className="text-muted-foreground">For stock</span>;
  return (
    <span data-whole="">
      <OrderRef customerPo={line.customerPo} orderNo={line.orderNo} link={canOpen} />
    </span>
  );
}

/** The board's grade and flute, or what any other item is. */
const describe = (l: StockOnOrderLine) =>
  [l.grade, l.fluteCode].filter(Boolean).join(" ") || l.description;

const helper = createDataTableColumns<StockOnOrderLine>();
const columns = helper.columns([
  helper.accessor((l) => `${l.poNo}/${l.lineNo}`, {
    id: "po",
    header: ({ column }) => <DataTableColumnHeader column={column} title="PO" />,
    cell: ({ row }) => <PoCell line={row.original} />,
    meta: { label: "PO" },
  }),
  helper.accessor("lineNo", {
    header: "Line",
    enableSorting: false,
    enableGlobalFilter: false,
    cell: (info) => info.getValue(),
    meta: { label: "Line", align: "right", priority: 3 },
  }),
  helper.accessor("supplierName", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Supplier" />,
    cell: (info) => (
      <span
        data-whole=""
        className="block max-w-36 truncate 2xl:max-w-56"
        title={info.getValue()}
      >
        {info.getValue()}
      </span>
    ),
    meta: { label: "Supplier", facet: {} },
  }),
  helper.accessor((l) => `${l.partNo} ${l.description}`, {
    id: "item",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Board or item" />,
    cell: ({ row: { original: l } }) => {
      const size = boardSize(l.partNo, l.deckle16ths, l.chop16ths);
      return size === null ? (
        <Code>{l.partNo}</Code>
      ) : (
        <span data-whole="" className="font-medium tabular" title={l.partNo}>
          {size}
        </span>
      );
    },
    meta: { label: "Board or item" },
  }),
  helper.accessor((l) => describe(l), {
    id: "grade",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Grade" />,
    cell: (info) => (
      <span data-whole="" className="block max-w-40 truncate" title={info.getValue()}>
        {info.getValue() || "—"}
      </span>
    ),
    meta: { label: "Grade or description", priority: 1 },
  }),
  helper.accessor("partNo", {
    header: "Part no.",
    enableSorting: false,
    enableGlobalFilter: false,
    cell: (info) => <Code>{info.getValue()}</Code>,
    meta: { label: "Part no.", priority: 3 },
  }),
  helper.accessor("quantity", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Ordered" />,
    cell: (info) => formatNumber(info.getValue()),
    meta: { priority: 3, label: "Ordered", align: "right" },
  }),
  helper.accessor("receivedQty", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Received" />,
    cell: (info) => formatNumber(info.getValue()),
    meta: { priority: 3, label: "Received", align: "right" },
  }),
  helper.accessor("outstandingQty", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="To come" />,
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
        <span data-whole="">
          <DueDate dueOn={l.dueOn} />
        </span>
      ),
    meta: { label: "Stock due" },
  }),
  helper.accessor((l) => `${l.job?.woNo ?? ""} ${l.orderNo ?? ""} ${l.customerPo}`.trim(), {
    id: "job",
    header: ({ column }) => <DataTableColumnHeader column={column} title="For" />,
    cell: ({ row }) => <ForCell line={row.original} />,
    meta: { label: "For" },
  }),
  helper.accessor(
    (l) => (l.job !== null || l.orderNo !== null ? (l.customerName ?? "Stock job") : ""),
    {
      id: "customer",
      header: ({ column }) => <DataTableColumnHeader column={column} title="Customer" />,
      cell: (info) =>
        info.getValue() ? (
          <span
            data-whole=""
            className="block max-w-36 truncate 2xl:max-w-56"
            title={info.getValue()}
          >
            {info.getValue()}
          </span>
        ) : (
          dash
        ),
      meta: { label: "Customer", priority: 1 },
    },
  ),
  helper.accessor((l) => l.job?.dueOn ?? "9999", {
    id: "jobDue",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Job due" />,
    cell: ({ row: { original: l } }) => (
      <span data-whole="">
        <DueDate dueOn={l.job?.dueOn ?? null} />
      </span>
    ),
    meta: { priority: 2, label: "Job due" },
  }),
  helper.accessor((l) => l.job?.nextPlannedOn ?? "9999", {
    id: "next",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Next step" />,
    enableGlobalFilter: false,
    cell: ({ row: { original: l } }) => <NextStep line={l} />,
    meta: { label: "Next step" },
  }),
  helper.accessor((l) => effectOf(l), {
    id: "plan",
    header: "Plan",
    enableSorting: false,
    enableGlobalFilter: false,
    filterFn: "oneOf",
    cell: (info) => {
      const effect = info.getValue();
      return effect === "early" ? (
        <StatusBadge tone="critical">{effectLabel(effect)}</StatusBadge>
      ) : (
        <span data-whole="" className="text-muted-foreground">
          {effectLabel(effect)}
        </span>
      );
    },
    meta: { label: "Plan", facet: { options: effectOptions } },
  }),
]);

/** The job's next step: its machine and the day it is planned. */
function NextStep({ line }: { readonly line: StockOnOrderLine }) {
  const { job } = line;
  if (job === null) return dash;
  if (job.nextMachineCode === null) {
    return <span className="text-muted-foreground">No step to run</span>;
  }
  return (
    <span
      data-whole=""
      className={effectOf(line) === "early" ? "text-critical-ink font-medium" : undefined}
    >
      <span className="font-mono text-xs font-semibold">{job.nextMachineCode}</span>{" "}
      {job.nextPlannedOn === null ? "not planned" : formatDate(job.nextPlannedOn)}
    </span>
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
