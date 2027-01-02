import type {
  CustomerSummary,
  ReferenceCode,
  StockCategory,
  StockMovementType,
  StockPart,
  StockPartKind,
  StockValuation,
} from "@rl-one/domain";
import { stockCategories } from "@rl-one/domain/literals";
import type { Tone } from "@/components/app/page";

/** How a part's stock stands against its minimum. */
export type StockLevel = "below" | "empty" | "ok";

/**
 * A part as the stock list shows it: stock figures plus value and the customer's name. A
 * finished part with overrun has two rows: its overrun pallets, and the rest of its stock.
 */
export interface StockRow {
  readonly part: StockPart;
  /** The table's row id: the part id, with `:overrun` on a part's overrun row. */
  readonly key: string;
  readonly id: number;
  readonly partNo: string;
  readonly description: string;
  readonly kind: StockPartKind;
  /** The Stock tab the row is under. */
  readonly category: StockCategory;
  /** Board grade, or the unit for other parts: the "class" column. */
  readonly grade: string | null;
  readonly customerCode: string;
  readonly customerName: string | null;
  readonly physical: number;
  readonly allocated: number;
  readonly free: number;
  readonly onOrder: number;
  readonly minStock: number;
  /** `null` when the user can't see costs. */
  readonly unitValue: number | null;
  readonly value: number | null;
  readonly level: StockLevel;
}

/** The stock team's names for each kind of stock: the Stock tabs and every Type column. */
export const categoryLabels: Record<StockCategory, string> = {
  stockSheets: "Stock sheets",
  finishedStock: "Finish stock",
  finished: "Finish customer's product",
  rolls: "Rolls",
  trim: "Trim",
  overrun: "Overrun",
  customSheets: "Custom sheets",
  ink: "Ink",
  other: "Other",
};

/**
 * What a blank "Cost per unit" of a new pallet shows: the cost the pallet takes when none is
 * typed. A finished part takes its item's cost, which depends on the quantity, so it is named
 * and not shown; any other part takes its own unit cost.
 */
export const newPalletCostPlaceholder = (part: Pick<StockPart, "specVersionId" | "sheetCost">) =>
  part.specVersionId !== null
    ? "Item's cost"
    : part.sheetCost === null
      ? "0"
      : String(part.sheetCost);

/**
 * "No pallet type" in a new pallet's Pallet type choice. A select cannot hold an empty value,
 * and no code has brackets, so this never clashes with a pallet type.
 */
export const NO_PALLET_TYPE = "(none)";

type Code = Pick<ReferenceCode, "code" | "description">;

/** Places are known by name, every other code by itself. */
export const placeOptions = (places: ReadonlyArray<Code>) =>
  places.map((p) => ({ value: p.code, label: p.description || p.code }));

export const codeOptions = (codes: ReadonlyArray<Code>) =>
  codes.map((c) => ({
    value: c.code,
    label: c.description ? `${c.code} · ${c.description}` : c.code,
  }));

/** A new pallet's Pallet type choices: none, then each pallet type in use (Setup > Codes). */
export const palletTypeOptions = (types: ReadonlyArray<Code>) => [
  { value: NO_PALLET_TYPE, label: "No pallet type" },
  ...codeOptions(types),
];

/** The categories in the stock team's order, for tabs and filters. */
export const categoryOptions = stockCategories.map((c) => ({ value: c, label: categoryLabels[c] }));

export const levelLabels: Record<StockLevel, string> = {
  below: "Below minimum",
  empty: "No stock",
  ok: "In stock",
};

export const levelTones: Record<StockLevel, Tone> = {
  below: "warning",
  empty: "neutral",
  ok: "success",
};

/** Matches the server's minimum stock list: free plus on order for stock below the minimum. */
export const stockLevel = (part: {
  readonly minStock: number;
  readonly free: number;
  readonly onOrderForStock: number;
  readonly physical: number;
}): StockLevel =>
  part.minStock > 0 && part.free + part.onOrderForStock < part.minStock
    ? "below"
    : part.physical <= 0
      ? "empty"
      : "ok";

/** Figures for one row: a whole part, its overrun pallets, or the rest of its stock. */
interface RowFigures {
  readonly key: string;
  readonly category: StockCategory;
  readonly physical: number;
  readonly allocated: number;
  readonly onOrder: number;
  readonly onOrderForStock: number;
  readonly minStock: number;
}

type Values = ReadonlyMap<number, StockValuation["lines"][number]>;
type Names = ReadonlyMap<string, string>;

