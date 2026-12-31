import type { CallOff, IsoDate } from "@rl-one/domain";
import { CalendarPlusIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { addDays, formatNumber } from "@/lib/format";
import { parseWholeQuantity } from "@/lib/quantity";

/** One instalment as it is being typed. */
export interface CallOffRow {
  readonly key: number;
  readonly id: number | undefined;
  readonly dueOn: string;
  readonly quantity: string;
  readonly reference: string;
  /** Despatched against an existing instalment: its quantity can't be lowered below this. */
  readonly despatchedQty: number;
  /** Its quantity as saved; 0 for a new one. One that shipped over it may stay as it is. */
  readonly savedQty: number;
}

export const callOffRows = (callOffs: ReadonlyArray<CallOff>): ReadonlyArray<CallOffRow> =>
  callOffs.map((c, i) => ({
    key: i,
    id: c.id,
    dueOn: c.dueOn,
    quantity: String(c.quantity),
    reference: c.reference,
    despatchedQty: c.despatchedQty,
    savedQty: c.quantity,
  }));

export const emptyCallOff = (key: number): CallOffRow => ({
  key,
  id: undefined,
  dueOn: "",
  quantity: "",
  reference: "",
  despatchedQty: 0,
  savedQty: 0,
});

/** The quantity typed; null when it is no whole number. */
const quantityOf = (row: CallOffRow) => parseWholeQuantity(row.quantity);

export const callOffInput = (row: CallOffRow) => ({
  dueOn: row.dueOn as IsoDate,
  quantity: quantityOf(row) ?? 0,
  reference: row.reference.trim(),
});

export const callOffTotal = (rows: ReadonlyArray<CallOffRow>) =>
  rows.reduce((sum, r) => sum + (quantityOf(r) ?? 0), 0);

/**
 * What `rows` cover of the line: each one's quantity, or what shipped against it when that is
 * more. The rest is still to be called off.
 */
export const callOffCovered = (rows: ReadonlyArray<CallOffRow>) =>
  rows.reduce((sum, r) => sum + Math.max(quantityOf(r) ?? 0, r.despatchedQty), 0);

/** The most instalments a line takes (`SetCallOffsInput`). */
const MAX_INSTALMENTS = 200;

export const callOffSteps = ["week", "fortnight", "month"] as const;
export type CallOffStep = (typeof callOffSteps)[number];
const STEP_LABELS: Record<CallOffStep, string> = {
  week: "week",
  fortnight: "2 weeks",
  month: "month",
};

const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

/** `from` moved on `n` steps; the 31st of a shorter month is its last day. */
export const stepDate = (from: string, step: CallOffStep, n: number): string => {
  if (step !== "month") return addDays(from, n * (step === "week" ? 7 : 14));
  const [year, month, day] = from.split("-").map(Number) as [number, number, number];
  const last = new Date(Date.UTC(year, month + n, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + n, Math.min(day, last))).toISOString().slice(0, 10);
};

/** A row nobody has typed in. */
const isBlank = (row: CallOffRow) =>
  row.id === undefined && row.dueOn === "" && row.quantity === "" && row.reference === "";

const nextKey = (rows: ReadonlyArray<CallOffRow>) => Math.max(-1, ...rows.map((r) => r.key)) + 1;

/** The next instalment, started from the last: as many again, a week later. */
export const nextCallOff = (rows: ReadonlyArray<CallOffRow>, left: number | null): CallOffRow => {
  const row = emptyCallOff(nextKey(rows));
  const last = rows.at(-1);
  if (last === undefined) return row;
  const quantity = quantityOf(last);
  return {
    ...row,
    dueOn: isDate(last.dueOn) ? addDays(last.dueOn, 7) : "",
    quantity:
      quantity === null || left === 0
        ? ""
        : String(left === null ? quantity : Math.min(quantity, left)),
  };
};

/**
 * `rows` with an instalment of `each` every `step` from `from`, until `left` is called off: the
 * last takes what is left. Rows nobody typed in go.
 */
export const filledCallOffs = (
  rows: ReadonlyArray<CallOffRow>,
  fill: { readonly each: number; readonly step: CallOffStep; readonly from: string },
  left: number,
): ReadonlyArray<CallOffRow> => {
  const kept = rows.filter((r) => !isBlank(r));
  const key = nextKey(rows);
  const added: Array<CallOffRow> = [];
  for (let to = left; to > 0 && kept.length + added.length < MAX_INSTALMENTS; to -= fill.each) {
    added.push({
      ...emptyCallOff(key + added.length),
      dueOn: stepDate(fill.from, fill.step, added.length),
      quantity: String(Math.min(fill.each, to)),
    });
  }
  return [...kept, ...added];
};

/** The first problem with the rows, or null when they can be saved. */
export function callOffProblem(
  rows: ReadonlyArray<CallOffRow>,
  lineQuantity: number,
): string | null {
  for (const [i, row] of rows.entries()) {
    const n = i + 1;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.dueOn)) return `Pick a due date for call-off ${n}`;
    const qty = quantityOf(row);
    if (qty === null) {
      return row.quantity.trim() === ""
        ? `Enter a quantity for call-off ${n}`
        : `Call-off ${n}: enter a whole quantity, like 2500`;
    }
    if (qty < row.despatchedQty && qty < row.savedQty) {
      return `Call-off ${n} has ${formatNumber(row.despatchedQty)} shipped; it can't be less`;
    }
  }
  const total = callOffTotal(rows);
  if (total > lineQuantity) {
    return `The call-offs add up to ${formatNumber(total)}, more than the ${formatNumber(lineQuantity)} ordered`;
  }
  return null;
}

