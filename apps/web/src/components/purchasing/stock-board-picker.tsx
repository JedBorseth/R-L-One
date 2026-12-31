import { useAtomValue } from "@effect/atom-react";
import {
  type BoardGradeText,
  blanksOnSheet,
  boardDifferences,
  partitionsOnSheet,
  RECEIPT_TOLERANCE_PCT,
  type SpecPartition,
  type StockBoardSheet,
  stockShortfall,
} from "@rl-one/domain";
import { gradeLabel } from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { TriangleAlertIcon } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { condensedTable } from "@/components/data-table/condensed";
import { CheckboxFilter, SelectFilter } from "@/components/filters";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { formatMoney, qty } from "@/lib/format";
import { describePart, sheetSizeText } from "@/lib/units";
import { cn } from "@/lib/utils";
import { stockBoardSheetsAtom } from "@/rpc/board-decisions";

/**
 * The stock board picker (Board decisions' Decide dialog and Board to order's "Use stock
 * board"): every stock board sheet with free stock, of any grade, with how many of the job's
 * blanks each takes, the % of the sheet they use and the sheets the job needs of it. Filters
 * narrow it by grade (ECT), flute and liner; a sheet whose board is not the item's says how
 * it differs.
 */

/** The job a stock sheet is picked for: its blank, whether it may turn, and its board. */
export interface StockBoardJob {
  /** What it is promised already counts as free to it. */
  readonly woNo: number;
  /** Blank across the deckle and down the chop, inches. */
  readonly blankW: number;
  readonly blankL: number;
  /** The blank may turn on the sheet (die cut, pads). */
  readonly rotate: boolean;
  /** A partition's pieces: they say how many of it a sheet gives, not the blank. */
  readonly partition: SpecPartition | null;
  /** Blanks the job still needs. */
  readonly blanks: number;
  /** The board the item names. */
  readonly board: BoardGradeText;
}

/** A sheet with what it gives the job. */
export interface StockSheetUse {
  readonly sheet: StockBoardSheet;
  readonly up: number;
  /** Some of the blanks lie the other way round on the sheet to give that many. */
  readonly turned: boolean;
  /** How a partition is cut from it: "3 rows of 2 long + 4 short"; "" for a box. */
  readonly how: string;
  /** % of the sheet the blanks use (0–100); 0 when the blank does not fit. */
  readonly usedPct: number;
  /** Sheets the job needs of it; null when the blank does not fit. */
  readonly needed: number | null;
  /** How its board differs from the item's; empty when it is the item's board. */
  readonly differences: ReadonlyArray<string>;
}

export const stockSheetUse = (job: StockBoardJob, sheet: StockBoardSheet): StockSheetUse => {
  const sets = partitionsOnSheet(job.partition, sheet.sheetW, sheet.sheetL);
  const fit = sets ?? blanksOnSheet(job.blankW, job.blankL, sheet.sheetW, sheet.sheetL, job.rotate);
  return {
    how: sets?.text ?? "",
    sheet,
    up: fit.up,
    turned: fit.up > 0 && fit.turned,
    usedPct: fit.usedPct,
    needed: fit.up > 0 ? Math.max(1, Math.ceil(job.blanks / fit.up - 1e-9)) : null,
    differences: boardDifferences(job.board, sheet),
  };
};

/** Enough free sheets for the whole job. */
const isEnough = (u: StockSheetUse) => u.needed !== null && u.needed <= u.sheet.free;

/**
 * Fitting sheets first, those with too few free last of them, then the most of the sheet used,
 * then the item's own board.
 */
const byBestUse = (a: StockSheetUse, b: StockSheetUse) =>
  Number(b.up > 0) - Number(a.up > 0) ||
  Number(isEnough(b)) - Number(isEnough(a)) ||
  b.usedPct - a.usedPct ||
  a.differences.length - b.differences.length ||
  b.sheet.free - a.sheet.free;

const pct = (v: number) => `${v.toFixed(1)}%`;

export function StockBoardPicker({
  job,
  value,
  onChange,
  label = "Stock sheets",
}: {
  readonly job: StockBoardJob;
  /** The chosen sheet's part id. */
  readonly value: number | null;
  /**
   * A sheet was chosen, with the sheets the job needs of it. Also called once when the list
   * loads and nothing is chosen yet, with the best fitting sheet of the item's own board that
   * has enough free for the job.
   */
  readonly onChange: (use: StockSheetUse) => void;
  readonly label?: string;
}) {
  const result = useAtomValue(stockBoardSheetsAtom(job.woNo));
  if (AsyncResult.isFailure(result)) {
    return (
      <p className="text-critical-ink text-sm">Couldn't load the stock sheets. Close and retry.</p>
    );
  }
  if (!AsyncResult.isSuccess(result)) return <Skeleton className="h-48 rounded-lg" />;
  return (
    <PickerLoaded job={job} sheets={result.value} value={value} onChange={onChange} label={label} />
  );
}