const lookups = (
  valuation: StockValuation | undefined,
  customers: ReadonlyArray<CustomerSummary> | undefined,
): [Values, Names] => [
  new Map(valuation?.lines.map((l) => [l.partId, l]) ?? []),
  new Map(customers?.map((c) => [c.code as string, c.name]) ?? []),
];

const wholeFigures = (part: StockPart): RowFigures => ({
  key: String(part.id),
  category: part.category,
  physical: part.physical,
  allocated: part.allocated,
  onOrder: part.onOrder,
  onOrderForStock: part.onOrderForStock,
  minStock: part.minStock,
});

function makeRow(part: StockPart, values: Values, names: Names, figures: RowFigures): StockRow {
  const line = values.get(part.id);
  const unitValue = line && line.quantity > 0 ? line.value / line.quantity : part.sheetCost;
  const whole = figures.physical === part.physical;
  const free = figures.physical - figures.allocated;
  // Part of a part's stock is valued at its average cost.
  const value =
    whole && line
      ? line.value
      : whole && part.sheetCost !== null
        ? part.physical * part.sheetCost
        : unitValue === null
          ? null
          : figures.physical * unitValue;
  return {
    part,
    key: figures.key,
    id: part.id,
    partNo: part.partNo,
    description: part.description,
    kind: part.kind,
    category: figures.category,
    grade: part.grade,
    customerCode: part.customerCode ?? "",
    customerName: part.customerCode ? (names.get(part.customerCode) ?? null) : null,
    physical: figures.physical,
    allocated: figures.allocated,
    free,
    onOrder: figures.onOrder,
    minStock: figures.minStock,
    unitValue,
    value,
    level: stockLevel({ ...figures, free }),
  };
}

/**
 * The stock list's rows. A part's overrun (a completed job's leftovers sent to stock) is a row
 * of its own under Overrun; the part's own row has the rest of its stock, and is left out when
 * overrun is all it holds and nothing else ties it to the list (stock on order or a minimum).
 */
export function buildStockRows(
  parts: ReadonlyArray<StockPart>,
  valuation: StockValuation | undefined,
  customers: ReadonlyArray<CustomerSummary> | undefined,
): ReadonlyArray<StockRow> {
  const [values, names] = lookups(valuation, customers);
  return parts.flatMap((part) => {
    if (part.overrun === 0) return [makeRow(part, values, names, wholeFigures(part))];
    const overrun = makeRow(part, values, names, {
      key: `${part.id}:overrun`,
      category: "overrun",
      physical: part.overrun,
      allocated: part.overrunAllocated,
      onOrder: 0,
      onOrderForStock: 0,
      minStock: 0,
    });
    const own: RowFigures = {
      ...wholeFigures(part),
      physical: part.physical - part.overrun,
      allocated: part.allocated - part.overrunAllocated,
    };
    return own.physical === 0 && own.onOrder === 0 && own.minStock === 0
      ? [overrun]
      : [makeRow(part, values, names, own), overrun];
  });
}

/** One row a part, its whole stock (overrun and all): for its sheet and part pickers. */
export function buildPartRows(
  parts: ReadonlyArray<StockPart>,
  valuation: StockValuation | undefined,
  customers: ReadonlyArray<CustomerSummary> | undefined,
): ReadonlyArray<StockRow> {
  const [values, names] = lookups(valuation, customers);
  return parts.map((part) => makeRow(part, values, names, wholeFigures(part)));
}

export const movementLabels: Record<StockMovementType, string> = {
  goods_receipt: "Goods received",
  production_receipt: "Produced",
  despatch_issue: "Shipped",
  material_issue: "Issued to job",
  material_return: "Returned from job",
  adjustment: "Adjustment",
  transfer_out: "Transfer out",
  transfer_in: "Transfer in",
  supplier_return: "Returned to supplier",
  customer_return: "Returned by customer",
  allocation: "Allocation",
  stocktake: "Stocktake",
  warehouse_use: "Warehouse use",
  trim: "Trim",
  pallet_use: "Pallets used",
  pallet_reuse: "Pallets reused",
};

/**
 * Who sees Used in warehouse on a part: stock boxes (Finish stock), trim (pallet bases and
 * shrouding) and any part marked as used in our warehouse.
 */
export const offersWarehouseUse = (part: {
  readonly category: StockCategory;
  readonly warehouseUse: boolean;
}) => part.warehouseUse || part.category === "finishedStock" || part.category === "trim";
