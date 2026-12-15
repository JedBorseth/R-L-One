import type { CallOff, IsoDate } from "@rl-one/domain";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatNumber } from "@/lib/format";

/** One instalment as it is being typed. */
export interface CallOffRow {
  readonly key: number;
  readonly id: number | undefined;
  readonly dueOn: string;
  readonly quantity: string;
  readonly reference: string;
  /** Despatched against an existing instalment: its quantity cannot go below this. */
  readonly despatchedQty: number;
}

export const callOffRows = (callOffs: ReadonlyArray<CallOff>): ReadonlyArray<CallOffRow> =>
  callOffs.map((c, i) => ({
    key: i,
    id: c.id,
    dueOn: c.dueOn,
    quantity: String(c.quantity),
    reference: c.reference,
    despatchedQty: c.despatchedQty,
  }));

export const emptyCallOff = (key: number): CallOffRow => ({
  key,
  id: undefined,
  dueOn: "",
  quantity: "",
  reference: "",
  despatchedQty: 0,
});

export const callOffInput = (row: CallOffRow) => ({
  dueOn: row.dueOn as IsoDate,
  quantity: Number(row.quantity),
  reference: row.reference.trim(),
});

export const callOffTotal = (rows: ReadonlyArray<CallOffRow>) =>
  rows.reduce((sum, r) => sum + (Number(r.quantity) || 0), 0);

/** The first problem with the rows, or null when they can be saved. */
export function callOffProblem(
  rows: ReadonlyArray<CallOffRow>,
  lineQuantity: number,
): string | null {
  for (const [i, row] of rows.entries()) {
    const n = i + 1;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.dueOn)) return `Pick a due date for call-off ${n}`;
    const qty = Number(row.quantity);
    if (row.quantity === "" || !Number.isFinite(qty) || qty <= 0) {
      return `Enter a quantity for call-off ${n}`;
    }
    if (qty < row.despatchedQty) {
      return `Call-off ${n} has ${formatNumber(row.despatchedQty)} despatched; it can't be less`;
    }
  }
  const total = callOffTotal(rows);
  if (total > lineQuantity) {
    return `The call-offs add up to ${formatNumber(total)}, more than the ${formatNumber(lineQuantity)} ordered`;
  }
  return null;
}

/** A line's instalments: due date, quantity and the customer's reference. */
export function CallOffRows({
  rows,
  onChange,
}: {
  readonly rows: ReadonlyArray<CallOffRow>;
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
          <Input
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            aria-label={`Quantity, call-off ${i + 1}`}
            value={row.quantity}
            onChange={(e) => update(row.key, { quantity: e.target.value })}
            className="tabular text-right"
          />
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
            title={row.despatchedQty > 0 ? "Despatched against: can't be removed" : undefined}
            onClick={() => onChange(rows.filter((r) => r.key !== row.key))}
          >
            <Trash2Icon />
          </Button>
        </div>
      ))}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            onChange([...rows, emptyCallOff(Math.max(-1, ...rows.map((r) => r.key)) + 1)])
          }
        >
          <PlusIcon />
          Add instalment
        </Button>
      </div>
    </>
  );
}