function PickerLoaded({
  job,
  sheets,
  value,
  onChange,
  label,
}: {
  readonly job: StockBoardJob;
  readonly sheets: ReadonlyArray<StockBoardSheet>;
  readonly value: number | null;
  readonly onChange: (use: StockSheetUse) => void;
  readonly label: string;
}) {
  const id = useId();
  const seeCosts = useAccess().can("costs.view");
  const [grade, setGrade] = useState<string | undefined>(undefined);
  const [flute, setFlute] = useState<string | undefined>(undefined);
  const [liner, setLiner] = useState<string | undefined>(undefined);
  const [sameBoard, setSameBoard] = useState(false);
  const [fitsOnly, setFitsOnly] = useState(true);
  const [enoughOnly, setEnoughOnly] = useState(false);

  const uses = useMemo(
    () => sheets.map((s) => stockSheetUse(job, s)).sort(byBestUse),
    [sheets, job],
  );

  // Nothing chosen yet: the best fitting sheet of the item's own board with enough left.
  const best = uses.find((u) => isEnough(u) && u.differences.length === 0);
  useEffect(() => {
    if (value === null && best) onChange(best);
  }, []);

  const options = (pick: (s: StockBoardSheet) => string | null, text: (v: string) => string) =>
    [...new Set(sheets.map(pick).filter((v): v is string => v !== null))]
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
      .map((v) => [v, text(v)] as const);
  const gradeOptions = options(
    (s) => s.gradeKey ?? "other",
    (v) => (v === "other" ? "Other board" : gradeLabel(v)),
  );
  const fluteOptions = options(
    (s) => s.flute,
    (v) => `${v} flute`,
  );
  const linerOptions = options(
    (s) => s.liner,
    (v) => v[0]!.toUpperCase() + v.slice(1),
  );

  const shown = uses.filter(
    (u) =>
      u.sheet.partId === value ||
      ((grade === undefined || (u.sheet.gradeKey ?? "other") === grade) &&
        (flute === undefined || u.sheet.flute === flute) &&
        (liner === undefined || u.sheet.liner === liner) &&
        (!sameBoard || u.differences.length === 0) &&
        (!fitsOnly || u.up > 0) &&
        (!enoughOnly || isEnough(u))),
  );
  const somePromised = shown.some((u) => u.sheet.promised > 0);

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <SelectFilter label="Grade" value={grade} options={gradeOptions} onChange={setGrade} />
        <SelectFilter label="Flute" value={flute} options={fluteOptions} onChange={setFlute} />
        {linerOptions.length > 1 && (
          <SelectFilter label="Liner" value={liner} options={linerOptions} onChange={setLiner} />
        )}
      </div>
      <div className="flex flex-wrap gap-x-4">
        <CheckboxFilter label="Item's board only" checked={sameBoard} onChange={setSameBoard} />
        <CheckboxFilter label="Blank fits" checked={fitsOnly} onChange={setFitsOnly} />
        <CheckboxFilter label="Enough free stock" checked={enoughOnly} onChange={setEnoughOnly} />
      </div>
      <p className="text-muted-foreground text-xs">
        <span className="font-medium">% used</span> is the area of the blanks cut from one sheet
        over the sheet's area; the rest is trim. <span className="font-medium">Free</span> leaves
        out sheets promised to other jobs. Best use first, then sheets with too few free. Showing{" "}
        {shown.length} of {uses.length} stock sheets.
      </p>
      {shown.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {uses.length === 0
            ? "No stock board has free sheets."
            : "No stock sheet matches the filters."}
        </p>
      ) : (
        <div className="max-h-[min(20rem,38dvh)] overflow-auto rounded-lg border">
          <table className={cn("w-full text-sm", condensedTable)} aria-label={label}>
            <thead className="text-muted-foreground bg-muted/40 sticky top-0 text-xs">
              <tr className="border-b text-left">
                <th className="w-8 px-2 py-1.5" aria-label="Choose" />
                <th className="px-2 py-1.5 font-medium">Sheet</th>
                <th className="px-2 py-1.5 font-medium">Board</th>
                <th className="px-2 py-1.5 text-right font-medium">Free</th>
                {somePromised && <th className="px-2 py-1.5 text-right font-medium">Promised</th>}
                <th className="px-2 py-1.5 text-right font-medium">Up</th>
                <th className="px-2 py-1.5 text-right font-medium">% used</th>
                <th className="px-2 py-1.5 text-right font-medium">Sheets</th>
                {seeCosts && <th className="px-2 py-1.5 text-right font-medium">Cost</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((u) => {
                const s = u.sheet;
                const short = u.needed !== null && u.needed > s.free;
                const chosen = s.partId === value;
                return (
                  <tr
                    key={s.partId}
                    data-testid={`stock-sheet-${s.partNo}`}
                    className={cn(
                      "border-b last:border-b-0",
                      chosen && "bg-primary/5",
                      u.up <= 0 && "opacity-60",
                    )}
                  >
                    <td className="px-2 py-1.5">
                      <input
                        type="radio"
                        name={`${id}-sheet`}
                        className="accent-primary"
                        disabled={u.up <= 0}
                        checked={chosen}
                        aria-label={`Stock sheet ${s.partNo}`}
                        onChange={() => onChange(u)}
                      />
                    </td>
                    <td className="px-2 py-1.5 tabular">
                      <span className="font-medium whitespace-nowrap" title={s.partNo}>
                        {sheetSizeText(Math.round(s.sheetW * 16), Math.round(s.sheetL * 16))}
                      </span>
                      {s.isTrim && (
                        <Badge variant="outline" className="ml-1.5">
                          Trim $0
                        </Badge>
                      )}
                    </td>
                    <td className="px-2 py-1.5">
                      <div className="flex flex-col leading-tight">
                        <span className="whitespace-nowrap">{s.grade}</span>
                        {u.differences.length > 0 && (
                          <span
                            className="text-warning-ink inline-flex max-w-48 min-w-0 items-center gap-1 text-xs"
                            title={`Not the item's board: ${u.differences.join("; ")}`}
                          >
                            <TriangleAlertIcon className="size-3 shrink-0" />
                            <span className="truncate">
                              Not the item's board: {u.differences.join("; ")}
                            </span>
                          </span>
                        )}
                      </div>
                    </td>
                    <td
                      className={cn(
                        "px-2 py-1.5 text-right tabular",
                        short && "text-critical-ink font-medium",
                      )}
                    >
                      {qty(s.free)}
                    </td>
                    {somePromised && (
                      <td className="text-muted-foreground px-2 py-1.5 text-right tabular">
                        {s.promised > 0 ? qty(s.promised) : "—"}
                      </td>
                    )}
                    <td className="px-2 py-1.5 text-right whitespace-nowrap tabular">
                      {u.up > 0 ? `${u.up} up` : "Doesn't fit"}
                      {u.turned && (
                        <span
                          className="text-muted-foreground block text-xs"
                          title="Some blanks are turned a quarter on the sheet to fit this many"
                        >
                          turned
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-right font-medium tabular">
                      {u.up > 0 ? pct(u.usedPct) : "—"}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular">
                      {u.needed === null ? "—" : qty(u.needed)}
                    </td>
                    {seeCosts && (
                      <td className="px-2 py-1.5 text-right tabular">
                        {u.needed === null || s.unitCost <= 0
                          ? "—"
                          : formatMoney(u.needed * s.unitCost)}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** The chosen sheet in words, under the picker: what the job takes of it. */
export function ChosenStockSheet({ use }: { readonly use: StockSheetUse | undefined }) {
  if (!use) return null;
  const s = use.sheet;
  return (
    <p className="text-sm tabular" data-testid="chosen-stock-sheet">
      <span className="font-medium">
        {describePart({
          partNo: s.partNo,
          grade: s.grade,
          isTrim: s.isTrim,
          deckle16ths: Math.round(s.sheetW * 16),
          chop16ths: Math.round(s.sheetL * 16),
        })}
      </span>
      : {use.up} up{use.turned && ", turned"}
      {use.how && ` (${use.how})`}, {pct(use.usedPct)} of the sheet used, {qty(use.needed)} sheets
      {use.needed !== null && use.needed > s.free && (
        <span className="text-critical-ink">
          {" "}
          (only {qty(s.free)} free
          {s.promised > 0 && `, ${qty(s.promised)} promised to other jobs`})
        </span>
      )}
      {use.differences.length > 0 && (
        <span className="text-warning-ink"> · not the item's board</span>
      )}
    </p>
  );
}

/** Warns that the sheets entered make fewer than the job needs, and what becomes of the rest. */
export function StockShortfall({
  sheets,
  up,
  blanks,
}: {
  readonly sheets: number | undefined;
  readonly up: number;
  readonly blanks: number;
}) {
  const rest = stockShortfall(sheets ?? 0, up, blanks);
  if (!rest) return null;
  return (
    <p
      role="status"
      className="text-warning-ink flex items-start gap-2 text-sm font-medium"
      data-testid="stock-shortfall"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
      <span>
        {qty(sheets)} {sheets === 1 ? "sheet makes" : "sheets make"} {qty(rest.made)} of the{" "}
        {qty(blanks)} blanks needed: {qty(rest.short)} short.{" "}
        {rest.toOrder
          ? "The rest stays on Board to order."
          : `That is within ${RECEIPT_TOLERANCE_PCT}%, so nothing more is ordered.`}
      </span>
    </p>
  );
}
