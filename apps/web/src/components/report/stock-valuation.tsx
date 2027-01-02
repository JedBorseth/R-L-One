import { CheckboxFilter, DateFilter } from "@/components/filters";
import { qty } from "@/lib/format";
import type { ReportColumn } from "./report";
import { amount, quantity } from "./report-columns";
import { ReportFigure } from "./stock-report";
import { NoCostOnlyButton, totalValueText, valueText } from "./valuation-notes";

/** What the finished and the material stock valuation share. */

interface ValuationSearch {
  readonly asAt?: string | undefined;
  readonly noCost?: boolean | undefined;
}
type SetSearch = (patch: ValuationSearch) => void;

export function AsAtFilter({
  asAt,
  setSearch,
}: {
  readonly asAt: string;
  readonly setSearch: SetSearch;
}) {
  return <DateFilter label="As at" value={asAt} onChange={(next) => setSearch({ asAt: next })} />;
}

export function NoCostFilter({
  search,
  setSearch,
}: {
  readonly search: ValuationSearch;
  readonly setSearch: SetSearch;
}) {
  return (
    <CheckboxFilter
      label="Only stock at no cost"
      checked={search.noCost ?? false}
      onChange={(checked) => setSearch({ noCost: checked || undefined })}
    />
  );
}

export const noCostColumn: ReportColumn<{ readonly noCostQty: number | null }> = {
  header: "At no cost",
  value: (row) => row.noCostQty || null,
  ...quantity,
};

/** `totalValue` covers every part, listed or not. */
export const valueColumn = <T extends { readonly value: number }>(
  totalValue: number,
  noCostQty: (row: T) => number | null,
): ReportColumn<T> => ({
  header: "Value",
  value: (row) => row.value,
  ...amount,
  ...(totalValue > 0 ? { total: () => totalValue } : {}),
  cell: (row) => valueText(row.value, noCostQty(row)),
});

export function ValuationSummary({
  valuation,
  search,
  setSearch,
}: {
  readonly valuation: {
    readonly totalValue: number;
    readonly lineCount: number;
    readonly noCostLines: number;
    readonly basis: string;
  };
  readonly search: ValuationSearch;
  readonly setSearch: SetSearch;
}) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-8">
        <ReportFigure label="Total value" value={totalValueText(valuation)} />
        <ReportFigure label="Parts" value={qty(valuation.lineCount)} />
        <ReportFigure label="Parts at no cost" value={qty(valuation.noCostLines)} />
      </div>
      <NoCostOnlyButton
        noCostLines={valuation.noCostLines}
        noCostOnly={search.noCost ?? false}
        onNoCostOnly={(only) => setSearch({ noCost: only || undefined })}
      />
      <p className="text-muted-foreground text-xs">{valuation.basis}</p>
    </div>
  );
}
