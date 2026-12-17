import {
  type Alternative,
  type CalcColumn,
  type CalcResult,
  type ColumnsInput,
  inchesText,
  intText,
  type NearBreak,
  type OneTimeCharge,
  type OrderSheet,
} from "@rl-one/domain/quoting";
import { PlusIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { formatUnitPrice } from "../price-table";

/**
 * What the engine says beside the price table: facts, warnings, near breaks, alternatives,
 * one-time charges and the sheets to order. Each renders nothing when it has nothing to say.
 */

/** Blank size, sq ft per box, board picked, $/MSF, ... as a strip of facts. */
export function SummaryFacts({ summary }: { readonly summary: CalcResult["summary"] }) {
  if (!summary.length) return null;
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 lg:grid-cols-4">
      {summary.map((s) => (
        <div key={s.label} className="min-w-0">
          <dt className="text-muted-foreground truncate text-xs">{s.label}</dt>
          <dd className="truncate text-sm font-medium tabular-nums" title={s.value}>
            {s.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function Warnings({ warnings }: { readonly warnings: ReadonlyArray<string> }) {
  if (!warnings.length) return null;
  return (
    <ul className="bg-warning-soft text-warning-ink space-y-1 rounded-lg px-4 py-3 text-sm">
      {warnings.map((w) => (
        <li key={w} className="flex gap-2">
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{w}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The value to add to `columns` to offer a near break: the quantity in quantity mode, or the
 * sq ft that quantity takes in sq ft mode. Null when it is already a column.
 */
export const nearBreakValue = (
  nb: NearBreak,
  columns: ColumnsInput,
  result: CalcResult,
): number | null => {
  let v = nb.qty;
  if (columns.mode === "sqft") {
    const col = result.columns.find((c) => c.key === nb.columnKey);
    if (!col?.sqft || col.qty <= 0) return null;
    v = Math.round((col.sqft / col.qty) * nb.qty);
  }
  return v > 0 && !columns.values.includes(v) ? v : null;
};

/** "Add 1,150: the board drops to the next tier and the price to $0.912." */
export function NearBreaks({
  nearBreaks,
  columns,
  result,
  onAdd,
  readOnly,
}: {
  readonly nearBreaks: ReadonlyArray<NearBreak>;
  readonly columns: ColumnsInput;
  readonly result: CalcResult;
  readonly onAdd: (value: number) => void;
  readonly readOnly?: boolean | undefined;
}) {
  if (!nearBreaks.length) return null;
  return (
    <ul className="space-y-2">
      {nearBreaks.map((nb) => {
        const v = nearBreakValue(nb, columns, result);
        return (
          <li
            key={`${nb.columnKey}:${nb.qty}`}
            className="bg-info-soft text-info-ink flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-3 py-2 text-sm"
          >
            <span className="min-w-0 flex-1">
              <span className="font-medium">
                {intText(nb.qty)} at {formatUnitPrice(nb.pricePerPc)}
              </span>
              {nb.note && <span>: {nb.note}</span>}
            </span>
            {v !== null && !readOnly && (
              <Button type="button" size="xs" variant="outline" onClick={() => onAdd(v)}>
                <PlusIcon />
                Add {intText(nb.qty)}
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Another way to make it, priced per column, with "Use" to switch to it. */
export function Alternatives({
  alternatives,
  columns,
  onUse,
  readOnly,
}: {
  readonly alternatives: ReadonlyArray<Alternative>;
  readonly columns: ReadonlyArray<CalcColumn>;
  readonly onUse: (alt: Alternative) => void;
  readonly readOnly?: boolean | undefined;
}) {
  if (!alternatives.length) return null;
  return (
    <ul className="divide-y rounded-lg border">
      {alternatives.map((a) => (
        <li key={a.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5">
          <span className="min-w-0 flex-1 text-sm font-medium">{a.label}</span>
          <span className="text-muted-foreground flex flex-wrap gap-x-3 text-xs tabular-nums">
            {columns.map((c) =>
              a.pricePerPc[c.key] === undefined ? null : (
                <span key={c.key}>
                  {c.label}:{" "}
                  <span className="text-foreground">
                    {formatUnitPrice(a.pricePerPc[c.key] ?? 0)}
                  </span>
                </span>
              ),
            )}
          </span>
          {!readOnly && (
            <Button type="button" size="xs" variant="outline" onClick={() => onUse(a)}>
              Use
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

const chargeKind: Record<OneTimeCharge["kind"], string> = {
  plates: "Plates",
  die: "Cutting die",
  tooling: "Tooling",
  setup: "Set-up",
  freight: "Freight",
  other: "Other",
};

/** Plates, dies and set-ups billed once, as their own lines. */
export function OneTimeCharges({ charges }: { readonly charges: ReadonlyArray<OneTimeCharge> }) {
  if (!charges.length) return null;
  const total = charges.reduce((a, c) => a + c.amount, 0);
  return (
    <table className="w-full text-sm">
      <tbody>
        {charges.map((c) => (
          <tr key={c.key} className="border-b last:border-0">
            <td className="py-1.5 pr-3">{c.label}</td>
            <td className="text-muted-foreground py-1.5 pr-3 text-xs">{chargeKind[c.kind]}</td>
            <td className="py-1.5 text-right tabular-nums">{formatMoney(c.amount)}</td>
          </tr>
        ))}
        {charges.length > 1 && (
          <tr className="font-semibold">
            <td className="pt-2" colSpan={2}>
              Total one-time
            </td>
            <td className="pt-2 text-right tabular-nums">{formatMoney(total)}</td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

/** "48 × 96 · 4 up". */
const sheetSize = (s: OrderSheet) =>
  `${inchesText(s.sheetW)} × ${inchesText(s.sheetL)} · ${Math.abs(s.up - Math.round(s.up)) < 1e-9 ? Math.round(s.up) : formatNumber(s.up)} up`;

/**
 * The sheets to buy from the board supplier for each column: a row per sheet line, a column
 * per price break (sheets with overs, and MSF).
 */
export function SheetsToOrder({ columns }: { readonly columns: ReadonlyArray<CalcColumn> }) {
  const lines = new Map<string, OrderSheet>();
  for (const c of columns)
    for (const s of c.orderSheets) if (!lines.has(s.key)) lines.set(s.key, s);
  if (!lines.size) return null;
  return (
    <div className="-mx-5 overflow-x-auto sm:mx-0">
      <table className="w-full border-separate border-spacing-0 text-sm">
        <thead>
          <tr>
            <th className="bg-card sticky left-0 z-10 border-b py-1.5 pr-3 text-left text-xs font-medium text-muted-foreground">
              Sheet
            </th>
            {columns.map((c) => (
              <th
                key={c.key}
                className="border-b px-3 py-1.5 text-right text-xs font-medium whitespace-nowrap text-muted-foreground"
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[...lines.values()].map((line) => (
            <tr key={line.key}>
              <th
                scope="row"
                className="bg-card sticky left-0 z-10 border-b py-2 pr-3 text-left align-top font-normal"
              >
                <div className="font-medium">{line.label}</div>
                <div className="text-muted-foreground text-xs whitespace-nowrap">
                  {sheetSize(line)}
                  {line.piecesPerUnit !== 1 && ` · ${formatNumber(line.piecesPerUnit)} per unit`}
                  {line.oversPct > 0 && ` · +${formatNumber(line.oversPct)}% overs`}
                </div>
                {line.boardLabel && (
                  <div className="text-muted-foreground text-xs">{line.boardLabel}</div>
                )}
                {line.scores && (
                  <div className="text-muted-foreground text-xs">Scores {line.scores}</div>
                )}
              </th>
              {columns.map((c) => {
                const s = c.orderSheets.find((x) => x.key === line.key);
                return (
                  <td key={c.key} className="border-b px-3 py-2 text-right align-top tabular-nums">
                    {s ? (
                      <>
                        <div className="font-medium">{intText(s.sheets)}</div>
                        <div className="text-muted-foreground text-xs whitespace-nowrap">
                          {formatNumber(s.msf)} MSF
                          {s.yieldPct !== null && ` · ${s.yieldPct.toFixed(0)}% yield`}
                        </div>
                      </>
                    ) : (
                      <span className="text-muted-foreground/50">—</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A titled block inside the results panel. */
export function ResultBlock({
  title,
  children,
  className,
}: {
  readonly title: string;
  readonly children: ReactNode;
  readonly className?: string | undefined;
}) {
  return (
    <section className={cn("space-y-2", className)}>
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}
