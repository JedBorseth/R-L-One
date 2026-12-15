import type {
  DespatchableLine,
  DespatchStatus,
  InvoiceStatus,
  SalesOrderLine,
} from "@rl-one/domain";
import type { Tone } from "@/components/app/page";
import { daysBetween } from "@/lib/format";

/** When a ready line is due, for the faceted filter. */
export type DueBucket = "late" | "week" | "later";

export const dueBucketLabels: Record<DueBucket, string> = {
  late: "Late",
  week: "Due within 7 days",
  later: "Due later",
};

/** A line that can ship, with what can go now and what it is worth. */
export interface ReadyRow {
  readonly line: DespatchableLine;
  readonly id: string;
  readonly customerCode: string;
  readonly customerName: string;
  readonly orderRef: string;
  /** "Call-off 2 · REL-1" for an instalment of a call-off schedule, else null. */
  readonly callOffLabel: string | null;
  readonly partNo: string;
  readonly description: string;
  readonly customerPo: string;
  /** Where the order delivers: the delivery address, or "Account address". */
  readonly deliverTo: string;
  readonly dueOn: string;
  readonly dueBucket: DueBucket;
  readonly outstanding: number;
  /** Stock on the line's job pallets plus free stock of the part. */
  readonly available: number;
  /** What would ship now: the outstanding quantity, capped at the stock available. */
  readonly shipQty: number;
  /**
   * Selling price per unit, from the order line; null when the line isn't loaded or the user
   * can't see prices.
   */
  readonly unitPrice: number | null;
  readonly valueReady: number | null;
}

export function buildReadyRows(
  lines: ReadonlyArray<DespatchableLine>,
  orderLines: ReadonlyArray<SalesOrderLine> | undefined,
  today: string,
): ReadonlyArray<ReadyRow> {
  const prices = new Map(
    orderLines?.flatMap((l) =>
      l.lineValue === null ? [] : [[l.id, l.quantity > 0 ? l.lineValue / l.quantity : 0] as const],
    ) ?? [],
  );
  return lines.map((line) => {
    const available = Math.max(0, line.allocatedStock) + Math.max(0, line.freeStock);
    const shipQty = Math.max(0, Math.min(line.outstanding, available));
    const unitPrice = prices.get(line.salesOrderLineId) ?? null;
    const days = daysBetween(today, line.dueOn);
    return {
      line,
      // A line with a call-off schedule has one row per instalment.
      id:
        line.callOffId === null
          ? String(line.salesOrderLineId)
          : `${line.salesOrderLineId}-${line.callOffId}`,
      customerCode: line.customerCode,
      customerName: line.customerName,
      orderRef: `${line.orderNo}/${line.lineNo}`,
      callOffLabel:
        line.callOffSeq === null
          ? null
          : `Call-off ${line.callOffSeq}${line.callOffReference ? ` · ${line.callOffReference}` : ""}`,
      partNo: line.partNo,
      description: line.description,
      customerPo: line.customerPo,
      deliverTo: deliverToLabel(line),
      dueOn: line.dueOn,
      dueBucket: days < 0 ? "late" : days <= 7 ? "week" : "later",
      outstanding: line.outstanding,
      available,
      shipQty,
      unitPrice,
      valueReady: unitPrice === null ? null : unitPrice * shipQty,
    };
  });
}

/** A line's delivery address as one short label: "ZZ Yard · Othertown", "Address 2". */
export const deliverToLabel = (line: DespatchableLine): string => {
  if (line.deliveryAddressId === null) return "Account address";
  const name = line.deliveryAddressName?.trim() || `Address ${line.deliveryAddressNumber ?? ""}`;
  return [name.trim(), line.deliveryAddressCity?.trim()].filter(Boolean).join(" · ");
};

/** Whether lines going to this line's address can be despatched blind: a named delivery address. */
export const canShipBlind = (line: DespatchableLine): boolean =>
  line.deliveryAddressId !== null && (line.deliveryAddressName?.trim() ?? "") !== "";

export const despatchStatusTones: Record<DespatchStatus, Tone> = {
  confirmed: "success",
  cancelled: "critical",
};

export const despatchStatusLabels: Record<DespatchStatus, string> = {
  confirmed: "Confirmed",
  cancelled: "Cancelled",
};

export const invoiceStatusTones: Record<InvoiceStatus, Tone> = {
  pending: "warning",
  issued: "info",
  posted: "success",
  void: "neutral",
};

export const invoiceStatusLabels: Record<InvoiceStatus, string> = {
  pending: "To issue",
  issued: "Issued",
  posted: "Posted",
  void: "Void",
};

/** Monday of the week `iso` falls in. */
export const startOfWeek = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - offset);
  return date.toISOString().slice(0, 10);
};
