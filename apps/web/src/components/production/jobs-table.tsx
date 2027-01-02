import type { WorksOrderSummary } from "@rl-one/domain";
import { CheckIcon, FactoryIcon } from "lucide-react";
import { useMemo } from "react";
import { Code, EmptyMessage, StatusBadge } from "@/components/app/page";
import { DataTable, DataTableColumnHeader, useDataTable } from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { ItemFlags } from "@/components/item-flags";
import { OrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { RushBadge } from "@/components/rush";
import { Checkbox } from "@/components/ui/checkbox";
import {
  StarButton,
  type StarRow,
  starHeader,
  starredRowProps,
  useStarred,
} from "@/components/watching/stars";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger } from "@/lib/format";
import { orderNumber } from "@/lib/order-ref";
import type { InfiniteList } from "@/lib/paged-list";
import { cn } from "@/lib/utils";
import { JobWaitsFor, useAnyWaits, useWaitsText } from "./board-status";
import { SampleBadge } from "./job-sample";
import {
  DueLabel,
  dueText,
  dueTone,
  isOutstanding,
  Meter,
  ShippedBadge,
  WorksOrderStatusBadge,
} from "./status";

const columnHelper = createDataTableColumns<WorksOrderSummary>();

/** A job stars the order it is made for (a kit's component job, the kit's); a stock job, itself. */
const starRow = (job: WorksOrderSummary): StarRow => ({
  orderNo: job.orderNo ?? job.kitOrderNo,
  jobNo: job.woNo,
});

const dash = <span className="text-muted-foreground">—</span>;

/** Goods made and not yet booked to stock; a sample's boxes never go into stock. */
const toBook = (job: WorksOrderSummary) =>
  job.sample === null ? Math.max(0, job.madeQty - job.bookedToStockQty) : 0;

/** The order line the job is for, or what else it is made for. */
function OrderCell({ job }: { readonly job: WorksOrderSummary }) {
  const canOpen = useAccess().canCall("getSalesOrder");
  if (job.orderNo === null) {
    return job.sample !== null ? (
      <SampleBadge sample={job.sample} />
    ) : (
      <span className="text-muted-foreground">For stock</span>
    );
  }
  const number = orderNumber({ orderNo: job.orderNo, lineNo: job.lineNo });
  return canOpen ? <OrderLink orderNo={job.orderNo}>{number}</OrderLink> : <Code>{number}</Code>;
}

