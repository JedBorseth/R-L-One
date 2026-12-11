import type {
  JobReceipt,
  MaterialIssue,
  ProductionBooking,
  WorksOrderPallet,
} from "@rl-one/domain";
import { CornerDownRightIcon } from "lucide-react";
import { Code } from "@/components/app/page";
import { DataTable, DataTableColumnHeader, useDataTable } from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { formatInteger, formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

const dateTime = new Intl.DateTimeFormat("en-CA", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
export const formatDateTime = (d: Date) => dateTime.format(d);

const hours = (v: number) => (v === 0 ? "—" : `${formatNumber(Math.round(v * 100) / 100)}h`);
const qty = (v: number) => (v === 0 ? "—" : formatInteger(v));

/* Bookings ----------------------------------------------------------------------------------- */

const bookingHelper = createDataTableColumns<ProductionBooking>();
const bookingColumns = bookingHelper.columns([
  bookingHelper.accessor((r) => r.bookedAt.getTime(), {
    id: "bookedAt",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Booked" />,
    cell: ({ row }) => (
      <span className="inline-flex items-center gap-1.5 tabular">
        {row.original.correctsId !== null && (
          <CornerDownRightIcon className="text-muted-foreground size-3.5" aria-label="Correction" />
        )}
        {formatDateTime(row.original.bookedAt)}
      </span>
    ),
    meta: { label: "Booked" },
  }),
  bookingHelper.accessor("machineCode", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Operation" />,
    cell: ({ row }) => (
      <span className="inline-flex items-center gap-2">
        <span className="text-muted-foreground w-5 text-right text-xs tabular">
          {row.original.seq}
        </span>
        <Code>{row.original.machineCode}</Code>
      </span>
    ),
    meta: { label: "Operation" },
  }),
  bookingHelper.accessor("goodQty", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Good" />,
    cell: (info) => (
      <span className={cn("font-medium", info.getValue() < 0 && "text-critical-ink")}>
        {qty(info.getValue())}
      </span>
    ),
    meta: { label: "Good", align: "right" },
  }),
  bookingHelper.accessor("scrapQty", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Scrap" />,
    cell: (info) => qty(info.getValue()),
    meta: { label: "Scrap", align: "right" },
  }),
  bookingHelper.accessor("setupHours", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Setup" />,
    cell: (info) => hours(info.getValue()),
    meta: { label: "Setup", align: "right" },
  }),
  bookingHelper.accessor("runHours", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Run" />,
    cell: (info) => hours(info.getValue()),
    meta: { label: "Run", align: "right" },
  }),
  bookingHelper.accessor("downHours", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Down" />,
    cell: (info) => hours(info.getValue()),
    meta: { label: "Down", align: "right" },
  }),
  bookingHelper.accessor((r) => r.operatorCode ?? "", {
    id: "operator",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Operator" />,
    cell: (info) => (info.getValue() ? <Code>{info.getValue()}</Code> : "—"),
    meta: { label: "Operator" },
  }),
  bookingHelper.accessor("notes", {
    header: "Notes",
    cell: (info) => (
      <span className="text-muted-foreground block max-w-64 truncate">
        {info.getValue() || "—"}
      </span>
    ),
    meta: { label: "Notes" },
  }),
]);

export function BookingsTable({ rows }: { readonly rows: ReadonlyArray<ProductionBooking> }) {
  const table = useDataTable({
    data: rows,
    columns: bookingColumns,
    pageSize: 100,
    getRowId: (r) => String(r.id),
    initialState: { sorting: [{ id: "bookedAt", desc: true }] },
  });
  return <DataTable table={table} dense />;
}

/* Material issues ---------------------------------------------------------------------------- */

