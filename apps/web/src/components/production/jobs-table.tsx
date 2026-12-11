import type { WorksOrderSummary } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import { CheckIcon, FactoryIcon } from "lucide-react";
import { Code, EmptyMessage, Panel, StatusBadge } from "@/components/app/page";
import {
  DataTable,
  DataTableColumnHeader,
  DataTablePagination,
  DataTableToolbar,
  useDataTable,
} from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { formatDate, formatInteger } from "@/lib/format";
import {
  DueLabel,
  isOutstanding,
  Meter,
  WorksOrderStatusBadge,
  worksOrderStatusOptions,
} from "./status";

const columnHelper = createDataTableColumns<WorksOrderSummary>();

const columns = columnHelper.columns([
  columnHelper.accessor("woNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Job" />,
    cell: (info) => <Code>{info.getValue()}</Code>,
    meta: { label: "Job" },
  }),
  columnHelper.accessor((row) => row.customerName ?? "Stock job", {
    id: "customer",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer" />,
    cell: ({ row }) => (
      <div className="flex max-w-56 flex-col leading-tight">
        <span className="truncate font-medium">{row.original.customerName ?? "Stock job"}</span>
        {row.original.orderNo !== null ? (
          <span className="text-muted-foreground font-mono text-[11px]">
            {row.original.orderNo}/{row.original.lineNo}
          </span>
        ) : (
          <span className="text-muted-foreground text-[11px]">For stock</span>
        )}
      </div>
    ),
    filterFn: "oneOf",
    meta: { label: "Customer", facet: {} },
  }),
  columnHelper.accessor("partNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Part" />,
    cell: ({ row }) => (
      <div className="flex max-w-64 flex-col leading-tight">
        <Code>{row.original.partNo}</Code>
        <span className="text-muted-foreground truncate text-xs">
          {row.original.description || "—"}
        </span>
      </div>
    ),
    meta: { label: "Part" },
  }),
  columnHelper.accessor("quantity", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Qty" />,
    cell: (info) => formatInteger(info.getValue()),
    meta: { label: "Quantity", align: "right" },
  }),
  columnHelper.accessor("dueOn", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Due" />,
    cell: ({ row }) => (
      <div className="flex flex-col leading-tight">
        <span className="tabular">{formatDate(row.original.dueOn)}</span>
        <DueLabel dueOn={row.original.dueOn} status={row.original.status} />
      </div>
    ),
    meta: { label: "Due" },
  }),
  columnHelper.accessor("status", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => <WorksOrderStatusBadge status={info.getValue()} />,
    filterFn: "oneOf",
    meta: { label: "Status", facet: { options: worksOrderStatusOptions } },
  }),
  columnHelper.accessor((row) => row.nextMachineCode ?? "", {
    id: "machine",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Next machine" />,
    cell: (info) =>
      info.getValue() ? (
        <span className="bg-muted text-foreground inline-flex h-[22px] items-center rounded-md px-1.5 font-mono text-[11.5px] font-medium">
          {info.getValue()}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
    filterFn: "oneOf",
    meta: { label: "Machine", facet: {} },
  }),
  columnHelper.accessor((row) => (row.quantity > 0 ? row.bookedToStockQty / row.quantity : 0), {
    id: "progress",
    header: ({ column }) => <DataTableColumnHeader column={column} title="To stock" />,
    cell: ({ row, getValue }) => {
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
    meta: { label: "Booked to stock" },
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
      ) : isOutstanding(row.original.status) ? (
        <StatusBadge tone="warning">To print</StatusBadge>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
    meta: { label: "Job sheet" },
  }),
]);

export function JobsTable({ rows }: { readonly rows: ReadonlyArray<WorksOrderSummary> }) {
  const navigate = useNavigate();
  const table = useDataTable({
    data: rows,
    columns,
    getRowId: (r) => String(r.woNo),
    initialState: {
      columnFilters: [{ id: "status", value: ["open", "in_progress"] }],
      sorting: [{ id: "dueOn", desc: false }],
    },
  });
  return (
    <Panel contentClassName="space-y-4">
      <DataTableToolbar table={table} searchPlaceholder="Search jobs, customers, parts…" />
      <DataTable
        table={table}
        onRowClick={(row) =>
          navigate({ to: "/production/$woNo", params: { woNo: String(row.original.woNo) } })
        }
        emptyState={
          <EmptyMessage
            icon={FactoryIcon}
            title="No jobs match"
            description="Clear the filters to see every job, including completed ones."
          />
        }
      />
      <DataTablePagination table={table} />
    </Panel>
  );
}