/** "[1,000] every [week] from [date]": instalments for all that is left to call off, in one go. */
function FillInstalments({
  rows,
  left,
  onChange,
}: {
  readonly rows: ReadonlyArray<CallOffRow>;
  readonly left: number;
  readonly onChange: (rows: ReadonlyArray<CallOffRow>) => void;
}) {
  const [each, setEach] = useState("");
  const [step, setStep] = useState<CallOffStep>("week");
  const [from, setFrom] = useState("");
  const quantity = parseWholeQuantity(each);
  const ready = quantity !== null && quantity > 0 && isDate(from);
  const filled = ready ? filledCallOffs(rows, { each: quantity, step, from }, left) : null;
  const count = filled === null ? 0 : filled.length - rows.filter((r) => !isBlank(r)).length;
  return (
    <fieldset className="bg-muted/40 flex flex-wrap items-center gap-2 rounded-lg p-2 text-sm">
      <legend className="sr-only">Fill in instalments</legend>
      <Input
        reads="quantity"
        inputMode="numeric"
        autoComplete="off"
        aria-label="Quantity of each instalment"
        placeholder="Quantity"
        className="tabular h-8 w-24 text-right"
        value={each}
        onChange={(e) => setEach(e.target.value)}
      />
      every
      <Select value={step} onValueChange={(value) => setStep(value as CallOffStep)}>
        <SelectTrigger size="sm" className="h-8 w-28" aria-label="How often">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {callOffSteps.map((s) => (
            <SelectItem key={s} value={s}>
              {STEP_LABELS[s]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      from
      <Input
        type="date"
        aria-label="First instalment's due date"
        className="h-8 w-38"
        value={from}
        onChange={(e) => setFrom(e.target.value)}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={filled === null}
        onClick={() => {
          if (filled === null) return;
          onChange(filled);
          setEach("");
          setFrom("");
        }}
      >
        <CalendarPlusIcon />
        {count > 0 ? `Fill in ${count}` : "Fill in"}
      </Button>
    </fieldset>
  );
}

/** A line's instalments: due date, quantity and the customer's reference. */
export function CallOffRows({
  rows,
  left,
  onChange,
}: {
  readonly rows: ReadonlyArray<CallOffRow>;
  /** Of the line, what the rows leave to call off; null while its quantity isn't known. */
  readonly left: number | null;
  readonly onChange: (rows: ReadonlyArray<CallOffRow>) => void;
}) {
  const update = (key: number, patch: Partial<CallOffRow>) =>
    onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return (
    <>
      {rows.length > 0 && (
        <div className="text-muted-foreground grid grid-cols-[9.5rem_1fr_1fr_2.25rem] gap-2 text-xs">
          <span>Due</span>
          <span>Quantity</span>
          <span>Customer reference</span>
          <span />
        </div>
      )}
      {rows.map((row, i) => (
        <div key={row.key} className="grid grid-cols-[9.5rem_1fr_1fr_2.25rem] items-start gap-2">
          <Input
            type="date"
            aria-label={`Due date, call-off ${i + 1}`}
            value={row.dueOn}
            onChange={(e) => update(row.key, { dueOn: e.target.value })}
          />
          <div className="grid gap-0.5">
            <Input
              reads="quantity"
              inputMode="numeric"
              autoComplete="off"
              aria-label={`Quantity, call-off ${i + 1}`}
              value={row.quantity}
              onChange={(e) => update(row.key, { quantity: e.target.value })}
              className="tabular text-right"
            />
            {row.despatchedQty > 0 && (
              <span className="text-muted-foreground tabular text-right text-xs">
                {formatNumber(row.despatchedQty)} shipped
              </span>
            )}
          </div>
          <Input
            aria-label={`Reference, call-off ${i + 1}`}
            value={row.reference}
            maxLength={40}
            onChange={(e) => update(row.key, { reference: e.target.value })}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="text-muted-foreground size-9"
            aria-label={`Remove call-off ${i + 1}`}
            disabled={row.despatchedQty > 0}
            title={row.despatchedQty > 0 ? "Shipped against: can't be removed" : undefined}
            onClick={() => onChange(rows.filter((r) => r.key !== row.key))}
          >
            <Trash2Icon />
          </Button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...rows, nextCallOff(rows, left)])}
        >
          <PlusIcon />
          Add instalment
        </Button>
        {left !== null && left > 0 && (
          <FillInstalments rows={rows} left={left} onChange={onChange} />
        )}
      </div>
    </>
  );
}
