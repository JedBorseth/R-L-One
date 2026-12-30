import type {
  PurchaseOrderBookLine,
  PurchaseOrderCategory,
  PurchaseOrderSendState,
  PurchaseOrderSummary,
  PurchaseOrderType,
} from "@rl-one/domain";
import { Code } from "@/components/app/page";
import { DataTableColumnHeader } from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { Checkbox } from "@/components/ui/checkbox";
import { formatDate, formatInteger, todayIso } from "@/lib/format";
import { FollowUpFlag } from "./follow-ups";
import {
  DueDate,
  displayStatus,
  factsByPo,
  formatAmount,
  type PoDisplayStatus,
  PoStatusBadge,
  poCategoryLabels,
  poSendStateLabels,
  poSendStateOptions,
  poStatusOptions,
  poTypeLabels,
  poTypeOptions,
} from "./po-meta";

/** One row of a purchase order list: the header plus facts from its open lines. */
export interface PoRow {
  readonly poNo: number;
  readonly supplierCode: string;
  readonly supplierName: string;
  readonly type: PurchaseOrderType;
  readonly category: PurchaseOrderCategory;
  readonly orderDate: string;
  readonly nextDue: string | null;
  readonly overdueLines: number;
  readonly status: PoDisplayStatus;
  readonly lineCount: number;
  readonly openLines: number;
  /** Values are `null` when the user can't see costs. */
  readonly totalValue: number | null;
  readonly outstandingValue: number | null;
  readonly currencyCode: string;
  /** Supplier follow-ups not yet cleared. */
  readonly openFollowUps: number;
  /** `null`: brought over from the old system, which kept no record of sending it. */
  readonly sendState: PurchaseOrderSendState | null;
  readonly lastSentAt: Date | null;
  readonly printedAt: Date | null;
}

export const buildPoRows = (
  orders: ReadonlyArray<PurchaseOrderSummary>,
  lines: ReadonlyArray<PurchaseOrderBookLine>,
  today = todayIso(),
): ReadonlyArray<PoRow> => {
  const facts = factsByPo(lines, today);
  return orders.map((po) => {
    const f = facts.get(po.poNo);
    const openLines = f?.outstandingLines ?? 0;
    return {
      poNo: po.poNo,
      supplierCode: po.supplierCode,
      supplierName: po.supplierName,
      type: po.type,
      category: po.category,
      orderDate: po.orderDate,
      nextDue: po.status === "open" ? (f?.nextDue ?? null) : null,
      overdueLines: f?.overdueLines ?? 0,
      status: displayStatus(
        po.status,
        (f?.anyReceived ?? false) || (po.outstanding && openLines < po.lineCount),
      ),
      lineCount: po.lineCount,
      openLines,
      totalValue: po.totalValue,
      outstandingValue: f?.outstandingValue ?? 0,
      currencyCode: po.currencyCode,
      openFollowUps: po.openFollowUps,
      sendState: po.sendState,
      lastSentAt: po.lastSentAt,
      printedAt: po.printedAt,
    };
  });
};

/** The category each type gets unless the order says otherwise. */
const defaultCategory: Record<PurchaseOrderType, PurchaseOrderCategory> = {
  board: "raw_material",
  sundry: "sundries",
  stocked_product: "bought_in",
  back_to_back: "bought_in",
  tooling: "sundries",
};

const columnHelper = createDataTableColumns<PoRow>();

