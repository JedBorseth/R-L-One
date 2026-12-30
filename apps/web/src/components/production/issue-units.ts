import type { MaterialIssue } from "@rl-one/domain";
import { formatInteger, formatNumber } from "@/lib/format";

/** What an issue is counted in: sheets for board, pounds for a roll, an ink's own unit. */
const units: Record<string, { readonly name: string; readonly short: string }> = {
  LB: { name: "Pounds", short: "lb" },
  KG: { name: "Kilograms", short: "kg" },
  LTR: { name: "Litres", short: "L" },
};

type Counted = Pick<MaterialIssue, "isBoard" | "unitCode">;

/** "Sheets", "Pounds", "Litres"; "Quantity" for parts counted each. */
export const issueUnit = (issue: Counted) =>
  issue.isBoard ? "Sheets" : (units[issue.unitCode]?.name ?? "Quantity");

/** "1,200", or "437.5 lb" for what is weighed or measured. */
export const issuedQty = (issue: Counted, quantity: number) => {
  const unit = issue.isBoard ? undefined : units[issue.unitCode];
  return unit ? `${formatNumber(quantity)} ${unit.short}` : formatInteger(quantity);
};
