import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { formatNumber, money, qty } from "@/lib/format";

/** A warning line above a report's table: what its figures leave out. */
export function ReportWarning({ children }: { readonly children: ReactNode }) {
  return (
    <div
      role="note"
      className="bg-warning-soft text-warning-ink flex items-start gap-2 rounded-lg px-4 py-3 text-sm"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div>{children}</div>
    </div>
  );
}

/** How many of a report's lines are listed, when it has more than it lists; else null. */
export const cutText = (listed: number, all: number, what: string) =>
  listed < all ? `First ${qty(listed)} of ${qty(all)} ${what} listed` : null;

/** A line's value; stock that should have a cost and has none is no $0.00. */
export const valueText = (value: number, noCostQty: number | null) =>
  value === 0 && (noCostQty ?? 0) > 0 ? "No cost" : money(value);

/** A valuation's total; "Not costed" when all that would count towards it has no cost. */
export const totalValueText = (valuation: {
  readonly totalValue: number;
  readonly noCostLines: number;
}) =>
  valuation.totalValue === 0 && valuation.noCostLines > 0
    ? "Not costed"
    : money(valuation.totalValue);

/** For the printed copy, which leaves the warning on screen out. */
export const noCostCriteria = (noCostLines: number, noCostOnly: boolean) =>
  noCostLines === 0 || noCostOnly
    ? []
    : [
        `${formatNumber(noCostLines)} ${noCostLines === 1 ? "part" : "parts"} at no cost, not in the total`,
      ];

interface Valuation {
  readonly lines: ReadonlyArray<unknown>;
  /** Every line the totals cover; left out when `lines` is all of them. */
  readonly lineCount?: number;
  readonly noCostLines: number;
}

/**
 * What to know about a valuation's total: it covers every part even when only the first are
 * listed, and it is short by stock held at no cost.
 */
export function ValuationNotes({
  valuation,
  noCostOnly,
  onNoCostOnly,
}: {
  readonly valuation: Valuation;
  readonly noCostOnly: boolean;
  readonly onNoCostOnly: (only: boolean) => void;
}) {
  const cut = cutText(
    valuation.lines.length,
    valuation.lineCount ?? valuation.lines.length,
    "parts",
  );
  const { noCostLines } = valuation;
  return (
    <>
      {cut && (
        <ReportWarning>
          {cut}. The totals cover all of them: narrow the filters to list the rest.
        </ReportWarning>
      )}
      {noCostLines > 0 && !noCostOnly && (
        <ReportWarning>
          {noCostLines === 1 ? "1 part holds" : `${formatNumber(noCostLines)} parts hold`} stock at
          no cost, so the total is short by what it is worth.{" "}
          <button
            type="button"
            className="font-medium underline underline-offset-2 print:hidden"
            onClick={() => onNoCostOnly(true)}
          >
            Show only {noCostLines === 1 ? "it" : "them"}
          </button>
        </ReportWarning>
      )}
    </>
  );
}