const columns = columnHelper.columns([
  columnHelper.display({
    id: "star",
    header: () => starHeader,
    cell: ({ row }) => {
      const record = starRow(row.original);
      return (
        <StarButton
          row={record}
          name={
            record.orderNo === null
              ? `job ${row.original.woNo}`
              : `order ${record.orderNo}, job ${row.original.woNo}`
          }
        />
      );
    },
    enableHiding: false,
    meta: { cellClassName: "w-9 pr-0" },
  }),
  columnHelper.accessor("woNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Job" />,
    cell: (info) => <Code>{info.getValue()}</Code>,
    meta: { label: "Job" },
  }),
  columnHelper.accessor((row) => row.customerName ?? "Stock job", {
    id: "customer",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer" />,
    cell: (info) => (
      <OneLine className="max-w-32 font-medium 2xl:max-w-56">{info.getValue()}</OneLine>
    ),
    meta: { label: "Customer" },
  }),
  columnHelper.accessor("customerPo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="PO" />,
    cell: (info) => <OneLine className="max-w-24 2xl:max-w-32">{info.getValue()}</OneLine>,
    meta: { label: "Customer PO", priority: 2 },
  }),
  columnHelper.accessor((row) => row.orderNo ?? 0, {
    id: "order",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Order" />,
    cell: ({ row }) => <OrderCell job={row.original} />,
    meta: { label: "Order", priority: 2 },
  }),
  columnHelper.accessor("partNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Item" />,
    cell: ({ row }) => (
      <span data-whole="" className="inline-flex items-center gap-1.5">
        <span className="max-w-40 truncate" title={row.original.partNo}>
          <Code>{row.original.partNo}</Code>
        </span>
        <ItemFlags ids={row.original.flagIds} />
      </span>
    ),
    meta: { label: "Item" },
  }),
  columnHelper.accessor("description", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Description" />,
    cell: (info) => (
      <OneLine fill className="text-muted-foreground min-w-24">
        {info.getValue()}
      </OneLine>
    ),
    // Shares the room left with "Waiting for".
    meta: { label: "Description", priority: 1, cellClassName: "w-1/2" },
  }),
  columnHelper.accessor("customerRef", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer ref" />,
    cell: (info) => <OneLine className="max-w-32">{info.getValue()}</OneLine>,
    meta: { label: "Customer ref", priority: 3 },
  }),
  columnHelper.accessor("quantity", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Qty" />,
    cell: (info) => formatInteger(info.getValue()),
    meta: { label: "Quantity", align: "right" },
  }),
  columnHelper.accessor("dueOn", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Due" />,
    // The colour of "Due in", which a narrow window leaves out.
    cell: ({ row: { original: job } }) => {
      const tone = dueTone(job.dueOn, job.status);
      return (
        <span className={cn("tabular", tone !== "neutral" && dueText[tone])}>
          {formatDate(job.dueOn)}
        </span>
      );
    },
    meta: { label: "Due" },
  }),
  columnHelper.accessor((job) => job.dueOn, {
    id: "dueIn",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Due in" />,
    cell: ({ row }) => <DueLabel dueOn={row.original.dueOn} status={row.original.status} />,
    // Due has its colour, so the days are the first to go.
    meta: { label: "Due in", priority: 3 },
  }),
  columnHelper.accessor("status", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => (
      <span className="inline-flex items-center gap-1.5">
        <WorksOrderStatusBadge status={info.getValue()} />
        {info.row.original.shippedInFull && (
          <ShippedBadge closedShort={info.row.original.orderClosedShort} />
        )}
        <RushBadge rush={info.row.original.rush} />
      </span>
    ),
    meta: { label: "Status" },
  }),
  columnHelper.display({
    id: "waitsFor",
    header: "Waiting for",
    cell: ({ row }) => <JobWaitsFor woNo={row.original.woNo} />,
    meta: { label: "Waiting for", cellClassName: "w-1/3", manyLines: true },
  }),
  // Where the job is now: the machine of its first step not done, even before it starts.
  columnHelper.accessor((row) => row.nextMachineCode ?? "", {
    id: "machine",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Current machine" />,
    cell: (info) =>
      info.getValue() === "outwork" ? (
        <span className="text-xs">Outwork</span>
      ) : info.getValue() ? (
        <span className="bg-muted text-foreground inline-flex h-[22px] compact:h-5 items-center rounded-md px-1.5 font-mono text-[11.5px] font-medium">
          {info.getValue()}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
    meta: { label: "Current machine" },
  }),
  columnHelper.accessor((row) => (row.quantity > 0 ? row.bookedToStockQty / row.quantity : 0), {
    id: "progress",
    header: ({ column }) => <DataTableColumnHeader column={column} title="To stock" />,
    cell: ({ row, getValue }) => {
      // A sample's boxes never go into stock.
      if (row.original.sample !== null) {
        return <span className="text-muted-foreground text-xs">Not for stock</span>;
      }
      const value = getValue();
      return (
        <div className="flex w-32 items-center gap-2">
          <Meter
            value={value}
            tone={value >= 1 ? "success" : "brand"}
            label={`Job ${row.original.woNo} booked to stock`}
          />
          <span className="text-muted-foreground w-9 text-right text-xs tabular">
            {Math.round(value * 100)}%
          </span>
        </div>
      );
    },
    meta: { priority: 3, label: "Booked to stock" },
  }),
  columnHelper.accessor((row) => toBook(row), {
    id: "toBook",
    header: ({ column }) => <DataTableColumnHeader column={column} title="To book" />,
    cell: (info) =>
      info.getValue() > 0 ? (
        <span className="text-warning-ink font-medium">{formatInteger(info.getValue())}</span>
      ) : (
        dash
      ),
    meta: { label: "To book to stock", align: "right" },
  }),
  columnHelper.accessor((row) => (row.jobSheetPrintedAt ? "Printed" : "Outstanding"), {
    id: "jobSheet",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Job sheet" />,
    cell: ({ row }) =>
      row.original.jobSheetPrintedAt ? (
        <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
          <CheckIcon className="text-success size-3.5" />
          Printed
        </span>
      ) : isOutstanding(row.original.status) && !row.original.shippedInFull ? (
        <StatusBadge tone="warning">To print</StatusBadge>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
    meta: { priority: 1, label: "Job sheet" },
  }),
]);

