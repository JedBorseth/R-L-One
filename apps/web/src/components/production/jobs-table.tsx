import type { WorksOrderSummary } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import { CheckIcon, FactoryIcon } from "lucide-react";
import { Code, EmptyMessage, StatusBadge } from "@/components/app/page";
import { DataTable, useDataTable } from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { OrderRef } from "@/components/links";
import { formatDate, formatInteger } from "@/lib/format";
import { DueLabel, isOutstanding, Meter, WorksOrderStatusBadge } from "./status";

const columnHelper = createDataTableColumns<WorksOrderSummary>();

const columns = columnHelper.columns([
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
        <Code>{row.original.partNo}</Code>
        <span className="text-muted-foreground truncate text-xs">
          {row.original.description || "—"}
        </span>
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
    cell: (info) => <WorksOrderStatusBadge status={info.getValue()} />,
    meta: { label: "Status" },
  }),
  columnHelper.accessor((row) => row.nextMachineCode ?? "", {
    id: "machine",
    header: "Next machine",
    cell: (info) =>
      info.getValue() ? (
        <span className="bg-muted text-foreground inline-flex h-[22px] items-center rounded-md px-1.5 font-mono text-[11.5px] font-medium">
          {info.getValue()}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
    meta: { label: "Machine" },
  }),
  columnHelper.accessor((row) => (row.quantity > 0 ? row.bookedToStockQty / row.quantity : 0), {
    id: "progress",
    header: "To stock",
    cell: ({ row, getValue }) => {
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
    meta: { label: "Booked to stock" },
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
    meta: { label: "Job sheet" },
  }),
]);

/** One page of jobs as the server sent it (it searches, filters, sorts and pages). */
export function JobsTable({
  rows,
  emptyTitle = "No jobs match",
}: {
  readonly rows: ReadonlyArray<WorksOrderSummary>;
  readonly emptyTitle?: string;
}) {
  const navigate = useNavigate();
  const table = useDataTable({
    data: rows,
    columns,
    pageSize: rows.length || 1,
    getRowId: (r) => String(r.woNo),
  });
  return (
    <DataTable
      table={table}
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
