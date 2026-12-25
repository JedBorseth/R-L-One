import type { InvoiceSummary } from "@rl-one/domain";
import {
  type ColumnDef,
  createColumnHelper,
  type ReactTable,
  rowSelectionFeature,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { CornerDownLeftIcon, MailIcon } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { Code } from "@/components/app/page";
import {
  DataTableColumnHeader,
  type DataTableInstance,
  useRowsAtATime,
} from "@/components/data-table/data-table";
import { dataTableFeatures } from "@/components/data-table/features";
import { Checkbox } from "@/components/ui/checkbox";
import { formatDate, formatInteger, formatMoney } from "@/lib/format";
import {
  InvoiceStatusBadge,
  InvoiceTypeBadge,
  SignedMoney,
  signOf,
  statusOptions,
  typeOptions,
} from "./invoice-meta";

/**
 * The invoice register's table: the shared list feature set plus row selection, so
 * accounting can issue or post a batch. Rendering reuses the shared
 * `DataTable`, toolbar and pagination.
 */
export const invoiceTableFeatures = tableFeatures({ ...dataTableFeatures, rowSelectionFeature });
type InvoiceFeatures = typeof invoiceTableFeatures;
export type InvoiceTable = ReactTable<InvoiceFeatures, InvoiceSummary>;

/** Only documents with a next step (issue or posting) can be picked for a batch. */
export const isActionable = (invoice: InvoiceSummary) =>
  invoice.status === "pending" || invoice.status === "issued";

const helper = createColumnHelper<InvoiceFeatures, InvoiceSummary>();

/** The shared sortable header, typed for this table's feature set. */
const header =
  (title: string) =>
  ({ column }: { column: unknown }) => (
    <DataTableColumnHeader column={column as never} title={title} />
  );

/** An amount as it counts, less than nothing on a credit note, so the columns sort by it. */
const signed = (row: InvoiceSummary, value: number | null) =>
  value === null ? null : signOf(row) * value;

/** A `signed` amount, drawn with its minus sign. */
const ColumnMoney = ({
  row,
  value,
  className,
}: {
  readonly row: InvoiceSummary;
  readonly value: number | null;
  readonly className?: string;
}) => (
  <SignedMoney
    value={signed(row, value)}
    credit={row.type === "credit_note"}
    {...(className === undefined ? {} : { className })}
  />
);

const columns = helper.columns([
  helper.display({
    id: "select",
    header: ({ table }) => {
      // Every invoice that matches, not only the ones scrolled to: the batch bar counts them.
      const actionable = table.getFilteredRowModel().rows.filter((r) => r.getCanSelect());
      const selected = actionable.filter((r) => r.getIsSelected()).length;
      return (
        <Checkbox
          aria-label="Select all invoices listed"
          disabled={actionable.length === 0}
          checked={
            selected > 0 && selected === actionable.length
              ? true
              : selected > 0
                ? "indeterminate"
                : false
          }
          onCheckedChange={(value) => {
            for (const row of actionable) row.toggleSelected(!!value);
          }}
          className="translate-y-0.5"
        />
      );
    },
    cell: ({ row }) => (
      // The cell swallows clicks so ticking a box never opens the invoice.
      // biome-ignore lint/a11y/noStaticElementInteractions: wrapper only stops propagation.
      // biome-ignore lint/a11y/useKeyWithClickEvents: the checkbox inside handles the keyboard.
      <span onClick={(e) => e.stopPropagation()} className="inline-flex">
        <Checkbox
          aria-label={`Select invoice ${row.original.invoiceNo}`}
          disabled={!row.getCanSelect()}
          checked={row.getIsSelected()}
          onCheckedChange={(value) => row.toggleSelected(!!value)}
          className="translate-y-0.5"
        />
      </span>
    ),
    enableSorting: false,
    enableHiding: false,
    meta: { cellClassName: "w-10 pr-0" },
  }),
  helper.accessor("invoiceNo", {
    header: header("Number"),
    cell: (info) => <Code>{info.getValue()}</Code>,
    meta: { label: "Number" },
  }),
  helper.accessor("type", {
    header: header("Type"),
    cell: (info) => <InvoiceTypeBadge type={info.getValue()} />,
    filterFn: "oneOf",
    meta: { priority: 3, label: "Type", facet: { options: typeOptions } },
  }),
  helper.accessor("customerName", {
    id: "customer",
    header: header("Customer"),
    cell: (info) => (
      <div className="flex max-w-64 items-baseline gap-2">
        <span className="truncate font-medium">{info.getValue()}</span>
        <span className="text-muted-foreground font-mono text-[11.5px]">
          {info.row.original.customerCode}
        </span>
        {info.row.original.emailInvoices && info.row.original.customerEmail && (
          <MailIcon
            className="text-muted-foreground size-3 shrink-0 self-center"
            aria-label={`Invoices emailed to ${info.row.original.customerEmail}`}
          />
        )}
      </div>
    ),
    filterFn: "oneOf",
    meta: { label: "Customer", facet: {} },
  }),
  helper.accessor((row) => row.despatchNo ?? -1, {
    id: "despatchNo",
    header: header("BOL"),
    cell: (info) =>
      info.row.original.despatchNo === null ? (
        <span className="text-muted-foreground/60">—</span>
      ) : (
        <Code className="text-muted-foreground">{info.row.original.despatchNo}</Code>
      ),
    meta: { priority: 2, label: "BOL" },
  }),
  helper.accessor("customerEmail", {
    header: header("Email"),
    cell: (info) =>
      info.getValue() ? (
        <span className="text-muted-foreground max-w-48 truncate text-xs">{info.getValue()}</span>
      ) : (
        <span className="text-muted-foreground/60">—</span>
      ),
    meta: { priority: 3, label: "Email" },
  }),
  helper.accessor("invoiceDate", {
    header: header("Date"),
    cell: (info) => <span className="tabular">{formatDate(info.getValue())}</span>,
    meta: { label: "Date" },
  }),
  helper.display({
    id: "refs",
    header: "References",
    cell: ({ row }) => <InvoiceRefs invoice={row.original} />,
    meta: { priority: 2, label: "References" },
  }),
  helper.accessor("itemCount", {
    header: header("Items"),
    cell: (info) => <span className="tabular">{formatInteger(info.getValue())}</span>,
    meta: { priority: 3, label: "Items", align: "right", cellClassName: "text-muted-foreground" },
  }),
  helper.accessor(
    (row) =>
      row.goodsTotal === null || row.chargesTotal === null
        ? null
        : signed(row, row.goodsTotal - row.chargesTotal),
    {
      id: "goodsOnly",
      header: header("Goods excl. charges"),
      cell: (info) => <ColumnMoney row={info.row.original} value={info.getValue()} />,
      meta: {
        priority: 3,
        label: "Goods (no charges)",
        align: "right",
        cellClassName: "text-muted-foreground",
      },
    },
  ),
  helper.accessor((row) => signed(row, row.chargesTotal), {
    id: "chargesTotal",
    header: header("Charges"),
    cell: (info) => <ColumnMoney row={info.row.original} value={info.getValue()} />,
    meta: { priority: 3, label: "Charges", align: "right", cellClassName: "text-muted-foreground" },
  }),
  helper.accessor((row) => signed(row, row.goodsTotal), {
    id: "goodsTotal",
    header: header("Goods"),
    cell: (info) => <ColumnMoney row={info.row.original} value={info.getValue()} />,
    meta: { priority: 2, label: "Goods", align: "right", cellClassName: "text-muted-foreground" },
  }),
  helper.accessor((row) => signed(row, row.taxTotal), {
    id: "taxTotal",
    header: header("Tax"),
    cell: (info) => (
      <ColumnMoney
        row={info.row.original}
        value={info.getValue()}
        className="text-muted-foreground"
      />
    ),
    meta: { priority: 2, label: "Tax", align: "right" },
  }),
  helper.accessor((row) => signed(row, row.total), {
    id: "total",
    header: header("Total"),
    cell: (info) => (
      <ColumnMoney
        row={info.row.original}
        value={info.getValue()}
        className="text-foreground font-medium"
      />
    ),
    meta: { label: "Total", align: "right" },
  }),
  helper.accessor("status", {
    header: header("Status"),
    cell: (info) => <InvoiceStatusBadge status={info.getValue()} />,
    filterFn: "oneOf",
    meta: { label: "Status", facet: { options: statusOptions } },
  }),
  // Hidden: one string per row, so the search box finds numbers, codes and PO references.
  helper.accessor(
    (row) =>
      [
        row.invoiceNo,
        row.customerCode,
        row.customerName,
        row.customerPo,
        row.salesOrderNo ?? "",
        row.despatchNo ?? "",
        row.creditedInvoiceNo ?? "",
        row.postingRef,
      ].join(" "),
    { id: "search", enableHiding: false, enableSorting: false },
  ),
]);

function InvoiceRefs({ invoice }: { readonly invoice: InvoiceSummary }) {
  const parts: Array<ReactNode> = [];
  if (invoice.creditedInvoiceNo !== null) {
    parts.push(
      <span key="credits" className="inline-flex items-center gap-1">
        <CornerDownLeftIcon className="size-3" aria-label="Credits" />
        <Code className="text-muted-foreground">{invoice.creditedInvoiceNo}</Code>
      </span>,
    );
  }
  if (invoice.customerPo) {
    parts.push(
      <span key="po" className="max-w-28 truncate text-xs font-medium">
        PO {invoice.customerPo}
      </span>,
    );
  }
  if (invoice.salesOrderNo !== null) {
    parts.push(
      <span key="order">
        <span className="text-muted-foreground/80 mr-1 text-[11px]">Order</span>
        <Code className="text-muted-foreground">{invoice.salesOrderNo}</Code>
      </span>,
    );
  }
  if (invoice.despatchNo !== null && invoice.despatchNo !== invoice.invoiceNo) {
    parts.push(
      <span key="despatch">
        <span className="text-muted-foreground/80 mr-1 text-[11px]">BOL</span>
        <Code className="text-muted-foreground">{invoice.despatchNo}</Code>
      </span>,
    );
  }
  if (parts.length === 0) return <span className="text-muted-foreground/60">—</span>;
  return <div className="flex items-center gap-3">{parts}</div>;
}

const emptyRows: Array<InvoiceSummary> = [];

export function useInvoiceTable(
  data: ReadonlyArray<InvoiceSummary> | undefined,
  options: {
    /** The user sees selling values; without, the total column is hidden. */
    readonly prices: boolean;
    /** The user can issue or post, so rows can be picked for a batch. */
    readonly selectable: boolean;
  },
): InvoiceTable {
  const { prices, selectable } = options;
  const atATime = useRowsAtATime();
  const initialState = useMemo(
    () => ({
      pagination: { pageIndex: 0, pageSize: atATime },
      // Goods and tax stay one click away under View; the total is what accounting checks.
      columnVisibility: {
        search: false,
        goodsTotal: false,
        taxTotal: false,
        despatchNo: false,
        customerEmail: false,
        itemCount: false,
        goodsOnly: false,
        chargesTotal: false,
        total: prices,
        select: selectable,
      },
    }),
    // Initial state is read once by the table.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  return useTable({
    features: invoiceTableFeatures,
    columns: columns as Array<ColumnDef<InvoiceFeatures, InvoiceSummary, unknown>>,
    data: (data as Array<InvoiceSummary> | undefined) ?? emptyRows,
    initialState,
    globalFilterFn: "includesString",
    getRowId: (row) => String(row.invoiceNo),
    enableRowSelection: (row) => selectable && isActionable(row.original),
  });
}

/** The same table seen through the shared rendering pieces' type. */
export const asDataTable = (table: InvoiceTable) =>
  table as unknown as DataTableInstance<InvoiceSummary>;

/** The signed total of a batch; a dash when any total is hidden from the user. */
export const formatBatchValue = (rows: ReadonlyArray<InvoiceSummary>) =>
  formatMoney(
    rows.some((r) => r.total === null)
      ? null
      : rows.reduce((sum, r) => sum + (r.type === "credit_note" ? -1 : 1) * (r.total ?? 0), 0),
  );
