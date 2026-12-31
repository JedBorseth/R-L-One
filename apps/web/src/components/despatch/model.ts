import type {
  DespatchableLine,
  DespatchStatus,
  DespatchSummary,
  DraftDespatchStatus,
  InvoiceStatus,
  PriceCurrency,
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

/** Whether the customer of `line` is on stop with no credit override: shipping is refused. */
export const isStopped = (line: Pick<DespatchableLine, "creditStatus" | "stopOverriddenBy">) =>
  line.creditStatus === "on_stop" && line.stopOverriddenBy == null;

/** The currency of a despatch's invoice, at its rate. */
export const invoiceIn = (
  d: Pick<DespatchSummary, "invoiceCurrencyCode" | "invoiceExchangeRate">,
): PriceCurrency => ({ currencyCode: d.invoiceCurrencyCode, exchangeRate: d.invoiceExchangeRate });

/** A line that can ship, with what can go now and what it is worth. */
export interface ReadyRow {
  readonly line: DespatchableLine;
  readonly id: string;
  readonly customerCode: string;
  readonly customerName: string;
  readonly orderRef: string;
  /**
   * "Call-off 2 · REL-1" for an instalment of a call-off schedule, "Not scheduled" for the
   * quantity no instalment calls off, else null.
   */
  readonly callOffLabel: string | null;
  readonly partNo: string;
  readonly description: string;
  readonly customerPo: string;
  /** Where the order delivers: the delivery address, or "Account address", with its city. */
  readonly deliverTo: string;
  readonly dueOn: string;
  readonly dueBucket: DueBucket;
  readonly outstanding: number;
  /** Stock on the line's job pallets plus free stock of the part. */
  readonly available: number;
  /**
   * What would ship now: the outstanding quantity, capped at the stock available, or all of it
   * when the supplier ships it direct.
   */
  readonly shipQty: number;
  /**
   * The supplier ships it straight to the customer on its back-to-back PO (no stock of ours):
   * the default for such a line with nothing in stock.
   */
  readonly dropShip: boolean;
  /**
   * Selling price per unit, from the order line; null when the line isn't loaded or the user
   * can't see prices.
   */
  readonly unitPrice: number | null;
  /** The order's currency: `unitPrice`, `lotValue` and `valueReady` are in it. */
  readonly currencyCode: string;
  /** The order's rate; null in Canadian dollars. */
  readonly exchangeRate: number | null;
  /**
   * What this despatch bills when the line has a lot price: the whole sum on the line's first
   * despatch, then nothing. Null for any other price.
   */
  readonly lotValue: number | null;
  readonly valueReady: number | null;
  /** `valueReady` in Canadian dollars at the order's rate, for figures that add orders up. */
  readonly valueReadyCad: number | null;
}

export function buildReadyRows(
  lines: ReadonlyArray<DespatchableLine>,
  orderLines: ReadonlyArray<SalesOrderLine> | undefined,
  today: string,
  /** Whether a price unit is a lot (`perValue` 0): one sum for the line. */
  isLot: (priceUnitCode: string) => boolean,
): ReadonlyArray<ReadyRow> {
  const prices = new Map(
    orderLines?.flatMap((l) =>
      l.lineValue === null
        ? []
        : [
            [
              l.id,
              {
                unit: l.quantity > 0 ? l.lineValue / l.quantity : 0,
                currencyCode: l.currencyCode,
                exchangeRate: l.exchangeRate,
                lot: isLot(l.priceUnitCode) ? (l.despatchedQty > 0 ? 0 : l.lineValue) : null,
              },
            ] as const,
          ],
    ) ?? [],
  );
  // A lot price counts once, on the line's first row, however many call-offs it has.
  const lotCounted = new Set<number>();
  return lines.map((line) => {
    const available = inStock(line);
    const dropShip = line.dropShipPoNo !== null && available <= 0;
    const shipQty = dropShip
      ? Math.max(0, line.outstanding)
      : Math.max(0, Math.min(line.outstanding, available));
    const priced = prices.get(line.salesOrderLineId);
    const unitPrice = priced?.unit ?? null;
    const lotValue = priced?.lot ?? null;
    const repeat = lotCounted.has(line.salesOrderLineId);
    if (lotValue !== null && shipQty > 0) lotCounted.add(line.salesOrderLineId);
    const valueReady =
      unitPrice === null
        ? null
        : lotValue === null
          ? unitPrice * shipQty
          : repeat || shipQty <= 0
            ? 0
            : lotValue;
    const days = daysBetween(today, line.dueOn);
    return {
      line,
      // A line with a call-off schedule has one row per instalment, and one for the rest.
      id:
        line.callOffId === null
          ? String(line.salesOrderLineId)
          : `${line.salesOrderLineId}-${line.callOffId}`,
      customerCode: line.customerCode,
      customerName: line.customerName,
      orderRef: `${line.orderNo}/${line.lineNo}`,
      callOffLabel:
        line.callOffSeq === null
          ? line.unscheduled
            ? "Not scheduled"
            : null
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
      dropShip,
      unitPrice,
      lotValue,
      currencyCode: priced?.currencyCode ?? "CAD",
      exchangeRate: priced?.exchangeRate ?? null,
      valueReady,
      valueReadyCad: valueReady === null ? null : valueReady * (priced?.exchangeRate ?? 1),
    };
  });
}

/**
 * What all of `rows` could ship together. Each row says what it could ship if it went first, so
 * two orders for one item both count its free stock (and two call-offs their job's): here every
 * pallet counts once, for the row due first.
 */
export const sharedStock = (
  rows: ReadonlyArray<ReadyRow>,
): { readonly quantity: number; readonly valueCad: number } => {
  const freeLeft = new Map<number, number>();
  const jobLeft = new Map<number, number>();
  let quantity = 0;
  let valueCad = 0;
  for (const r of [...rows].sort((a, b) => a.dueOn.localeCompare(b.dueOn))) {
    const { partId, salesOrderLineId, allocatedStock, freeStock } = r.line;
    let ships = r.shipQty;
    if (!r.dropShip) {
      const job = jobLeft.get(salesOrderLineId) ?? Math.max(0, allocatedStock);
      const free = freeLeft.get(partId) ?? Math.max(0, freeStock);
      const fromJob = Math.min(job, r.shipQty);
      const fromFree = Math.min(free, r.shipQty - fromJob);
      jobLeft.set(salesOrderLineId, job - fromJob);
      freeLeft.set(partId, free - fromFree);
      ships = fromJob + fromFree;
    }
    quantity += ships;
    // A lot price is one sum, whatever ships; any other goes by the piece.
    if (ships > 0)
      valueCad +=
        r.lotValue === null ? ((r.valueReadyCad ?? 0) * ships) / r.shipQty : (r.valueReadyCad ?? 0);
  }
  return { quantity, valueCad };
};

/**
 * Where a line's goods go as one short label: "ZZ Yard · Othertown", "Address 2", "Account
 * address · Testville".
 */
export const deliverToLabel = (line: DespatchableLine): string => {
  if (line.deliveryAddressId === null) {
    return ["Account address", line.city.trim()].filter(Boolean).join(" · ");
  }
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

/** What could ship against a line now: its job's pallets and the item's free ones. */
export const inStock = (line: Pick<DespatchableLine, "allocatedStock" | "freeStock">) =>
  Math.max(0, line.allocatedStock) + Math.max(0, line.freeStock);

/**
 * What each line of a balance list starts with: what it still owes, as far as the stock goes.
 * Lines of one item share its free stock and call-offs of one line its job's pallets too, and the
 * lines `picked` have first call on both. All of it for a line the supplier ships direct with
 * nothing in stock.
 */
export const balanceQuantities = (
  lines: ReadonlyArray<DespatchableLine>,
  picked: (line: DespatchableLine) => boolean,
): ReadonlyArray<number> => {
  const free = new Map(lines.map((l) => [l.partId, Math.max(0, l.freeStock)]));
  const own = new Map(lines.map((l) => [l.salesOrderLineId, Math.max(0, l.allocatedStock)]));
  const out = lines.map(() => 0);
  const serve = (which: boolean) => {
    for (const [i, l] of lines.entries()) {
      if (picked(l) !== which) continue;
      if (l.dropShipPoNo !== null && inStock(l) <= 0) {
        out[i] = Math.max(0, l.outstanding);
        continue;
      }
      const fromJob = Math.min(Math.max(0, l.outstanding), own.get(l.salesOrderLineId) ?? 0);
      const fromFree = Math.min(Math.max(0, l.outstanding) - fromJob, free.get(l.partId) ?? 0);
      own.set(l.salesOrderLineId, (own.get(l.salesOrderLineId) ?? 0) - fromJob);
      free.set(l.partId, (free.get(l.partId) ?? 0) - fromFree);
      out[i] = Math.round((fromJob + fromFree) * 100) / 100;
    }
  };
  serve(true);
  serve(false);
  return out;
};

/** Monday of the week `iso` falls in. */
export const startOfWeek = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - offset);
  return date.toISOString().slice(0, 10);
};

/** What to say of the invoice a new BOL raised: who issues it, or that the reader can. */
export const invoiceRaised = (invoiceNo: number, mayIssue: boolean) =>
  mayIssue
    ? `Invoice ${invoiceNo} is raised: issue it from the BOL or Invoices when it is right.`
    : `Invoice ${invoiceNo} is raised: the order desk or accounts issues it.`;

/** A draft despatch note's number as staff see it: "D12". */
export const draftLabel = (draftNo: number) => `D${draftNo}`;

export const draftStatusLabels: Record<DraftDespatchStatus, string> = {
  open: "To confirm",
  confirmed: "Confirmed",
  cancelled: "Cancelled",
};

export const draftStatusTones: Record<DraftDespatchStatus, Tone> = {
  open: "warning",
  confirmed: "success",
  cancelled: "neutral",
};
