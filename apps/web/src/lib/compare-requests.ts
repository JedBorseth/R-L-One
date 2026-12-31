import {
  boardPerMsf,
  type PriceCurrency,
  type SupplierRequest,
  type SupplierRequestBreak,
  type SupplierRequestItem,
} from "@rl-one/domain";

/**
 * Several suppliers' answers to the same request, side by side: a row for each item at each
 * quantity, a price for each supplier, and the cheapest one.
 */

/** One supplier's price for a row. */
export interface ComparedPrice {
  readonly seq: number;
  readonly price: number;
  readonly priceUnitCode: string;
  /** In Canadian dollars, per `priceUnitCode`; null with no exchange rate to turn it at. */
  readonly cad: number | null;
}

export interface ComparedRow {
  readonly key: string;
  readonly item: SupplierRequestItem;
  readonly quantity: number;
  readonly unitCode: string;
  /** By request number; missing where the supplier wasn't asked or gave no price. */
  readonly prices: ReadonlyMap<number, ComparedPrice>;
  /** The requests with the lowest price; empty until two can be told apart. */
  readonly cheapest: ReadonlyArray<number>;
}

/** Requests are changed one by one, so rows are matched by what is asked, not by their place. */
const rowKey = (item: SupplierRequestItem, b: SupplierRequestBreak) =>
  JSON.stringify([
    item.specNo ?? "",
    item.description.trim().toLowerCase(),
    item.board && [item.board.materialId, item.board.width16ths, item.board.length16ths],
    b.quantity,
    b.unitCode,
  ]);

const PIECES: Readonly<Record<string, number>> = { EAC: 1, HUN: 100, THO: 1000 };

/**
 * A price in Canadian dollars on one footing for the row, so "per 1,000" and "for the lot" can be
 * told apart from "each": board per MSF, pieces each. Null when units can't be compared.
 */
const footing = (item: SupplierRequestItem, b: SupplierRequestBreak, cad: number) => {
  if (item.board !== null) {
    const perMsf = boardPerMsf({ ...b, price: cad }, item.board);
    return perMsf === null ? null : { basis: "MSF", amount: perMsf };
  }
  const counted = PIECES[b.unitCode];
  if (counted !== undefined) {
    const pieces = b.priceUnitCode === "LOT" ? b.quantity * counted : PIECES[b.priceUnitCode];
    if (pieces !== undefined) return { basis: "EAC", amount: cad / pieces };
  }
  return { basis: b.priceUnitCode, amount: cad };
};

interface Building {
  readonly row: Omit<ComparedRow, "prices" | "cheapest">;
  readonly prices: Map<number, ComparedPrice>;
  readonly footings: Array<{
    readonly requestNo: number;
    readonly basis: string;
    readonly amount: number;
  }>;
  /** False once a price can't be put beside the others. */
  comparable: boolean;
}

export const compareRequests = (
  requests: ReadonlyArray<SupplierRequest>,
  buying: (request: SupplierRequest) => PriceCurrency,
): ReadonlyArray<ComparedRow> => {
  const rows = new Map<string, Building>();
  for (const request of requests) {
    const { currencyCode, exchangeRate } = buying(request);
    const cadPer = currencyCode === "CAD" ? 1 : exchangeRate;
    for (const b of request.breaks) {
      const item = request.items.find((i) => i.seq === b.itemSeq);
      if (!item) continue;
      const key = rowKey(item, b);
      const row: Building = rows.get(key) ?? {
        row: { key, item, quantity: b.quantity, unitCode: b.unitCode },
        prices: new Map(),
        footings: [],
        comparable: true,
      };
      rows.set(key, row);
      if (b.price === null) continue;
      const cad = cadPer === null ? null : b.price * cadPer;
      row.prices.set(request.requestNo, {
        seq: b.seq,
        price: b.price,
        priceUnitCode: b.priceUnitCode,
        cad,
      });
      const at = cad === null ? null : footing(item, b, cad);
      if (at === null) row.comparable = false;
      else row.footings.push({ requestNo: request.requestNo, ...at });
    }
  }
  return [...rows.values()].map(({ row, prices, footings, comparable }) => {
    const same = footings.every((f) => f.basis === footings[0]?.basis);
    const lowest = Math.min(...footings.map((f) => f.amount));
    return {
      ...row,
      prices,
      cheapest:
        comparable && same && footings.length > 1
          ? footings.filter((f) => f.amount <= lowest + 1e-6).map((f) => f.requestNo)
          : [],
    };
  });
};
