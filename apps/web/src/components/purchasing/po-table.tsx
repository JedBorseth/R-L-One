import type {
  PurchaseOrderBookLine,
  PurchaseOrderCategory,
  PurchaseOrderLineStatus,
  PurchaseOrderSummary,
  PurchaseOrderType,
} from "@rl-one/domain";
import { Code } from "@/components/app/page";
import { createDataTableColumns } from "@/components/data-table/features";
import { titled } from "@/components/data-table/titled";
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
  PoLineStatusBadge,
  poCategoryLabels,
  poSendStateLabels,
  poSendStateOptions,
  poStatusOptions,
  poTypeLabels,
  poTypeOptions,
} from "./po-meta";

/** One row of a purchase order list: the header plus facts from its open lines. */
export interface PoRow extends Omit<PurchaseOrderSummary, "status" | "outstanding"> {
  readonly status: PurchaseOrderLineStatus;
  readonly nextDue: string | null;
  readonly overdueLines: number;
  readonly openLines: number;
  /** `null` when the user can't see costs. */
  readonly outstandingValue: number | null;
  /** Lines still to come with no price, which `outstandingValue` is without. */
  readonly outstandingNoPrice: number;
}

export const buildPoRows = (
  orders: ReadonlyArray<PurchaseOrderSummary>,
  lines: ReadonlyArray<PurchaseOrderBookLine>,
  today = todayIso(),
): ReadonlyArray<PoRow> => {
  const facts = factsByPo(lines, today);
  return orders.map(({ status, outstanding, ...po }) => {
    const f = facts.get(po.poNo);
    const openLines = f?.outstandingLines ?? 0;
    return {
      ...po,
      nextDue: status === "open" ? (f?.nextDue ?? null) : null,
      overdueLines: f?.overdueLines ?? 0,
      status: displayStatus(
        status,
        (f?.anyReceived ?? false) || (outstanding && openLines < po.lineCount),
      ),
      openLines,
      outstandingValue: f?.outstandingValue ?? 0,
      outstandingNoPrice: f?.outstandingNoPrice ?? 0,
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
        <span className="text-muted-foreground text-xs font-normal">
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
    ...titled("PO", { cellClassName: "w-24" }),
    cell: (info) => <Code>{info.getValue()}</Code>,
    sortFn: "alphanumeric",
  }),
  columnHelper.accessor("supplierName", {
    id: "supplier",
    ...titled("Supplier", { facet: {} }),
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
  }),
  // Hidden by default; keeps account codes searchable.
  columnHelper.accessor("supplierCode", {
    ...titled("Account", { priority: 2 }),
    cell: (info) => <Code className="text-muted-foreground">{info.getValue()}</Code>,
  }),
  columnHelper.accessor("type", {
    ...titled("Type", { facet: { options: poTypeOptions } }),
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
  }),
  columnHelper.accessor("orderDate", {
    ...titled("Ordered"),
    cell: (info) => (
      <span className="text-muted-foreground tabular">{formatDate(info.getValue())}</span>
    ),
  }),
  columnHelper.accessor((r) => r.nextDue ?? "", {
    id: "due",
    ...titled("Expected"),
    cell: (info) => <DueDate dueOn={info.row.original.nextDue} />,
  }),
  columnHelper.accessor("status", {
    ...titled("Status", { facet: { options: poStatusOptions } }),
    cell: (info) => (
      <span className="flex items-center gap-1.5">
        <PoLineStatusBadge status={info.getValue()} />
        <FollowUpFlag count={info.row.original.openFollowUps} />
      </span>
    ),
    filterFn: "oneOf",
  }),
  columnHelper.accessor((r) => r.sendState ?? "", {
    id: "sent",
    ...titled("Sent", { priority: 2, facet: { options: poSendStateOptions } }),
    cell: (info) => <SentCell row={info.row.original} />,
    filterFn: "oneOf",
  }),
  columnHelper.accessor("lineCount", {
    ...titled("Lines", { priority: 3, align: "right" }),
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
  }),
  columnHelper.accessor((r) => r.totalValue ?? 0, {
    id: "totalValue",
    ...titled("Value", { align: "right" }),
    cell: (info) => (
      <span className="font-medium">
        <PoValue po={info.row.original} />
      </span>
    ),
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
  const state = row.sendState;
  if (state === null) return <span className="text-muted-foreground">—</span>;
  const label = poSendStateLabels[state];
  if (state === "sent" || state === "printed") {
    const at = state === "sent" ? row.lastSentAt : row.printedAt;
    return (
      <span className="text-muted-foreground tabular">
        {label}
        {at && ` ${formatDate(at)}`}
      </span>
    );
  }
  const changed = state === "changed";
  return (
    <span
      className={
        !changed && row.status === "cancelled" ? "text-muted-foreground" : "text-warning-ink"
      }
      title={changed && row.lastSentAt ? `Last sent ${formatDate(row.lastSentAt)}` : undefined}
    >
      {label}
    </span>
  );
}