/** Jobs picked on the list, for one print run of their job sheets. */
export interface JobPicking {
  readonly picked: ReadonlySet<number>;
  readonly onChange: (next: ReadonlySet<number>) => void;
  /** No more can be picked than this. */
  readonly max: number;
}

/** A first column of checkboxes to pick jobs. */
const pickColumn = (picking: JobPicking) =>
  columnHelper.display({
    id: "pick",
    header: ({ table }) => {
      const ids = table.getRowModel().rows.map((r) => r.original.woNo);
      const pickedHere = ids.filter((id) => picking.picked.has(id)).length;
      return (
        <Checkbox
          aria-label="Pick every job on this page"
          checked={
            pickedHere > 0 && pickedHere === ids.length
              ? true
              : pickedHere > 0
                ? "indeterminate"
                : false
          }
          onCheckedChange={(v) => {
            const next = new Set(picking.picked);
            for (const id of ids) {
              if (v !== true) next.delete(id);
              else if (next.size < picking.max) next.add(id);
            }
            picking.onChange(next);
          }}
        />
      );
    },
    cell: ({ row }) => {
      const id = row.original.woNo;
      const checked = picking.picked.has(id);
      return (
        // The row opens the job; picking it must not.
        // biome-ignore lint/a11y/noStaticElementInteractions: stops the row's click only
        // biome-ignore lint/a11y/useKeyWithClickEvents: the checkbox handles the keyboard
        <span onClick={(e) => e.stopPropagation()}>
          <Checkbox
            aria-label={`Pick job ${id}`}
            checked={checked}
            disabled={!checked && picking.picked.size >= picking.max}
            onCheckedChange={(v) => {
              const next = new Set(picking.picked);
              if (v === true) next.add(id);
              else next.delete(id);
              picking.onChange(next);
            }}
          />
        </span>
      );
    },
    meta: { label: "Pick" },
  });

/** The jobs loaded so far, as the server sent them (it searches, filters, sorts and pages). */
export function JobsTable({
  rows,
  list,
  emptyTitle = "No jobs match",
  picking,
}: {
  readonly rows: ReadonlyArray<WorksOrderSummary>;
  /** The list they are of: a heading loads the rest of it to sort every job. */
  readonly list: Pick<InfiniteList<unknown, unknown>, "hasMore" | "loadAll" | "whole">;
  readonly emptyTitle?: string;
  /** Adds a column to pick jobs (outstanding job sheets, to print). */
  readonly picking?: JobPicking;
}) {
  const starred = useStarred();
  // A column none of these jobs has anything in only takes room from the others.
  const anyWaits = useAnyWaits(rows);
  const waits = useWaitsText();
  const anyToBook = rows.some((job) => toBook(job) > 0);
  const shown = useMemo(
    () =>
      columns
        .filter((c) => (c.id !== "waitsFor" || anyWaits) && (c.id !== "toBook" || anyToBook))
        .map((c) =>
          c.id === "waitsFor" ? columnHelper.accessor(waits, { ...c, id: "waitsFor" }) : c,
        ),
    [anyWaits, anyToBook, waits],
  );
  const table = useDataTable({
    data: rows,
    columns: picking ? [pickColumn(picking), ...shown] : shown,
    server: { sorts: [], list },
    pageSize: rows.length || 1,
    getRowId: (r) => String(r.woNo),
  });
  return (
    <DataTable
      table={table}
      oneLine
      rowProps={(job) => starredRowProps(starred(starRow(job)))}
      linkColumn="woNo"
      getRowLink={(job) => ({ to: "/production/$woNo", params: { woNo: String(job.woNo) } })}
      emptyState={
        <EmptyMessage
          icon={FactoryIcon}
          title={emptyTitle}
          description="Try another search, or show every job."
        />
      }
    />
  );
}
