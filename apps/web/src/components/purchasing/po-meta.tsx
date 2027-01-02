import {
  type GoodsReceiptSummary,
  HOME_CURRENCY,
  type PurchaseDeliverTo,
  type PurchaseOrder,
  type PurchaseOrderBookLine,
  type PurchaseOrderCategory,
  type PurchaseOrderLine,
  type PurchaseOrderLineStatus,
  type PurchaseOrderSendMethod,
  type PurchaseOrderSendState,
  type PurchaseOrderStatus,
  type PurchaseOrderType,
} from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { StatusBadge, type Tone } from "@/components/app/page";
import type { FacetOption } from "@/components/data-table/features";
import { useAccess } from "@/lib/access";
import { daysBetween, formatDate, formatDue, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Labels, tones and small pieces shared by the purchasing and supplier screens.
 */

export const poTypeLabels: Record<PurchaseOrderType, string> = {
  sundry: "Sundry",
  board: "Board",
  stocked_product: "Stocked product",
  back_to_back: "Back-to-back",
  tooling: "Tooling",
};

export const poCategoryLabels: Record<PurchaseOrderCategory, string> = {
  raw_material: "Raw material",
  out_work: "Outwork",
  bought_in: "Bought-in",
  sundries: "Sundries",
};

/** What a PO list shows as its state: `part_received` is an open PO with goods in. */
export type PoDisplayStatus = "open" | "part_received" | "complete" | "cancelled";

const poStatus: Record<PoDisplayStatus, { label: string; tone: Tone }> = {
  open: { label: "Open", tone: "info" },
  part_received: { label: "Part received", tone: "brand" },
  complete: { label: "Complete", tone: "success" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

export const poStatusOptions: ReadonlyArray<FacetOption> = (
  Object.keys(poStatus) as Array<PoDisplayStatus>
).map((value) => ({ value, label: poStatus[value].label }));

export const poTypeOptions: ReadonlyArray<FacetOption> = (
  Object.keys(poTypeLabels) as Array<PurchaseOrderType>
).map((value) => ({ value, label: poTypeLabels[value] }));

/** Whether a PO has gone to the supplier, as the list's **Sent** column and filter say it. */
export const poSendStateLabels: Record<PurchaseOrderSendState, string> = {
  not_sent: "Not sent",
  changed: "Changed since sent",
  printed: "Printed",
  sent: "Sent",
};

export const poSendStateOptions: ReadonlyArray<FacetOption> = (
  Object.keys(poSendStateLabels) as Array<PurchaseOrderSendState>
).map((value) => ({ value, label: poSendStateLabels[value] }));

export function PoStatusBadge({ status }: { readonly status: PoDisplayStatus }) {
  const s = poStatus[status];
  return <StatusBadge tone={s.tone}>{s.label}</StatusBadge>;
}

export const displayStatus = (
  status: PurchaseOrderStatus,
  anyReceived: boolean,
): PoDisplayStatus => (status === "open" && anyReceived ? "part_received" : status);

export const lineStatus: Record<PurchaseOrderLineStatus, { label: string; tone: Tone }> = {
  open: { label: "Open", tone: "info" },
  part_received: { label: "Part received", tone: "brand" },
  complete: { label: "Complete", tone: "success" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

export function PoLineStatusBadge({ status }: { readonly status: PurchaseOrderLineStatus }) {
  const s = lineStatus[status];
  return <StatusBadge tone={s.tone}>{s.label}</StatusBadge>;
}

/**
 * Money in the PO's currency; CAD shows as "$", others carry their code. `null` (a cost
 * the user can't see) shows as a dash.
 */
export { formatAmount } from "./po-wording";

/** Value of what is still to arrive on an open line; `null` when the user can't see costs. */
export const outstandingValue = (line: {
  readonly value: number | null;
  readonly quantity: number;
  readonly outstandingQty: number;
}): number | null =>
  line.value === null
    ? null
    : line.quantity > 0
      ? (line.value * line.outstandingQty) / line.quantity
      : 0;

/**
 * A line's value in Canadian dollars at its PO's rate, for figures that add POs up; `null` when
 * the PO has no rate to convert at, or when the user can't see costs.
 */
export const homeValue = (line: {
  readonly value: number | null;
  readonly localValue: number | null;
  readonly currencyCode: string;
}): number | null => (line.currencyCode === HOME_CURRENCY ? line.value : line.localValue);

/** What is still to arrive on these lines, in Canadian dollars; those with no rate are left out. */
export const homeOutstanding = (lines: ReadonlyArray<PurchaseOrderBookLine>): number =>
  lines.reduce((sum, l) => sum + (outstandingValue({ ...l, value: homeValue(l) }) ?? 0), 0);

/** A PO line nobody has put a price on yet: its value isn't known, and is no $0.00. */
export const hasNoPrice = (line: Pick<PurchaseOrderBookLine, "price">) => line.price === 0;

/** What every list and report says instead of the value of such a line. */
export const NO_PRICE = "No price";

/**
 * How much of a PO is in, 0 to 1: by what its lines are worth, each at most what was ordered. A
 * line with no price has no worth to go by, so with one on it every line counts alike, by its
 * quantity.
 */
export const receivedShare = (
  lines: ReadonlyArray<
    Pick<PurchaseOrderLine, "price" | "value" | "quantity" | "receivedQty" | "status">
  >,
): number => {
  const live = lines.filter((l) => l.status !== "cancelled" && l.quantity > 0);
  const byQuantity = live.some(hasNoPrice) || live.every((l) => !l.value);
  const weight = (l: (typeof live)[number]) => (byQuantity ? 1 : (l.value ?? 0));
  const all = live.reduce((sum, l) => sum + weight(l), 0);
  return all === 0
    ? 0
    : live.reduce((s, l) => s + weight(l) * Math.min(l.receivedQty / l.quantity, 1), 0) / all;
};

/** How many of these lines a total of them in C$ leaves out, for want of a price or a rate. */
export const leftOutOfTotal = (lines: ReadonlyArray<PurchaseOrderBookLine>) => ({
  noPriceLines: lines.filter(hasNoPrice).length,
  noRatePos: new Set(
    lines.filter((l) => l.value !== null && homeValue(l) === null).map((l) => l.poNo),
  ).size,
});

/** Said under a total of these lines on a tile: what is left out of it; "" when nothing. */
export const leftOutNote = (lines: ReadonlyArray<PurchaseOrderBookLine>): string => {
  const { noPriceLines, noRatePos } = leftOutOfTotal(lines);
  return [
    ...(noPriceLines > 0
      ? [` · ${noPriceLines} ${noPriceLines === 1 ? "line" : "lines"} with no price left out`]
      : []),
    ...(noRatePos > 0
      ? [` · ${noRatePos} ${noRatePos === 1 ? "PO" : "POs"} with no exchange rate left out`]
      : []),
  ].join("");
};

/** Sum of values that may be hidden: `null` if any is. */
export const sumValues = (values: Iterable<number | null>): number | null => {
  let total = 0;
  for (const v of values) {
    if (v === null) return null;
    total += v;
  }
  return total;
};

export type DueState = "late" | "soon" | "later" | "none";

export const dueState = (dueOn: string | null, today = todayIso()): DueState => {
  if (!dueOn) return "none";
  const diff = daysBetween(today, dueOn);
  if (diff < 0) return "late";
  if (diff <= 7) return "soon";
  return "later";
};

/** A due date with its relative phrasing, coloured when late or close. */
export function DueDate({
  dueOn,
  settled = false,
  className,
}: {
  readonly dueOn: string | null;
  /** Complete or cancelled: show the date without urgency. */
  readonly settled?: boolean;
  readonly className?: string;
}) {
  if (!dueOn) return <span className="text-muted-foreground">—</span>;
  const state = settled ? "later" : dueState(dueOn);
  return (
    <span className={cn("inline-flex items-baseline gap-2 tabular", className)}>
      <span data-whole="">{formatDate(dueOn)}</span>
      {!settled && (
        <span
          data-aside="note"
          className={cn(
            "text-xs",
            state === "late" && "text-critical-ink font-medium",
            state === "soon" && "text-warning-ink font-medium",
            state === "later" && "text-muted-foreground",
          )}
        >
          {formatDue(dueOn)}
        </span>
      )}
    </span>
  );
}

/** A thin received-vs-ordered bar. */
export function ReceiptBar({
  received,
  ordered,
  cancelled = false,
  className,
}: {
  readonly received: number;
  readonly ordered: number;
  readonly cancelled?: boolean;
  readonly className?: string;
}) {
  const pct = ordered > 0 ? Math.min(100, (received / ordered) * 100) : 0;
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      aria-label="Received"
      className={cn("bg-muted relative h-1.5 w-full overflow-hidden rounded-full", className)}
    >
      <div
        className={cn(
          "h-full rounded-full transition-[width] duration-500",
          cancelled ? "bg-muted-foreground/40" : pct >= 100 ? "bg-success" : "bg-info",
        )}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

/**
 * A line still to come whose day has passed: the supplier's last date, else its due date
 * (`etaOn`), as Chase suppliers and the dashboard's **PO lines overdue** count it.
 */
export const isOverdueLine = (line: Pick<PurchaseOrderBookLine, "etaOn">, today = todayIso()) =>
  line.etaOn !== null && line.etaOn < today;

/** Per-PO facts derived from its outstanding lines. */
export interface PoLineFacts {
  /** Earliest day a line still to come is expected: the supplier's last date, else its due date. */
  readonly nextDue: string | null;
  readonly overdueLines: number;
  readonly anyReceived: boolean;
  /** `null` when the user can't see costs. */
  readonly outstandingValue: number | null;
  /** Lines still open or part received. */
  readonly outstandingLines: number;
  /** Those of them with no price: `outstandingValue` is without them. */
  readonly outstandingNoPrice: number;
}

export const factsByPo = (lines: ReadonlyArray<PurchaseOrderBookLine>, today = todayIso()) => {
  const facts = new Map<number, PoLineFacts>();
  for (const line of lines) {
    const prev = facts.get(line.poNo) ?? {
      nextDue: null,
      overdueLines: 0,
      anyReceived: false,
      outstandingValue: 0,
      outstandingLines: 0,
      outstandingNoPrice: 0,
    };
    facts.set(line.poNo, {
      nextDue:
        line.etaOn && (!prev.nextDue || line.etaOn < prev.nextDue) ? line.etaOn : prev.nextDue,
      overdueLines: prev.overdueLines + (isOverdueLine(line, today) ? 1 : 0),
      anyReceived: prev.anyReceived || line.receivedQty > 0,
      outstandingValue: sumValues([prev.outstandingValue, outstandingValue(line)]),
      outstandingLines: prev.outstandingLines + 1,
      outstandingNoPrice: prev.outstandingNoPrice + (hasNoPrice(line) ? 1 : 0),
    });
  }
  return facts;
};

/** The `_tag` of a failed RPC's expected error, if it has one. */
export const errorTag = (cause: Cause.Cause<unknown>): string | undefined => {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause));
  return typeof error === "object" && error !== null && "_tag" in error
    ? String(error._tag)
    : undefined;
};

/**
 * The PO types lines are added to by hand here: sundries, stocked products, board (stock
 * sheets) and tooling (dies and plates). Job board comes from Board to order and back-to-back
 * lines from the sales order, but every line, of any PO, can be edited, completed or cancelled.
 */
export const entersLines = (order: PurchaseOrder) =>
  order.type === "sundry" ||
  order.type === "stocked_product" ||
  order.type === "board" ||
  order.type === "tooling";

/** Where the supplier delivers, as the PO page and the printed PO say it. */
export const deliverToLabel: Record<PurchaseDeliverTo, string> = {
  company: "Our works",
  customer: "Customer's delivery address",
  blank: "No address (arranged with the supplier)",
};

export const sendMethodLabels: Record<PurchaseOrderSendMethod, string> = {
  email: "Email",
  phone: "Phone",
  post: "Post",
  other: "Other",
};

/**
 * Whether the user may cancel a receipt: with `goods.receive` any, otherwise only one of goods the
 * supplier took straight to the customer.
 */
export function useCanCancelReceipt() {
  const { can, canCall } = useAccess();
  return (receipt: Pick<GoodsReceiptSummary, "cancelledAt" | "directToCustomer">) =>
    receipt.cancelledAt === null &&
    (can("goods.receive") || (receipt.directToCustomer && canCall("cancelGoodsReceipt")));
}
