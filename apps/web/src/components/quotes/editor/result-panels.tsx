import type { OversWord } from "@rl-one/domain";
import {
  type Alternative,
  type CalcColumn,
  type CalcResult,
  type ColumnsInput,
  inchesText,
  intText,
  type NearBreak,
  type OrderSheet,
  unitPriceText,
} from "@rl-one/domain/quoting";
import { ChevronDownIcon, PlusIcon, TriangleAlertIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { panelWarnings } from "./panel-lines";

/**
 * What the engine says beside the prices: facts, warnings, near breaks, alternatives and the
 * sheets to order. Each renders nothing when it has nothing to say.
 */

/** Blank size, sq ft per box, board picked, $/MSF, ... as a strip of facts. */
export function SummaryFacts({ summary }: { readonly summary: CalcResult["summary"] }) {
  if (!summary.length) return null;
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 lg:grid-cols-4">
      {summary.map((s) => (
        <div key={s.label} className="min-w-0">
          <dt className="text-muted-foreground truncate text-xs">{s.label}</dt>
          <dd className="text-[13px] font-medium break-words tabular-nums">{s.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Warnings({ warnings }: { readonly warnings: ReadonlyArray<string> }) {
  if (!warnings.length) return null;
  return (
    <ul className="bg-warning-soft text-warning-ink space-y-1 rounded-md px-2.5 py-1.5 text-xs">
      {warnings.map((w) => (
        <li key={w} className="flex gap-2">
          <TriangleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden />
          <span>{w}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The warnings beside the prices: each on one line, the worst first, and what is the same for
 * several quantities said once (`panelWarnings`). One alone is shown whole; Board and costing
 * shows them all whole.
 */
export function PanelWarnings({ warnings }: { readonly warnings: ReadonlyArray<string> }) {
  const said = panelWarnings(warnings);
  if (said.length < 2) return <Warnings warnings={said} />;
  return (
    <ul className="bg-warning-soft text-warning-ink space-y-0.5 rounded-md px-2.5 py-1.5 text-xs">
      {said.map((w) => (
        <li key={w} className="flex gap-2">
          <TriangleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden />
          <CutLine text={w} />
        </li>
      ))}
    </ul>
  );
}

/** Text kept to one line: cut short when it is longer, with all of it on hover or a press. */
export function CutLine({
  text,
  className,
}: {
  readonly text: string;
  readonly className?: string;
}) {
  const line = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = line.current;
    if (!el || open) return;
    const check = () => setCut(el.scrollWidth > el.clientWidth);
    check();
    const watch = new ResizeObserver(check);
    watch.observe(el);
    return () => watch.disconnect();
  }, [open]);
  return (
    <span className={cn("flex min-w-0 flex-1 items-start gap-1", className)}>
      <span
        ref={line}
        title={cut && !open ? text : undefined}
        className={cn("min-w-0 flex-1", !open && "truncate")}
      >
        {text}
      </span>
      {(cut || open) && (
        <button
          type="button"
          aria-label={open ? "Show less of this" : "Show all of this"}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="shrink-0 rounded-sm hover:bg-black/5 dark:hover:bg-white/10"
        >
          <ChevronDownIcon className={cn("size-4", open && "rotate-180")} aria-hidden />
        </button>
      )}
    </span>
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
            className="bg-info-soft text-info-ink flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2.5 py-1.5 text-xs"
          >
            <span className="min-w-0 flex-1">
              <span className="font-medium">
                {intText(nb.qty)} at {unitPriceText(nb.pricePerPc)}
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
        <li key={a.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-1.5">
          <span className="min-w-0 flex-1 text-[13px] font-medium">{a.label}</span>
          <span className="text-muted-foreground flex flex-wrap gap-x-3 text-xs tabular-nums">
            {columns.map((c) =>
              a.pricePerPc[c.key] === undefined ? null : (
                <span key={c.key}>
                  {c.label}:{" "}
                  <span className="text-foreground">{unitPriceText(a.pricePerPc[c.key] ?? 0)}</span>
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

/** "48 × 96 · 4 up". */
const sheetSize = (s: OrderSheet) =>
  `${inchesText(s.sheetW)} × ${inchesText(s.sheetL)} · ${Math.abs(s.up - Math.round(s.up)) < 1e-9 ? Math.round(s.up) : formatNumber(s.up)} up`;

/**
 * The sheets to buy from the board supplier for each column: a row per sheet line, a column
 * per price break (sheets with overs, and MSF).
 */
export function SheetsToOrder({
  columns,
  overs = "overs",
}: {
  readonly columns: ReadonlyArray<CalcColumn>;
  /** What the quote's box for the extra sheets is called. */
  readonly overs?: OversWord;
}) {
  const lines = new Map<string, OrderSheet>();
  for (const c of columns)
    for (const s of c.orderSheets) if (!lines.has(s.key)) lines.set(s.key, s);
  if (!lines.size) return null;
  return (
    <div className="-mx-5 overflow-x-auto sm:mx-0">
      <table data-many-lines="" className="w-full border-separate border-spacing-0 text-sm">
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
                  {line.oversPct > 0 && ` · +${formatNumber(line.oversPct)}% ${overs}`}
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
