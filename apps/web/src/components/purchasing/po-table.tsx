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
import { PickAllBox, PickBox } from "@/components/email/picked";
import { moneyIn } from "@/components/money-in";
import { useCadRates } from "@/lib/cad-rates";
import { formatDate, formatInteger, todayIso } from "@/lib/format";
import { FollowUpFlag } from "./follow-ups";
import {
  DueDate,
  displayStatus,
  factsByPo,
  NO_PRICE,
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
  /** Lines with no price, which those values are without: of the order, and still to come. */
  readonly noPriceLines: number | null;
  readonly outstandingNoPrice: number;
  readonly currencyCode: string;
  readonly exchangeRate: number | null;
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
      noPriceLines: po.noPriceLines,
      outstandingNoPrice: f?.outstandingNoPrice ?? 0,
      currencyCode: po.currencyCode,
      exchangeRate: po.exchangeRate,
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

/** Nothing on the order has a price yet: its value is not known, and is no $0.00. */
export const nothingPriced = (po: Pick<PoRow, "totalValue" | "noPriceLines">) =>
  po.totalValue === 0 && (po.noPriceLines ?? 0) > 0;

/**
 * A PO's value; in Canadian dollars too, at its own rate or today's. Lines with no price are said
 * to be missing from it.
 */
function PoValue({ po }: { readonly po: PoRow }) {
  const { buying } = useCadRates();
  if (nothingPriced(po)) return <>{NO_PRICE}</>;
  const missing = po.noPriceLines ?? 0;
  return (
    <>
      {moneyIn(po.totalValue, buying(po))}
      {missing > 0 && (
        <span data-aside="note" className="text-muted-foreground text-xs font-normal">
          {" "}
          + {missing} with no price
        </span>
      )}
    </>
  );
}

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
          <span data-kept="">{poTypeLabels[info.getValue()]}</span>
          {category !== defaultCategory[info.getValue()] && (
            <span data-aside="note" className="text-muted-foreground">
              {" "}
              · {poCategoryLabels[category]}
            </span>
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
    header: ({ column }) => <DataTableColumnHeader column={column} title="Expected" />,
    cell: (info) => <DueDate dueOn={info.row.original.nextDue} />,
    meta: { label: "Expected" },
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
        <PoValue po={info.row.original} />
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
    header: ({ table }) => (
      <PickAllBox
        label="Select all purchase orders listed"
        nos={table
          .getRowModel()
          .rows.map((r) => r.original)
          .filter(canPick)
          .map((r) => r.poNo)}
        picked={picked}
        pick={pick}
      />
    ),
    cell: ({ row: { original } }) => (
      <PickBox
        label={`Select PO ${original.poNo}`}
        no={original.poNo}
        disabled={!canPick(original)}
        picked={picked}
        pick={pick}
      />
    ),
    enableSorting: false,
    enableHiding: false,
    meta: { cellClassName: "w-10 pr-0" },
  });
const canPick = (row: PoRow) => row.status !== "cancelled";

/** Sent and when, printed and when, or, in amber, changed since or not sent yet. */
function SentCell({ row }: { readonly row: PoRow }) {
  if (row.sendState === null) return <span className="text-muted-foreground">—</span>;
  if (row.sendState === "not_sent") {
    return (
      <span className={row.status === "cancelled" ? "text-muted-foreground" : "text-warning-ink"}>
        {poSendStateLabels.not_sent}
      </span>
    );
  }
  if (row.sendState === "changed") {
    return (
      <span
        className="text-warning-ink"
        title={row.lastSentAt ? `Last sent ${formatDate(row.lastSentAt)}` : undefined}
      >
        {poSendStateLabels.changed}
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
