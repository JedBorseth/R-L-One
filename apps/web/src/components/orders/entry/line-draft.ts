import type {
  IsoDate,
  LinePriceOption,
  NewOrderLineInput,
  OrderItem,
  OrderLinePreview,
  PriceSource,
  SalesOrderChargeInput,
  SalesOrderEntryType,
} from "@rl-one/domain";
import { roundLinePrice, specChargeAt } from "@rl-one/domain";
import { type CallOffRow, callOffInput, callOffProblem } from "@/components/orders/call-off-rows";
import { formatInteger, readNumber } from "@/lib/format";
import { readPalletPrice } from "@/lib/pallet-charge";
import { parseWholeQuantity, quantityProblem } from "@/lib/quantity";

/** An order line as it is being typed. */
export interface LineDraft {
  readonly key: number;
  readonly item: OrderItem;
  readonly quantity: string;
  readonly dueOn: string;
  /** What staff typed or picked; null follows the price the server proposes. */
  readonly priceText: string | null;
  /** Take the price before the increase the break or band carries, with the reason. */
  readonly rollBack: { readonly source: PriceSource; readonly reason: string } | null;
  readonly acceptBelowMinimum: boolean;
  /** Why a price typed below the one on file is; kept on the order. */
  readonly priceReason: string;
  /**
   * The price per pallet staff typed, in the order's currency ("" for no pallet charge); null
   * follows the item's.
   */
  readonly palletText: string | null;
  readonly orderType: SalesOrderEntryType;
  readonly planOn: string;
  readonly customerPo: string;
  readonly deliveryRef: string;
  /** Where the line goes: undefined follows the order, null is the account's own address. */
  readonly deliveryAddressId: number | null | undefined;
  readonly description: string;
  readonly useComponentStock: boolean;
  /** Wanted before others: shown on its job, the plan, the tablets and the delivery board. */
  readonly rush: boolean;
  /** Ships no more than ordered. */
  readonly exactQty: boolean;
  readonly disposablePallets: boolean;
  /** The print is V on flats; only for a line that makes a job. */
  readonly vOnFlats: boolean;
  readonly callOffs: ReadonlyArray<CallOffRow>;
  /** When the job's board is wanted; empty: its first planned step, else its due date. */
  readonly boardRequiredOn: string;
  /** Raise the job's board PO with the order. */
  readonly orderBoard: boolean;
  /** Send the job to whoever decides where its board comes from (not with `orderBoard`). */
  readonly sendForBoardDecision: boolean;
  /** A bought-in line: raise its supplier PO with the order. */
  readonly buy: boolean;
}

/** `sendForBoardDecision`: the default on Setup, for a line that makes a job. */
export const newLine = (key: number, item: OrderItem, sendForBoardDecision = false): LineDraft => ({
  key,
  item,
  quantity: "",
  dueOn: "",
  priceText: null,
  rollBack: null,
  acceptBelowMinimum: false,
  priceReason: "",
  palletText: null,
  orderType: "sales_and_works",
  planOn: "",
  customerPo: "",
  deliveryRef: "",
  deliveryAddressId: undefined,
  description: item.description,
  useComponentStock: true,
  rush: false,
  exactQty: false,
  disposablePallets: false,
  vOnFlats: false,
  callOffs: [],
  boardRequiredOn: "",
  orderBoard: false,
  sendForBoardDecision,
  buy: false,
});

/** Whether a line raises a job that needs board: made here, not sales only. */
export const makesJob = (line: LineDraft) => !line.item.boughtIn && line.orderType !== "sales_only";

/** A one-time or recurring charge as it is being typed. */
export interface ChargeDraft {
  readonly key: number;
  /** The line whose quote it came from: it goes when the line does. */
  readonly lineKey: number | null;
  /** The charge item it is (Setup > Codes), or "" for any other charge. */
  readonly chargeType: string;
  readonly description: string;
  readonly value: string;
  readonly recurring: boolean;
  /**
   * A quoted charge's price and its amounts per quantity break: its value follows the line's
   * quantity until staff type over it (`edited`).
   */
  readonly quoted?: {
    readonly price: number;
    readonly amounts: ReadonlyArray<{ readonly quantity: number; readonly amount: number }>;
  };
  readonly edited?: boolean;
}

/** A quoted charge's value at the line's quantity: the amount of the break it falls in. */
export const quotedChargeValue = (
  quoted: NonNullable<ChargeDraft["quoted"]>,
  quantity: number | null,
): number => specChargeAt(quoted, quantity ?? 0) ?? 0;

