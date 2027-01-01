import { TriangleAlertIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { MachineSetupLink } from "@/components/production/no-speed";
import { money, qty } from "@/lib/format";
import type { ReportNote } from "./report-notes";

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

/** A report's notes on screen: a warning each, its machines linked to their setup. */
export function ReportNotes({ notes }: { readonly notes: ReadonlyArray<ReportNote> }) {
  return notes.map(({ text, machines }) => (
    <ReportWarning key={text}>
      {text}
      {machines?.map((code, i) => (
        <Fragment key={code}>
          {i === 0 ? " " : ", "}
          <MachineSetupLink machineCode={code} className="font-mono font-medium" />
        </Fragment>
      ))}
      {machines && "."}
    </ReportWarning>
  ));
}

/** Under a valuation's notes: list only the parts at no cost. */
export function NoCostOnlyButton({
  noCostLines,
  noCostOnly,
  onNoCostOnly,
}: {
  readonly noCostLines: number;
  readonly noCostOnly: boolean;
  readonly onNoCostOnly: (only: boolean) => void;
}) {
  if (noCostLines === 0 || noCostOnly) return null;
  return (
    <button
      type="button"
      className="text-warning-ink text-sm font-medium underline underline-offset-2 print:hidden"
      onClick={() => onNoCostOnly(true)}
    >
      Show only the {noCostLines === 1 ? "part" : "parts"} at no cost
    </button>
  );
}