const issueHelper = createDataTableColumns<MaterialIssue>();
const issueColumns = issueHelper.columns([
  issueHelper.accessor((r) => r.issuedAt.getTime(), {
    id: "issuedAt",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Issued" />,
    cell: ({ row }) => <span className="tabular">{formatDateTime(row.original.issuedAt)}</span>,
    meta: { label: "Issued" },
  }),
  issueHelper.accessor("partNo", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Material" />,
    cell: (info) => <Code>{info.getValue()}</Code>,
    meta: { label: "Material" },
  }),
  issueHelper.accessor("palletId", {
    header: "Pallet",
    cell: (info) => (
      <span className="text-muted-foreground font-mono text-xs">#{info.getValue()}</span>
    ),
    meta: { label: "Pallet" },
  }),
  issueHelper.accessor("quantity", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Qty" />,
    cell: (info) => (
      <span className={cn(info.getValue() < 0 && "text-muted-foreground")}>
        {info.getValue() < 0
          ? `${formatInteger(info.getValue())} returned`
          : formatInteger(info.getValue())}
      </span>
    ),
    meta: { label: "Quantity", align: "right" },
  }),
]);

export function MaterialIssuesTable({ rows }: { readonly rows: ReadonlyArray<MaterialIssue> }) {
  const table = useDataTable({
    data: rows,
    columns: issueColumns,
    pageSize: 100,
    getRowId: (r) => String(r.id),
    initialState: { sorting: [{ id: "issuedAt", desc: true }] },
  });
  return <DataTable table={table} dense />;
}

/* Pallets ------------------------------------------------------------------------------------ */

const palletHelper = createDataTableColumns<WorksOrderPallet>();
const palletColumns = palletHelper.columns([
  palletHelper.accessor("palletId", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Pallet" />,
    cell: (info) => <Code>#{info.getValue()}</Code>,
    meta: { label: "Pallet" },
  }),
  palletHelper.accessor("locationCode", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Location" />,
    cell: (info) => <Code>{info.getValue()}</Code>,
    meta: { label: "Location" },
  }),
  palletHelper.accessor("producedQty", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Produced" />,
    cell: (info) => formatInteger(info.getValue()),
    meta: { label: "Produced", align: "right" },
  }),
  palletHelper.accessor("quantity", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="On pallet" />,
    cell: ({ row }) => (
      <span className={cn(row.original.quantity === 0 && "text-muted-foreground")}>
        {row.original.quantity === 0 ? "Shipped" : formatInteger(row.original.quantity)}
      </span>
    ),
    meta: { label: "On pallet", align: "right" },
  }),
]);

export function PalletsTable({ rows }: { readonly rows: ReadonlyArray<WorksOrderPallet> }) {
  const table = useDataTable({
    data: rows,
    columns: palletColumns,
    pageSize: 100,
    getRowId: (r) => String(r.palletId),
  });
  return <DataTable table={table} dense />;
}

/* Stock received ----------------------------------------------------------------------------- */

const receiptHelper = createDataTableColumns<JobReceipt>();
const receiptColumns = receiptHelper.columns([
  receiptHelper.accessor((r) => r.receivedAt.getTime(), {
    id: "receivedAt",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Received" />,
    cell: ({ row }) => <span className="tabular">{formatDateTime(row.original.receivedAt)}</span>,
    meta: { label: "Received" },
  }),
  receiptHelper.accessor("quantity", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Quantity" />,
    cell: (info) => <span className="font-medium">{formatInteger(info.getValue())}</span>,
    meta: { label: "Quantity", align: "right" },
  }),
  receiptHelper.accessor("unitCost", {
    header: "Unit cost",
    cell: (info) => formatMoney(info.getValue()),
    meta: { label: "Unit cost", align: "right" },
  }),
  receiptHelper.accessor((r) => r.palletIds.length, {
    id: "pallets",
    header: "Pallets",
    cell: (info) => formatInteger(info.getValue()),
    meta: { label: "Pallets", align: "right" },
  }),
  receiptHelper.accessor("notes", {
    header: "Notes",
    cell: (info) => (
      <span className="text-muted-foreground block max-w-64 truncate">
        {info.getValue() || "—"}
      </span>
    ),
    meta: { label: "Notes" },
  }),
]);

export function ReceiptsTable({ rows }: { readonly rows: ReadonlyArray<JobReceipt> }) {
  const table = useDataTable({
    data: rows,
    columns: receiptColumns,
    pageSize: 100,
    getRowId: (r) => String(r.id),
    initialState: { sorting: [{ id: "receivedAt", desc: true }] },
  });
  return <DataTable table={table} dense />;
}