/** Where a quoted charge's value comes from, for a quote with amounts per break. */
export const quotedChargeNote = (charge: ChargeDraft, quantity: number | null): string | null => {
  if (!charge.quoted || charge.quoted.amounts.length === 0 || charge.edited) return null;
  const from = charge.quoted.amounts
    .filter((a) => quantity !== null && a.quantity <= quantity)
    .sort((a, b) => b.quantity - a.quantity)[0];
  if (from) return `Quoted amount from ${formatInteger(from.quantity)} off`;
  const first = Math.min(...charge.quoted.amounts.map((a) => a.quantity));
  return `Quoted price below ${formatInteger(first)} off`;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const isDate = (value: string) => ISO_DATE.test(value);

/** The price typed as the line will save it, to 3 decimals; what can't be read stays as typed. */
export const savedPriceText = (text: string) => {
  const price = parsePrice(text);
  return price === null || price === readNumber(text) ? text : String(price);
};

/** The number typed, or null when there is none. */
export const parseNumber = readNumber;
export const parseQuantity = parseWholeQuantity;
/** A price as it is kept, to 3 decimals, so the total shown is the total saved. */
export const parsePrice = (text: string) => {
  const value = parseNumber(text);
  return value !== null && value >= 0 ? roundLinePrice(value) : null;
};

/** The price on file that a line's price is, if it is one (the proposed one first). */
export const optionAt = (preview: OrderLinePreview, price: number | null) =>
  preview.options.find((o) => o.price === price) ?? null;

/** The increase a line is rolled back from, while its break or band still carries one. */
export const rollBackOf = (line: LineDraft, preview: OrderLinePreview | null) =>
  line.rollBack === null
    ? null
    : (preview?.options.find((o) => o.source === line.rollBack?.source)?.increase ?? null);

/** Where a price comes from: "Quoted break of 1,000", "ZZ depot price list, from 500". */
export const optionLabel = (option: LinePriceOption) => {
  if (option.source === "break") return `Quoted break of ${formatInteger(option.fromQuantity)}`;
  if (option.firstOrderPrice) return "First order's price";
  const list = option.deliverTo ? `${option.deliverTo.name} price list` : "Customer price list";
  return option.fromQuantity > 0 ? `${list}, from ${formatInteger(option.fromQuantity)}` : list;
};

/** An order this many times its price break would have been quoted lower: the price is checked. */
const FAR_ABOVE_BREAK = 10;

/**
 * What to say beside a line's price while it is the one proposed and not one quoted for the
 * quantity: `check` when nobody quoted that few, or when there is no price at all. Null once a
 * price is typed or picked.
 */
export const priceNote = (
  line: LineDraft,
  preview: OrderLinePreview,
): { readonly text: string; readonly check: boolean } | null => {
  if (preview.price === null) {
    return { text: "This item has no price on file: type one", check: true };
  }
  const { proposed, orderQuantity, quantity } = preview;
  if (line.priceText !== null || proposed === null) return null;
  const { source, fromQuantity, deliverTo } = proposed;
  const from = formatInteger(fromQuantity);
  if (fromQuantity > orderQuantity) {
    return {
      text:
        source === "break"
          ? `Below the first break of ${from}: check the price`
          : `Below ${from}, where ${deliverTo ? `the ${deliverTo.name}` : "the customer's"} price list starts: check the price`,
      check: true,
    };
  }
  if (proposed.firstOrderPrice) {
    return { text: "What the first order paid: the item has no quantity break", check: true };
  }
  if (source !== "break" || fromQuantity === orderQuantity || fromQuantity === quantity)
    return null;
  return orderQuantity >= fromQuantity * FAR_ABOVE_BREAK
    ? {
        text: `The price for ${from}, far fewer than this: check the price`,
        check: true,
      }
    : { text: `The price for ${from}, the break below`, check: false };
};

/** How many of a line's item the other lines being entered take: together they set its break. */
export const quantityOnOthers = (line: LineDraft, lines: ReadonlyArray<LineDraft>) =>
  lines.reduce(
    (sum, other) =>
      other.key !== line.key && other.item.partNo === line.item.partNo
        ? sum + (parseQuantity(other.quantity) ?? 0)
        : sum,
    0,
  );

/** Whether a line is filled in far enough to be priced but has no price yet. */
export const awaitsPrice = (line: LineDraft, preview: OrderLinePreview | null) =>
  preview === null &&
  parseQuantity(line.quantity) !== null &&
  (line.priceText === null || parsePrice(line.priceText) !== null);

/** The first thing to fix on a line before it can be saved, or null. */
export function lineProblem(line: LineDraft, preview: OrderLinePreview | null): string | null {
  const quantity = parseQuantity(line.quantity);
  if (quantity === null) {
    return line.quantity.trim() === "" ? "Enter a quantity" : quantityProblem(line.quantity);
  }
  if (!isDate(line.dueOn)) return "Pick a due date";
  if (line.priceText !== null && parsePrice(line.priceText) === null) return "Enter a price";
  if (preview === null) return "The price could not be checked";
  if (preview.price === null) return "Enter a price: the item has none on file";
  if (rollBackOf(line, preview) && line.rollBack?.reason.trim() === "") {
    return "Say why the price increase is rolled back";
  }
  if (preview.priceCut && line.priceReason.trim() === "") {
    return "Say why the price is below the one on file";
  }
  if (preview.belowMinimum && !line.acceptBelowMinimum) {
    return "The line is below its minimum order value: accept that, or change the line";
  }
  if (line.palletText !== null && readPalletPrice(line.palletText) === undefined) {
    return "Enter a price per pallet: 0 for free, or blank for no pallet charge";
  }
  if (line.planOn !== "" && !isDate(line.planOn)) return "Pick a plan date, or clear it";
  if (line.boardRequiredOn !== "" && !isDate(line.boardRequiredOn)) {
    return "Pick a board required date, or clear it";
  }
  return callOffProblem(line.callOffs, quantity);
}

export const chargeProblem = (charge: ChargeDraft): string | null =>
  charge.description.trim() === ""
    ? "Describe the charge"
    : parseNumber(charge.value) === null
      ? "Enter the charge's value"
      : null;

/** The line to save: the price is the one on screen, so nobody is surprised by another. */
export const lineInput = (line: LineDraft, preview: OrderLinePreview): NewOrderLineInput => ({
  specNo: line.item.specNo,
  versionNo: line.item.versionNo,
  quantity: parseQuantity(line.quantity)!,
  price: preview.price!,
  ...(line.rollBack && rollBackOf(line, preview)
    ? { rollBackReason: line.rollBack.reason.trim() }
    : {}),
  ...(preview.priceCut ? { priceReason: line.priceReason.trim() } : {}),
  ...(preview.belowMinimum ? { acceptBelowMinimum: true } : {}),
  ...(line.palletText === null ? {} : { palletPrice: readPalletPrice(line.palletText) ?? null }),
  ...(line.item.boughtIn ? {} : { orderType: line.orderType }),
  dueOn: line.dueOn as IsoDate,
  ...(line.planOn && line.orderType !== "sales_only" && !line.item.boughtIn
    ? { planOn: line.planOn as IsoDate }
    : {}),
  ...(line.customerPo.trim() ? { customerPo: line.customerPo.trim() } : {}),
  ...(line.deliveryRef.trim() ? { deliveryRef: line.deliveryRef.trim() } : {}),
  ...(line.deliveryAddressId === undefined ? {} : { deliveryAddressId: line.deliveryAddressId }),
  description: line.description.trim() || line.item.description,
  ...(line.rush ? { rush: true } : {}),
  ...(line.exactQty ? { exactQty: true } : {}),
  ...(line.disposablePallets ? { disposablePallets: true } : {}),
  ...(makesJob(line) && line.vOnFlats ? { vOnFlats: true } : {}),
  ...(line.item.kit ? { useComponentStock: line.useComponentStock } : {}),
  ...(line.callOffs.length > 0 ? { callOffs: line.callOffs.map(callOffInput) } : {}),
  ...(makesJob(line) && line.boardRequiredOn
    ? { boardRequiredOn: line.boardRequiredOn as IsoDate }
    : {}),
  ...(makesJob(line) && line.orderBoard ? { orderBoard: true } : {}),
  ...(makesJob(line) && line.sendForBoardDecision && !line.orderBoard
    ? { sendForBoardDecision: true }
    : {}),
  ...(line.item.boughtIn && line.buy ? { buy: {} } : {}),
});

export const chargeInput = (charge: ChargeDraft): SalesOrderChargeInput => ({
  description: charge.description.trim(),
  value: parseNumber(charge.value)!,
  recurring: charge.recurring,
  ...(charge.chargeType ? { chargeType: charge.chargeType } : {}),
});
