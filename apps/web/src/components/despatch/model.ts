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
import { daysBetween, formatDate } from "@/lib/format";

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
   * What is ready of it: its stock once the deliveries due first have theirs, or all of it when the
   * supplier ships it direct. Rows add up: no pallet counts twice.
   */
  readonly readyQty: number;
  /**
   * The most that could ship now if it went before the others that want the same stock: more than
   * `readyQty` when some of it is promised to a delivery due first.
   */
  readonly shipQty: number;
  /**
   * The supplier ships it straight to the customer on its back-to-back PO, so it takes no stock
   * of ours, whatever we hold of the item.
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
  /** What `readyQty` is worth. */
  readonly valueReady: number | null;
  /** `valueReady` in Canadian dollars at the order's rate, for figures that add orders up. */
  readonly valueReadyCad: number | null;
}

/** A row of a list of lines: an order line, or one call-off instalment of it, or its rest. */
export const lineKey = (l: Pick<DespatchableLine, "callOffId" | "salesOrderLineId">) =>
  l.callOffId === null ? String(l.salesOrderLineId) : `${l.salesOrderLineId}-${l.callOffId}`;

/** "2 · REL-1" for a call-off instalment, "Not scheduled" for what is still to call off. */
export const callOffText = (
  l: Pick<DespatchableLine, "callOffSeq" | "callOffReference"> & { readonly unscheduled?: boolean },
) =>
  l.callOffSeq === null
    ? l.unscheduled
      ? "Not scheduled"
      : ""
    : `${l.callOffSeq}${l.callOffReference ? ` · ${l.callOffReference}` : ""}`;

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
    const dropShip = shipsDirect(line);
    const shipQty = dropShip
      ? directQuantity(line)
      : Math.max(0, Math.min(line.outstanding, available));
    const readyQty = dropShip ? shipQty : line.readyQty;
    const priced = prices.get(line.salesOrderLineId);
    const unitPrice = priced?.unit ?? null;
    const lotValue = priced?.lot ?? null;
    const repeat = lotCounted.has(line.salesOrderLineId);
    if (lotValue !== null && readyQty > 0) lotCounted.add(line.salesOrderLineId);
    const valueReady =
      unitPrice === null
        ? null
        : lotValue === null
          ? unitPrice * readyQty
          : repeat || readyQty <= 0
            ? 0
            : lotValue;
    const days = daysBetween(today, line.dueOn);
    return {
      line,
      id: lineKey(line),
      customerCode: line.customerCode,
      customerName: line.customerName,
      orderRef: `${line.orderNo}/${line.lineNo}`,
      callOffLabel:
        line.callOffSeq === null ? callOffText(line) || null : `Call-off ${callOffText(line)}`,
      partNo: line.partNo,
      description: line.description,
      customerPo: line.customerPo,
      deliverTo: deliverToLabel(line),
      dueOn: line.dueOn,
      dueBucket: days < 0 ? "late" : days <= 7 ? "week" : "later",
      outstanding: line.outstanding,
      available,
      readyQty,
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

/** What `rows` have ready between them. */
export const readyTotals = (
  rows: ReadonlyArray<ReadyRow>,
): { readonly quantity: number; readonly valueCad: number } => ({
  quantity: rows.reduce((sum, r) => sum + r.readyQty, 0),
  valueCad: rows.reduce((sum, r) => sum + (r.valueReadyCad ?? 0), 0),
});

/**
 * What each of `rows` ships when they go on one BOL in this order: lines of one item share its
 * stock, so each gets what the lines above it leave.
 */
export const shipTogether = (rows: ReadonlyArray<ReadyRow>): ReadonlyArray<number> =>
  balanceQuantities(
    rows.map((r) => r.line),
    () => true,
  );

/** What `rows` are worth on one BOL, in its currency (`shipTogether`). */
export const valueTogether = (rows: ReadonlyArray<ReadyRow>): number =>
  shipTogether(rows).reduce(
    (sum, quantity, i) =>
      sum + (quantity > 0 ? (rows[i]!.lotValue ?? (rows[i]!.unitPrice ?? 0) * quantity) : 0),
    0,
  );

/** Of `rows`, those with stock left once the ones before them have theirs. */
export const withStockLeft = (rows: ReadonlyArray<ReadyRow>): ReadonlyArray<ReadyRow> => {
  const ships = shipTogether(rows);
  return rows.filter((_, i) => ships[i]! > 0);
};

/** An item that lines of one BOL want more of between them than there is. */
export interface StockShort {
  readonly partNo: string;
  readonly orderRefs: ReadonlyArray<string>;
  readonly wanted: number;
  readonly inStock: number;
}

/**
 * The first item `rows`, shipping `quantities` from stock, want too much of between them; null
 * when there is enough. Each line has its own job's pallets, and they share the free ones.
 */
export const stockShort = (
  rows: ReadonlyArray<ReadyRow>,
  quantities: ReadonlyArray<number>,
): StockShort | null => {
  for (const partId of new Set(rows.map((r) => r.line.partId))) {
    const lines = rows.flatMap((row, i) =>
      row.line.partId === partId && quantities[i]! > 0 ? [{ row, quantity: quantities[i]! }] : [],
    );
    if (lines.length === 0) continue;
    const wanted = lines.reduce((sum, l) => sum + l.quantity, 0);
    const own = lines.reduce(
      (sum, l) => sum + Math.min(Math.max(0, l.row.line.allocatedStock), l.quantity),
      0,
    );
    const inStock = own + Math.max(0, lines[0]!.row.line.freeStock);
    if (wanted - inStock >= 0.005)
      return {
        partNo: lines[0]!.row.partNo,
        orderRefs: lines.map((l) => l.row.orderRef),
        wanted,
        inStock,
      };
  }
  return null;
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
 * Whether the supplier ships it straight to the customer. Once all it delivered has shipped and its
 * PO is closed, the rest comes from our stock.
 */
export const shipsDirect = (line: Pick<DespatchableLine, "dropShipPoNo" | "dropShipSupply">) =>
  line.dropShipPoNo !== null && line.dropShipSupply?.delivered !== 0;

/**
 * What of a line its supplier ships direct can go: all it owes, or no more than the supplier
 * delivered once its PO is closed.
 */
export const directQuantity = (line: Pick<DespatchableLine, "outstanding" | "dropShipSupply">) =>
  Math.max(0, Math.min(line.outstanding, line.dropShipSupply?.delivered ?? line.outstanding));

/**
 * What each line of a balance list starts with: what it still owes, as far as the stock goes.
 * Lines of one item share its free stock and call-offs of one line its job's pallets too, and the
 * lines `picked` have first call on both. A line the supplier ships direct takes none of it.
 */
export const balanceQuantities = (
  lines: ReadonlyArray<DespatchableLine>,
  picked: (line: DespatchableLine) => boolean,
): ReadonlyArray<number> => {
  const free = new Map(lines.map((l) => [l.partId, Math.max(0, l.freeStock)]));
  const own = new Map(lines.map((l) => [l.salesOrderLineId, Math.max(0, l.allocatedStock)]));
  /** What a supplier whose PO is closed delivered, shared by the call-offs of one line. */
  const direct = new Map(
    lines.flatMap((l) =>
      l.dropShipSupply?.delivered == null
        ? []
        : [[l.salesOrderLineId, l.dropShipSupply.delivered] as const],
    ),
  );
  const out = lines.map(() => 0);
  const serve = (which: boolean) => {
    for (const [i, l] of lines.entries()) {
      if (picked(l) !== which) continue;
      if (shipsDirect(l)) {
        const left = direct.get(l.salesOrderLineId);
        out[i] = Math.max(0, Math.min(l.outstanding, left ?? l.outstanding));
        if (left !== undefined) direct.set(l.salesOrderLineId, left - out[i]!);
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

/** A date picked in full. */
export const isDay = (text: string) => /^\d{4}-\d{2}-\d{2}$/.test(text);

/** The box that lets a BOL carry a ship date other than today, as it reads and as messages name it. */
export const shipDateTick = (shipDate: string) => `Use ${formatDate(shipDate)} anyway`;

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
