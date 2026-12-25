import { PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";

/** At most this many pallets in one booking. */
export const MAX_PALLETS = 200;

/**
 * `quantity` as full pallets of `perPallet` and a part pallet for the rest; one pallet when the
 * spec gives no pallet quantity. 1,000 at 300 a pallet is 300, 300, 300 and 100.
 */
export const palletsFor = (quantity: number, perPallet: number): ReadonlyArray<number> => {
  if (quantity <= 0) return [];
  if (perPallet <= 0) return [quantity];
  const full = Math.min(Math.floor(quantity / perPallet), MAX_PALLETS);
  const rest = Math.round((quantity - full * perPallet) * 100) / 100;
  return [...Array.from({ length: full }, () => perPallet), ...(rest > 0 ? [rest] : [])];
};

/** One line of a pallet breakdown, as typed: so many pallets of so many each. */
export interface PalletRow {
  readonly count: string;
  readonly perPallet: string;
}

/** Pallets as lines of the same quantity: 300, 300, 300 and 100 is 3 × 300 and 1 × 100. */
export const palletRows = (pallets: ReadonlyArray<number>): ReadonlyArray<PalletRow> => {
  const rows: Array<{ count: number; perPallet: number }> = [];
  for (const quantity of pallets) {
    const last = rows.at(-1);
    if (last && last.perPallet === quantity) last.count += 1;
    else rows.push({ count: 1, perPallet: quantity });
  }
  return rows.map((r) => ({ count: String(r.count), perPallet: String(r.perPallet) }));
};

const toNumber = (text: string) => (text.trim() === "" ? 0 : Number(text));

/** A line's pallets and what is on each; null when either is missing or not a number. */
const rowValues = (row: PalletRow) => {
  const count = toNumber(row.count);
  const perPallet = toNumber(row.perPallet);
  return Number.isInteger(count) && count > 0 && Number.isFinite(perPallet) && perPallet > 0
    ? { count, perPallet }
    : null;
};

/** The pallets the lines make, one quantity a pallet; a line not filled in makes none. */
export const expandRows = (rows: ReadonlyArray<PalletRow>): ReadonlyArray<number> =>
  rows.flatMap((row) => {
    const values = rowValues(row);
    return values === null || values.count > MAX_PALLETS
      ? []
      : Array.from({ length: values.count }, () => values.perPallet);
  });

/** What goes on each pallet of a booking, and whether it adds up. */
export interface PalletSplit {
  readonly quantity: number;
  readonly perPallet: number;
  /** The breakdown as typed: number of pallets and quantity a pallet, line by line. */
  readonly rows: ReadonlyArray<PalletRow>;
  /** Each pallet's quantity, the lines expanded: what the server is sent. */
  readonly quantities: ReadonlyArray<number>;
  readonly total: number;
  /** The pallets add up to the quantity. */
  readonly balanced: boolean;
  /** Every line is filled in, there are not too many pallets, and they add up. */
  readonly valid: boolean;
  /** Why it is not valid, in words; null when it is. */
  readonly problem: string | null;
  /** Someone typed lines of their own, so they no longer follow the quantity. */
  readonly own: boolean;
  readonly setRows: (rows: ReadonlyArray<PalletRow>) => void;
  /** Back to full pallets and a part pallet for the rest, following the quantity again. */
  readonly refill: () => void;
}

/**
 * The pallet breakdown of a booking of `quantity`, given the lines someone typed (`own`, null
 * while they have typed none) and how to keep them: for a form that holds several breakdowns,
 * where {@link usePalletSplit} holds one.
 */
export const palletSplitOf = (
  quantity: number,
  perPallet: number,
  own: ReadonlyArray<PalletRow> | null,
  setOwn: (rows: ReadonlyArray<PalletRow> | null) => void,
): PalletSplit => {
  const rows = own ?? palletRows(palletsFor(quantity, perPallet));
  const quantities = expandRows(rows);
  const total = quantities.reduce((sum, q) => sum + q, 0);
  const balanced = Math.abs(total - quantity) < 0.005;
  const unfilled = rows.findIndex((row) => rowValues(row) === null);
  const problem =
    quantity <= 0
      ? "Enter the quantity."
      : rows.length === 0
        ? "Add a line for the pallets."
        : unfilled >= 0
          ? `Line ${unfilled + 1} of the pallet breakdown needs whole pallets and a quantity on each.`
          : quantities.length > MAX_PALLETS
            ? `At most ${formatInteger(MAX_PALLETS)} pallets in one booking.`
            : !balanced
              ? `The pallets add up to ${formatInteger(total)}, not ${formatInteger(quantity)}: the total pallet quantity must match the quantity booked.`
              : null;
  return {
    quantity,
    perPallet,
    rows,
    quantities,
    total,
    balanced,
    valid: problem === null,
    problem,
    own: own !== null,
    setRows: setOwn,
    refill: () => setOwn(null),
  };
};

/**
 * The pallet breakdown of a booking of `quantity`: lines of so many pallets at so many each,
 * starting from full pallets of `perPallet` and a part pallet for the rest (gap 5.6), and
 * following the quantity until someone types a line of their own.
 */
export function usePalletSplit(quantity: number, perPallet: number): PalletSplit {
  const [own, setOwn] = useState<ReadonlyArray<PalletRow> | null>(null);
  return palletSplitOf(quantity, perPallet, own, setOwn);
}

/**
 * The pallet breakdown, as the old system's Booking screen has it: a table of lines, each so
 * many pallets at so many a pallet, with its line total, and a total that must match the
 * quantity booked.
 */
export function PalletQuantities({
  split,
  autoFocus = false,
}: {
  readonly split: PalletSplit;
  /** Put the cursor in the first line when the breakdown appears (it was opened by a button). */
  readonly autoFocus?: boolean;
}) {
  const { rows, quantity, total, balanced } = split;
  const change = (index: number, field: keyof PalletRow, text: string) =>
    split.setRows(rows.map((r, i) => (i === index ? { ...r, [field]: text } : r)));
  const remaining = Math.max(0, quantity - total);
  return (
    <fieldset className="grid gap-2" data-testid="pallet-breakdown">
      <legend className="mb-2 text-sm font-medium">Pallet breakdown</legend>
      <div className="max-h-64 overflow-y-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-28">No. pallets</TableHead>
              <TableHead className="w-32">Qty per pallet</TableHead>
              <TableHead className="text-right">Line total</TableHead>
              <TableHead className="w-10">
                <span className="sr-only">Remove</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row, index) => {
              const values = rowValues(row);
              return (
                // The position is the line's place in the breakdown, so it is the key.
                <TableRow key={index}>
                  <TableCell className="py-1">
                    <Input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      step="1"
                      aria-label={`No. pallets, line ${index + 1}`}
                      autoFocus={autoFocus && index === 0}
                      className="h-8 tabular"
                      value={row.count}
                      onChange={(e) => change(index, "count", e.target.value)}
                    />
                  </TableCell>
                  <TableCell className="py-1">
                    <Input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      step="1"
                      aria-label={`Qty per pallet, line ${index + 1}`}
                      className="h-8 tabular"
                      value={row.perPallet}
                      onChange={(e) => change(index, "perPallet", e.target.value)}
                    />
                  </TableCell>
                  <TableCell className="text-right tabular">
                    {values === null ? "—" : formatInteger(values.count * values.perPallet)}
                  </TableCell>
                  <TableCell className="py-1">
                    {rows.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-7"
                        aria-label={`Remove line ${index + 1}`}
                        onClick={() => split.setRows(rows.filter((_, i) => i !== index))}
                      >
                        <XIcon />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
          <TableFooter>
            <TableRow data-testid="pallet-total">
              <TableCell className="tabular">
                {formatInteger(split.quantities.length)}{" "}
                {split.quantities.length === 1 ? "pallet" : "pallets"}
              </TableCell>
              <TableCell>Total</TableCell>
              <TableCell
                className={cn(
                  "text-right tabular",
                  balanced ? undefined : "text-critical-ink font-medium",
                )}
              >
                {formatInteger(total)} of {formatInteger(quantity)}
              </TableCell>
              <TableCell />
            </TableRow>
          </TableFooter>
        </Table>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={split.quantities.length >= MAX_PALLETS}
          onClick={() =>
            split.setRows([
              ...rows,
              { count: "1", perPallet: remaining > 0 ? String(remaining) : "" },
            ])
          }
        >
          <PlusIcon />
          Add line
        </Button>
        {split.own && (
          <Button type="button" variant="ghost" size="sm" onClick={split.refill}>
            {split.perPallet > 0 ? "Refill full pallets" : "One pallet"}
          </Button>
        )}
        {!balanced && quantity > 0 && (
          <span className="text-critical-ink ml-auto text-xs font-medium">
            {total < quantity
              ? `${formatInteger(quantity - total)} still to put on a pallet`
              : `${formatInteger(total - quantity)} more than the quantity`}
          </span>
        )}
      </div>
    </fieldset>
  );
}
