import { type BoardLot, MAX_BOARD_OVERAGE_PCT, poRefText } from "@rl-one/domain";
import { CheckIcon } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { fillsBox } from "@/lib/fills-box";
import { formatInteger, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * What issuing board to a job asks for, wherever it is done: "Issue material" on the job, and
 * processing a board decision (docs/departures.md, "Stock board is issued with an overage" and
 * "Board is tracked by the sheet, by PO").
 */

/** The overage typed, percent to two places; null when it is not 0 to 10. */
export const parseOverage = (text: string): number | null => {
  const trimmed = text.trim().replace(/%$/, "").trim();
  const value = trimmed === "" ? Number.NaN : Number(trimmed);
  return value >= 0 && value <= MAX_BOARD_OVERAGE_PCT ? Math.round(value * 100) / 100 : null;
};

/** The extra sheets: none, the company's standard, the most there may be, or a percent typed. */
export function OverageField({
  standardPct,
  text,
  overagePct,
  needed,
  required,
  fromStock = false,
  onChange,
}: {
  /** The company's standard, percent. */
  readonly standardPct: number;
  /** What is typed. */
  readonly text: string;
  /** The last percent typed that is one. */
  readonly overagePct: number;
  /** Sheets the job needs, without the extra. */
  readonly needed: number;
  /** With it. */
  readonly required: number;
  /** They are only the job's stock sheets: the rest is its own board, ordered with no extra. */
  readonly fromStock?: boolean;
  readonly onChange: (text: string) => void;
}) {
  const id = useId();
  const invalid = parseOverage(text) === null;
  const choices = [...new Set([0, standardPct, MAX_BOARD_OVERAGE_PCT])].sort((a, b) => a - b);
  return (
    <div className="grid gap-1.5">
      <span id={`${id}-label`} className="text-sm font-medium">
        Extra sheets
      </span>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset can't be laid out as a row */}
      <div
        role="group"
        aria-labelledby={`${id}-label`}
        className="flex flex-wrap items-center gap-1.5"
      >
        {choices.map((pct) => {
          const on = !invalid && pct === overagePct;
          return (
            <Button
              key={pct}
              type="button"
              variant={on ? "secondary" : "outline"}
              size="sm"
              aria-pressed={on}
              {...fillsBox}
              onClick={() => onChange(String(pct))}
            >
              {on && <CheckIcon className="size-3.5" />}
              {pct === 0 ? "None" : `${formatNumber(pct)}%`}
            </Button>
          );
        })}
        <Input
          inputMode="decimal"
          autoComplete="off"
          aria-label="Extra percent"
          aria-invalid={invalid}
          aria-describedby={`${id}-note`}
          className="h-8 w-16 tabular"
          value={text}
          onChange={(e) => onChange(e.target.value)}
        />
        <span className="text-muted-foreground text-sm">%</span>
      </div>
      <span
        id={`${id}-note`}
        role={invalid ? "alert" : undefined}
        className={cn("text-xs", invalid ? "text-critical-ink" : "text-muted-foreground")}
      >
        {invalid
          ? `Enter a percent from 0 to ${MAX_BOARD_OVERAGE_PCT}.`
          : overagePct > 0
            ? `${formatInteger(required - needed)} extra sheets on the ${formatInteger(needed)} the job needs${fromStock ? " from stock" : ""}. The standard is ${formatNumber(standardPct)}%.`
            : `No extra: issue exactly the ${formatInteger(needed)} sheets the job needs${fromStock ? " from stock" : ""}.`}
      </span>
    </div>
  );
}

/** The sheets of one board there are from one PO: free, and held for the job. */
export interface PoSheets {
  /** The PO on the load tag; null = PO unknown. */
  readonly poRef: string | null;
  readonly sheets: number;
  /** Of those, held for the job. */
  readonly held: number;
}

/** The sheets of board `partId` by PO, the oldest first as the lots come. */
export const sheetsByPo = (
  lots: ReadonlyArray<BoardLot>,
  partId: number | null,
): ReadonlyArray<PoSheets> => {
  const byPo = new Map<string | null, PoSheets>();
  for (const lot of lots) {
    if (lot.partId !== partId) continue;
    const prev = byPo.get(lot.poRef) ?? { poRef: lot.poRef, sheets: 0, held: 0 };
    byPo.set(lot.poRef, {
      poRef: lot.poRef,
      sheets: prev.sheets + lot.sheets,
      held: prev.held + (lot.worksOrderNo === null ? 0 : lot.sheets),
    });
  }
  return [...byPo.values()];
};

/**
 * The POs `quantity` sheets come from, as the server takes them: with no PO chosen, those held
 * for the job, then the oldest PO first.
 */
export const takenFrom = (
  pos: ReadonlyArray<PoSheets>,
  quantity: number,
  fromPoRef: string | null | undefined,
): ReadonlyArray<{ readonly poRef: string | null; readonly sheets: number }> => {
  let left = quantity;
  const taken = new Map<string | null, number>();
  const take = (poRef: string | null, sheets: number) => {
    const n = Math.min(left, sheets);
    if (n <= 0) return;
    left -= n;
    taken.set(poRef, (taken.get(poRef) ?? 0) + n);
  };
  if (fromPoRef !== undefined) {
    take(fromPoRef, pos.find((p) => p.poRef === fromPoRef)?.sheets ?? 0);
  } else {
    for (const p of pos) take(p.poRef, p.held);
    for (const p of pos) take(p.poRef, p.sheets - p.held);
  }
  return [...taken].map(([poRef, sheets]) => ({ poRef, sheets }));
};

/** A select value for a PO lot: the oldest first, a PO, or the PO unknown lot. */
const OLDEST_PO = "oldest";
const UNKNOWN_PO = "unknown";
export const poValue = (poRef: string | null | undefined) =>
  poRef === undefined ? OLDEST_PO : poRef === null ? UNKNOWN_PO : poRef;

/** Which PO the sheets come from: the oldest first unless one is chosen from the load tag. */
export function PoLotSelect({
  pos,
  value,
  onChange,
  label,
}: {
  readonly pos: ReadonlyArray<PoSheets>;
  /** Undefined takes the job's held sheets, then the oldest PO first; null is the PO unknown lot. */
  readonly value: string | null | undefined;
  readonly onChange: (fromPoRef: string | null | undefined) => void;
  readonly label: string;
}) {
  return (
    <Select
      value={poValue(value)}
      onValueChange={(v) => onChange(v === OLDEST_PO ? undefined : v === UNKNOWN_PO ? null : v)}
    >
      <SelectTrigger size="sm" className="h-7 w-auto text-xs" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={OLDEST_PO}>
          Oldest PO first ({poRefText(pos[0]?.poRef ?? null)})
        </SelectItem>
        {pos.map((p) => (
          <SelectItem key={poValue(p.poRef)} value={poValue(p.poRef)}>
            {poRefText(p.poRef)} · {formatNumber(p.sheets)}
            {p.held > 0 ? " (held for this job)" : ""}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
