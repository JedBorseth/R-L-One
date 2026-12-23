import type { WorksOrderSummary } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import { CheckIcon, FactoryIcon } from "lucide-react";
import { Code, EmptyMessage, StatusBadge } from "@/components/app/page";
import { DataTable, useDataTable } from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { ItemFlags } from "@/components/item-flags";
import { OrderRef } from "@/components/links";
import { Checkbox } from "@/components/ui/checkbox";
import {
  StarButton,
  type StarRow,
  starHeader,
  starredRowProps,
  useStarred,
} from "@/components/watching/stars";
import { formatDate, formatInteger } from "@/lib/format";
import { JobToolingLines } from "./board-status";
import { SampleBadge } from "./job-sample";
import { DueLabel, isOutstanding, Meter, WorksOrderStatusBadge } from "./status";

const columnHelper = createDataTableColumns<WorksOrderSummary>();

/** A job stars the order it is made for (a kit's component job, the kit's); a stock job, itself. */
const starRow = (job: WorksOrderSummary): StarRow => ({
  orderNo: job.orderNo ?? job.kitOrderNo,
  jobNo: job.woNo,
});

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
    header: "Job",
    cell: (info) => <Code>{info.getValue()}</Code>,
    meta: { label: "Job" },
  }),
  columnHelper.accessor((row) => row.customerName ?? "Stock job", {
    id: "customer",
    header: "Customer",
    cell: ({ row }) => (
      <div className="flex max-w-56 flex-col leading-tight">
        <span className="truncate font-medium">{row.original.customerName ?? "Stock job"}</span>
        {row.original.orderNo !== null ? (
          <span className="truncate text-xs">
            <OrderRef
              customerPo={row.original.customerPo}
              orderNo={row.original.orderNo}
              lineNo={row.original.lineNo}
            />
          </span>
        ) : row.original.sample !== null ? (
          <SampleBadge sample={row.original.sample} className="mt-0.5 self-start" />
        ) : (
          <span className="text-muted-foreground text-[11px]">For stock</span>
        )}
      </div>
    ),
    meta: { label: "Customer" },
  }),
  columnHelper.accessor("partNo", {
    header: "Item",
    cell: ({ row }) => (
      <div className="flex max-w-64 flex-col leading-tight">
        <span className="inline-flex items-center gap-1.5">
          <Code>{row.original.partNo}</Code>
          <ItemFlags ids={row.original.flagIds} />
        </span>
        <span className="text-muted-foreground truncate text-xs">
          {row.original.description || "—"}
        </span>
        {row.original.customerRef && (
          <span className="text-muted-foreground truncate text-[11px]">
            Ref {row.original.customerRef}
          </span>
        )}
      </div>
    ),
    meta: { label: "Item" },
  }),
  columnHelper.accessor("quantity", {
    header: "Qty",
    cell: (info) => formatInteger(info.getValue()),
    meta: { label: "Quantity", align: "right" },
  }),
  columnHelper.accessor("dueOn", {
    header: "Due",
    cell: ({ row }) => (
      <div className="flex flex-col leading-tight">
        <span className="tabular">{formatDate(row.original.dueOn)}</span>
        <DueLabel dueOn={row.original.dueOn} status={row.original.status} />
      </div>
    ),
    meta: { label: "Due" },
  }),
  columnHelper.accessor("status", {
    header: "Status",
    cell: (info) => (
      <>
        <WorksOrderStatusBadge status={info.getValue()} />
        <JobToolingLines woNo={info.row.original.woNo} />
      </>
    ),
    meta: { label: "Status" },
  }),
  // Where the job is now: the machine of its first step not done, even before it starts.
  columnHelper.accessor((row) => row.nextMachineCode ?? "", {
    id: "machine",
    header: "Current machine",
    cell: (info) =>
      info.getValue() === "outwork" ? (
        <span className="text-xs">Outwork</span>
      ) : info.getValue() ? (
        <span className="bg-muted text-foreground inline-flex h-[22px] items-center rounded-md px-1.5 font-mono text-[11.5px] font-medium">
          {info.getValue()}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
    meta: { label: "Current machine" },
  }),
  columnHelper.accessor((row) => (row.quantity > 0 ? row.bookedToStockQty / row.quantity : 0), {
    id: "progress",
    header: "To stock",
    cell: ({ row, getValue }) => {
      // A sample's boxes never go into stock.
      if (row.original.sample !== null) {
        return <span className="text-muted-foreground text-xs">Not for stock</span>;
      }
      const value = getValue();
      const waiting = row.original.madeQty - row.original.bookedToStockQty;
      return (
        <div className="flex flex-col gap-0.5">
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
          {waiting > 0 && (
            <span className="text-warning-ink text-[11px] font-medium">
              {formatInteger(waiting)} to book
            </span>
          )}
        </div>
      );
    },
    meta: { priority: 2, label: "Booked to stock" },
  }),
  columnHelper.accessor((row) => (row.jobSheetPrintedAt ? "Printed" : "Outstanding"), {
    id: "jobSheet",
    header: "Job sheet",
    cell: ({ row }) =>
      row.original.jobSheetPrintedAt ? (
        <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
          <CheckIcon className="text-success size-3.5" />
          Printed
        </span>
      ) : isOutstanding(row.original.status) ? (
        <StatusBadge tone="warning">To print</StatusBadge>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
    meta: { priority: 2, label: "Job sheet" },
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
  emptyTitle = "No jobs match",
  picking,
}: {
  readonly rows: ReadonlyArray<WorksOrderSummary>;
  readonly emptyTitle?: string;
  /** Adds a column to pick jobs (outstanding job sheets, to print). */
  readonly picking?: JobPicking;
}) {
  const navigate = useNavigate();
  const starred = useStarred();
  const table = useDataTable({
    data: rows,
    columns: picking ? [pickColumn(picking), ...columns] : columns,
    pageSize: rows.length || 1,
    getRowId: (r) => String(r.woNo),
  });
  return (
    <DataTable
      table={table}
      rowProps={(job) => starredRowProps(starred(starRow(job)))}
      onRowClick={(row) =>
        navigate({ to: "/production/$woNo", params: { woNo: String(row.original.woNo) } })
      }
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
