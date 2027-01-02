import type { JobSheet } from "@rl-one/domain";

/** The address a label prints, besides the logo: RL Packaging's or the customer's. */
export type LabelAddress = "company" | "customer";

/** What a label says besides its pallet: a job's whole sheet, or what is known of other goods. */
export interface LabelSheet
  extends Pick<
    JobSheet,
    | "customerName"
    | "customerPo"
    | "customerRef"
    | "partNo"
    | "description"
    | "length16ths"
    | "width16ths"
    | "depth16ths"
    | "bundled"
    | "bundleQty"
    | "orderNo"
    | "lineNo"
    | "sample"
    | "deliveryAddress"
    | "invoiceAddress"
  > {
  /** Null for goods no job made: the label names its pallet instead. */
  readonly woNo: number | null;
  /** The goods were bought: the date on the label is the day they came in, not were made. */
  readonly received?: boolean;
  /** The pallet is a stack of board: its quantity is in sheets. */
  readonly sheets?: boolean;
}

export interface LabelPallet {
  /** The booked pallet; null on a label printed ahead of production. */
  readonly palletId: number | null;
  readonly partNo: string;
  readonly quantity: number;
  /** When the pallet was made, or came in; null ahead of production (the floor writes it in). */
  readonly createdAt: Date | null;
  /** Printed as a barcode over the box, for a customer or a scanner that wants one. */
  readonly barcode?: string | undefined;
}

/** A whole number from 1 to `max` typed in a box; null for anything else. */
export const wholeUpTo = (max: number, text: string) => {
  const n = Number(text.trim());
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
};

export const MAX_ON_PALLET = 10_000_000;

export const MAX_COPIES = 4;

/** What a barcode can hold: printable ASCII, short enough to scan off a label. */
export const canBarcode = (value: string) => /^[ -~]{1,24}$/.test(value);

/** Labels printed ahead of production in one run, at most (OrderlineBOX crashed at 100). */
export const MAX_AHEAD_LABELS = 99;

export interface LabelOptions {
  readonly blind: boolean;
  /** Print ahead of production, from a number of labels and a pallet quantity. */
  readonly ahead: boolean;
  readonly address: LabelAddress | null;
  /** A ruled line for the delivery address, written in by hand (OrderlineBOX's `blankadd`). */
  readonly blankAddress: boolean;
  /** A supplier label for this purchase order (OrderlineBOX's `supplierlabel`); null for none. */
  readonly supplierPo: number | null;
}

/** `count` pallets of `perPallet`, the last carrying `last`. */
export const aheadPallets = (
  partNo: string,
  count: number,
  perPallet: number,
  last: number,
): ReadonlyArray<LabelPallet> =>
  Array.from({ length: count }, (_, i) => ({
    palletId: null,
    partNo,
    quantity: i === count - 1 ? last : perPallet,
    createdAt: null,
  }));

export const aheadDefaults = (quantity: number, palletQty: number) => {
  const perPallet = palletQty > 0 ? Math.min(palletQty, quantity) : quantity;
  const count = Math.min(MAX_AHEAD_LABELS, Math.max(1, Math.ceil(quantity / perPallet)));
  const rest = quantity - (count - 1) * perPallet;
  return { count, perPallet, last: rest > 0 && rest <= perPallet ? rest : perPallet };
};
