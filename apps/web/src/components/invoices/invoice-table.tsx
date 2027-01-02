import type { InvoiceSummary } from "@rl-one/domain";
import {
  type ColumnDef,
  type ColumnMeta,
  createColumnHelper,
  type ReactTable,
  rowSelectionFeature,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { MailIcon } from "lucide-react";
import { useMemo } from "react";
import { Code, StatusBadge, type Tone } from "@/components/app/page";
import { besideStatus } from "@/components/data-table/condensed";
import {
  DataTableColumnHeader,
  type DataTableInstance,
  useRowsAtATime,
} from "@/components/data-table/data-table";
import { dataTableFeatures } from "@/components/data-table/features";
import { OneLine } from "@/components/one-line";
import { Checkbox } from "@/components/ui/checkbox";
import { formatDate, formatInteger, formatMoney, formatTotals } from "@/lib/format";
import { isEmailable } from "./email-invoice";
import {
  InvoiceStatusBadge,
  InvoiceTypeBadge,
  isHeld,
  SignedMoney,
  signedValue,
  statusOptions,
  typeOptions,
} from "./invoice-meta";
import { waitsForSignedBol } from "./invoice-notes";

/**
 * The invoice register's table: the shared list feature set plus row selection, so
 * accounting can issue or post a batch. Rendering reuses the shared
 * `DataTable`, toolbar and pagination.
 */
export const invoiceTableFeatures = tableFeatures({ ...dataTableFeatures, rowSelectionFeature });
type InvoiceFeatures = typeof invoiceTableFeatures;
export type InvoiceTable = ReactTable<InvoiceFeatures, InvoiceSummary>;

/**
 * Documents with a next step: issue, posting, or QuickBooks to correct. One already posted can
 * still be emailed or marked sent.
 */
export const isActionable = (invoice: InvoiceSummary) =>
  invoice.status === "pending" || invoice.status === "issued" || invoice.changedSinceExport;

const helper = createColumnHelper<InvoiceFeatures, InvoiceSummary>();

/** The shared sortable header, typed for this table's feature set. */
const header =
  (title: string) =>
  ({ column }: { column: unknown }) => (
    <DataTableColumnHeader column={column as never} title={title} />
  );

/** Not "emailed to": the envelope marks who wants them by email, not that one was sent. */
const wantsEmail = (row: InvoiceSummary) => `Wants invoices by email: ${row.customerEmail}`;

const dash = <span className="text-muted-foreground/60">—</span>;

/** Another record's number. Not a link: a click anywhere on the row opens the invoice. */
const RecordNo = ({ value }: { readonly value: number | null }) =>
  value === null ? dash : <Code className="text-muted-foreground">{value}</Code>;

const recordColumn = (id: "salesOrderNo" | "despatchNo", title: string) =>
  helper.accessor((row) => row[id] ?? -1, {
    id,
    header: header(title),
    cell: (info) => <RecordNo value={info.row.original[id]} />,
    meta: { priority: "phone", label: title },
  });

/** Sorts by the signed amount; null, an amount the user may not see, stays null. */
const moneyColumn = (
  id: string,
  title: string,
  amount: (row: InvoiceSummary) => number | null,
  meta: Pick<ColumnMeta<InvoiceFeatures, InvoiceSummary, number | null>, "label" | "priority">,
  className?: string,
) =>
  helper.accessor((row) => signedValue(row, amount(row)), {
    id,
    header: header(title),
    cell: ({ row: { original: row } }) => (
      <SignedMoney
        value={amount(row)}
        credit={row.type === "credit_note"}
        currency={row}
        className={className}
      />
    ),
    meta: {
      label: title,
      align: "right",
      ...(className === undefined ? { cellClassName: "text-muted-foreground" } : {}),
      ...meta,
    },
  });

/** What else a document's state says, beside its status. */
const statusMarks: ReadonlyArray<
  readonly [text: string, applies: (row: InvoiceSummary) => boolean, tone?: Tone]
> = [
  ["Price hold", isHeld],
  ["No PO", (row) => row.poMissing],
  ["Needs signed BOL", waitsForSignedBol],
  ["Corrected since export", (row) => row.changedSinceExport],
  ["Not sent", (row) => row.notSent, "neutral"],
];

const columns = helper.columns([
  helper.display({
    id: "select",
    header: ({ table }) => {
      // Every invoice that matches, not only the ones scrolled to: the batch bar counts them.
      // Posted ones only where nothing listed has a next step, or a year of them would come too.
      const all = table.getFilteredRowModel().rows.filter((r) => r.getCanSelect());
      // In Not sent every one of them is waiting for the same thing.
      const next = all.filter((r) => isActionable(r.original));
      const actionable = next.length > 0 && !all.every((r) => r.original.notSent) ? next : all;
      const selected = actionable.filter((r) => r.getIsSelected()).length;
      return (
        <Checkbox
          aria-label="Select all invoices listed"
          disabled={actionable.length === 0}
          checked={selected > 0 && (selected === actionable.length || "indeterminate")}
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
  helper.accessor("customerCode", {
    header: header("Code"),
    cell: (info) => <Code className="text-muted-foreground">{info.getValue()}</Code>,
    meta: { priority: 3, label: "Code" },
  }),
  helper.accessor("customerName", {
    id: "customer",
    header: header("Customer"),
    cell: (info) => (
      <span className="flex items-center gap-2">
        <OneLine fill className="min-w-32 flex-1 font-medium">
          {info.getValue()}
        </OneLine>
        {info.row.original.emailInvoices && info.row.original.customerEmail && (
          <span
            role="img"
            aria-label={wantsEmail(info.row.original)}
            title={wantsEmail(info.row.original)}
          >
            <MailIcon className="text-muted-foreground size-3 shrink-0" aria-hidden />
          </span>
        )}
      </span>
    ),
    filterFn: "oneOf",
    meta: { label: "Customer", facet: {}, cellClassName: "w-1/4" },
  }),
  helper.accessor("customerEmail", {
    header: header("Email"),
    cell: (info) =>
      info.getValue() ? (
        <OneLine fill className="text-muted-foreground">
          {info.getValue()}
        </OneLine>
      ) : (
        dash
      ),
    meta: { priority: 3, label: "Email" },
  }),
  helper.accessor("invoiceDate", {
    header: header("Date"),
    cell: (info) => <span className="tabular">{formatDate(info.getValue())}</span>,
    meta: { label: "Date" },
  }),
  helper.accessor("customerPo", {
    header: header("Customer PO"),
    cell: (info) =>
      info.getValue() ? (
        <span data-whole="" className="block max-w-28 truncate font-medium" title={info.getValue()}>
          {info.getValue()}
        </span>
      ) : (
        dash
      ),
    meta: { priority: "phone", label: "Customer PO" },
  }),
  recordColumn("salesOrderNo", "Order"),
  recordColumn("despatchNo", "BOL"),
  helper.accessor((row) => row.creditedInvoiceNo ?? -1, {
    id: "creditedInvoiceNo",
    header: header("Credits"),
    cell: ({ row: { original: row } }) =>
      row.onAccount ? (
        <span
          className="text-muted-foreground block max-w-28 truncate"
          title={`On account, not checked against an invoice${row.oldInvoiceNo ? `: old invoice ${row.oldInvoiceNo}` : ""}`}
        >
          {row.oldInvoiceNo ? `Old ${row.oldInvoiceNo}` : "On account"}
        </span>
      ) : (
        <RecordNo value={row.creditedInvoiceNo} />
      ),
    meta: { priority: "phone", label: "Credits invoice" },
  }),
  helper.accessor("itemCount", {
    header: header("Items"),
    cell: (info) => <span className="tabular">{formatInteger(info.getValue())}</span>,
    meta: { priority: 3, label: "Items", align: "right", cellClassName: "text-muted-foreground" },
  }),
  moneyColumn(
    "goodsOnly",
    "Goods excl. charges",
    (row) =>
      row.goodsTotal === null || row.chargesTotal === null
        ? null
        : row.goodsTotal - row.chargesTotal,
    { priority: 3, label: "Goods (no charges)" },
  ),
  moneyColumn("chargesTotal", "Charges", (row) => row.chargesTotal, { priority: 3 }),
  moneyColumn("goodsTotal", "Goods", (row) => row.goodsTotal, { priority: 2 }),
  moneyColumn("taxTotal", "Tax", (row) => row.taxTotal, { priority: 2 }, "text-muted-foreground"),
  moneyColumn("total", "Total", (row) => row.total, {}, "text-foreground font-medium"),
  helper.accessor("status", {
    header: header("Status"),
    cell: ({ row: { original: row } }) => (
      <span className="inline-flex flex-wrap items-center gap-1.5 compact:flex-nowrap">
        <InvoiceStatusBadge status={row.status} />
        {statusMarks.map(
          ([text, applies, tone = "warning"]) =>
            applies(row) && (
              <span key={text} className={besideStatus}>
                <StatusBadge tone={tone}>{text}</StatusBadge>
              </span>
            ),
        )}
      </span>
    ),
    filterFn: "oneOf",
    meta: { label: "Status", facet: { options: statusOptions } },
  }),
  // Hidden until ticked under View; its filter finds the invoices that print without terms.
  helper.accessor((row) => (row.termsMissing ? "none" : "set"), {
    id: "terms",
    header: header("Payment terms"),
    cell: (info) =>
      info.row.original.termsMissing ? <StatusBadge tone="warning">No terms</StatusBadge> : "",
    filterFn: "oneOf",
    meta: {
      priority: 3,
      label: "Terms",
      facet: { options: [{ value: "none", label: "No payment terms" }] },
    },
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
        row.oldInvoiceNo,
        row.onAccount ? "on account" : "",
        row.postingRef,
      ].join(" "),
    { id: "search", enableHiding: false, enableSorting: false },
  ),
]);

const emptyRows: Array<InvoiceSummary> = [];

export function useInvoiceTable(
  data: ReadonlyArray<InvoiceSummary> | undefined,
  {
    prices,
    selectable,
    sendable,
  }: {
    /** The user sees selling values; without, the total column is hidden. */
    readonly prices: boolean;
    /** The user can issue, post or email, so rows can be picked for a batch. */
    readonly selectable: boolean;
    /** The user can email invoices or mark them sent, so one already posted can be picked too. */
    readonly sendable: boolean;
  },
): InvoiceTable {
  const atATime = useRowsAtATime();
  const initialState = useMemo(
    () => ({
      pagination: { pageIndex: 0, pageSize: atATime },
      // Goods and tax stay one click away under View; the total is what accounting checks.
      columnVisibility: {
        search: false,
        goodsTotal: false,
        taxTotal: false,
        customerEmail: false,
        itemCount: false,
        goodsOnly: false,
        chargesTotal: false,
        terms: false,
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
    globalFilterFn: "searchText",
    getRowId: (row) => String(row.invoiceNo),
    enableRowSelection: (row) =>
      selectable && (isActionable(row.original) || (sendable && isEmailable(row.original))),
  });
}

/** The same table seen through the shared rendering pieces' type. */
export const asDataTable = (table: InvoiceTable) =>
  table as unknown as DataTableInstance<InvoiceSummary>;

/**
 * The signed total of a batch, one for each currency in it ("$500.00 + $200.00 USD ($276.00 CAD)"): dollars
 * of two currencies never add up. A dash when any total is hidden from the user.
 */
export const formatBatchValue = (
  rows: ReadonlyArray<Pick<InvoiceSummary, "type" | "total" | "currencyCode" | "exchangeRate">>,
) => {
  if (rows.some((r) => r.total === null)) return formatMoney(null);
  if (rows.length === 0) return formatMoney(0);
  return formatTotals(
    rows.map((r) => ({ ...r, value: (r.type === "credit_note" ? -1 : 1) * (r.total ?? 0) })),
  );
};