const baseColumns = columnHelper.columns([
  columnHelper.accessor((r) => String(r.poNo), {
    id: "poNo",
    header: ({ column }) => <DataTableColumnHeader column={column} title="PO" />,
    cell: (info) => <Code>{info.getValue()}</Code>,
    sortFn: "alphanumeric",
    meta: { label: "PO", cellClassName: "w-24" },
  }),
  columnHelper.accessor("supplierName", {
    id: "supplier",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Supplier" />,
    cell: (info) => (
      <span
        data-whole=""
        className="block max-w-64 truncate font-medium"
        title={`${info.getValue()} (${info.row.original.supplierCode})`}
      >
        {info.getValue()}
      </span>
    ),
    filterFn: "oneOf",
    meta: { label: "Supplier", facet: {} },
  }),
  // Hidden by default; keeps account codes searchable.
  columnHelper.accessor("supplierCode", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Account" />,
    cell: (info) => <Code className="text-muted-foreground">{info.getValue()}</Code>,
    meta: { priority: 2, label: "Account" },
  }),
  columnHelper.accessor("type", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Type" />,
    cell: (info) => {
      const { category } = info.row.original;
      return (
        <span>
          {poTypeLabels[info.getValue()]}
          {category !== defaultCategory[info.getValue()] && (
            <span className="text-muted-foreground"> · {poCategoryLabels[category]}</span>
          )}
        </span>
      );
    },
    filterFn: "oneOf",
    meta: { label: "Type", facet: { options: poTypeOptions } },
  }),
  columnHelper.accessor("orderDate", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Ordered" />,
    cell: (info) => (
      <span className="text-muted-foreground tabular">{formatDate(info.getValue())}</span>
    ),
    meta: { label: "Ordered" },
  }),
  columnHelper.accessor((r) => r.nextDue ?? "", {
    id: "due",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Due" />,
    cell: (info) => <DueDate dueOn={info.row.original.nextDue} />,
    meta: { label: "Due" },
  }),
  columnHelper.accessor("status", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => (
      <span className="flex items-center gap-1.5">
        <PoStatusBadge status={info.getValue()} />
        <FollowUpFlag count={info.row.original.openFollowUps} />
      </span>
    ),
    filterFn: "oneOf",
    meta: { label: "Status", facet: { options: poStatusOptions } },
  }),
  columnHelper.accessor((r) => r.sendState ?? "", {
    id: "sent",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Sent" />,
    cell: (info) => <SentCell row={info.row.original} />,
    filterFn: "oneOf",
    meta: { priority: 2, label: "Sent", facet: { options: poSendStateOptions } },
  }),
  columnHelper.accessor("lineCount", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Lines" />,
    cell: (info) => {
      const { openLines, lineCount } = info.row.original;
      return openLines > 0 && openLines < lineCount ? (
        <span title={`${openLines} of ${lineCount} lines still to come`}>
          <span className="text-muted-foreground">{formatInteger(openLines)}/</span>
          {formatInteger(lineCount)}
        </span>
      ) : (
        formatInteger(lineCount)
      );
    },
    meta: { priority: 3, label: "Lines", align: "right" },
  }),
  columnHelper.accessor((r) => r.totalValue ?? 0, {
    id: "totalValue",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Value" />,
    cell: (info) => (
      <span className="font-medium">
        {formatAmount(info.row.original.totalValue, info.row.original.currencyCode)}
      </span>
    ),
    meta: { label: "Value", align: "right" },
  }),
]);

/** Purchase order list columns; the value column only for staff who can see costs. */
export const poColumns = (showCosts: boolean) =>
  showCosts ? baseColumns : baseColumns.filter((c) => c.id !== "totalValue");

/** The ticks of a PO list whose orders are emailed together; a cancelled one can't be. */
export const pickColumn = (
  picked: ReadonlySet<number>,
  pick: (poNos: ReadonlyArray<number>, on: boolean) => void,
) =>
  columnHelper.display({
    id: "select",
    header: ({ table }) => {
      const rows = table.getRowModel().rows.map((r) => r.original);
      const nos = rows.filter(canPick).map((r) => r.poNo);
      const on = nos.filter((no) => picked.has(no)).length;
      return (
        <Checkbox
          aria-label="Select all purchase orders listed"
          disabled={nos.length === 0}
          checked={on > 0 && on === nos.length ? true : on > 0 ? "indeterminate" : false}
          onCheckedChange={(value) => pick(nos, value === true)}
          className="translate-y-0.5"
        />
      );
    },
    cell: ({ row: { original } }) => (
      // The cell swallows clicks so ticking a box never opens the PO.
      // biome-ignore lint/a11y/noStaticElementInteractions: wrapper only stops propagation.
      // biome-ignore lint/a11y/useKeyWithClickEvents: the checkbox inside handles the keyboard.
      <span onClick={(e) => e.stopPropagation()} className="inline-flex">
        <Checkbox
          aria-label={`Select PO ${original.poNo}`}
          disabled={!canPick(original)}
          checked={picked.has(original.poNo)}
          onCheckedChange={(value) => pick([original.poNo], value === true)}
          className="translate-y-0.5"
        />
      </span>
    ),
    enableSorting: false,
    enableHiding: false,
    meta: { cellClassName: "w-10 pr-0" },
  });
const canPick = (row: PoRow) => row.status !== "cancelled";

/** Sent and when, printed and when, or not sent (amber while the PO is still open). */
function SentCell({ row }: { readonly row: PoRow }) {
  if (row.sendState === null) return <span className="text-muted-foreground">—</span>;
  if (row.sendState === "not_sent") {
    return (
      <span className={row.status === "cancelled" ? "text-muted-foreground" : "text-warning-ink"}>
        {poSendStateLabels.not_sent}
      </span>
    );
  }
  const at = row.sendState === "sent" ? row.lastSentAt : row.printedAt;
  return (
    <span className="text-muted-foreground tabular">
      {poSendStateLabels[row.sendState]}
      {at && ` ${formatDate(at)}`}
    </span>
  );
}
