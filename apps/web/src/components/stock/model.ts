import type {
  CustomerSummary,
  StockMovementType,
  StockPart,
  StockPartKind,
  StockValuation,
} from "@rl-one/domain";
import type { Tone } from "@/components/app/page";

/** How a part's stock stands against its minimum. */
export type StockLevel = "below" | "empty" | "ok";

/** A part as the stock list shows it: stock figures plus value and the customer's name. */
export interface StockRow {
  readonly part: StockPart;
  readonly id: number;
  readonly partNo: string;
  readonly description: string;
  readonly kind: StockPartKind;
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

export const kindLabels: Record<StockPartKind, string> = {
  finished: "Finished",
  board: "Board",
  other: "Other",
  roll: "Roll",
};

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

/** Matches the server's minimum stock list: free plus on order below the minimum. */
export const stockLevel = (part: StockPart): StockLevel =>
  part.minStock > 0 && part.free + part.onOrder < part.minStock
    ? "below"
    : part.physical <= 0
      ? "empty"
      : "ok";

export function buildStockRows(
  parts: ReadonlyArray<StockPart>,
  valuation: StockValuation | undefined,
  customers: ReadonlyArray<CustomerSummary> | undefined,
): ReadonlyArray<StockRow> {
  const values = new Map(valuation?.lines.map((l) => [l.partId, l]) ?? []);
  const names = new Map(customers?.map((c) => [c.code as string, c.name]) ?? []);
  return parts.map((part) => {
    const line = values.get(part.id);
    const value = line
      ? line.value
      : part.sheetCost === null
        ? null
        : part.physical * part.sheetCost;
    const unitValue = line && line.quantity > 0 ? line.value / line.quantity : part.sheetCost;
    return {
      part,
      id: part.id,
      partNo: part.partNo,
      description: part.description,
      kind: part.kind,
      grade: part.grade,
      customerCode: part.customerCode ?? "",
      customerName: part.customerCode ? (names.get(part.customerCode) ?? null) : null,
      physical: part.physical,
      allocated: part.allocated,
      free: part.free,
      onOrder: part.onOrder,
      minStock: part.minStock,
      unitValue,
      value,
      level: stockLevel(part),
    };
  });
}

export const movementLabels: Record<StockMovementType, string> = {
  goods_receipt: "Goods received",
  production_receipt: "Produced",
  despatch_issue: "Despatched",
  material_issue: "Issued to job",
  material_return: "Returned from job",
  adjustment: "Adjustment",
  transfer_out: "Transfer out",
  transfer_in: "Transfer in",
  supplier_return: "Returned to supplier",
  customer_return: "Returned by customer",
  allocation: "Allocation",
  stocktake: "Stocktake",
};
