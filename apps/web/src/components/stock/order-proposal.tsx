import { IsoDate } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type ComponentProps, type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { condensedTable } from "@/components/data-table/condensed";
import { type SortValue, useSortedRows } from "@/components/data-table/sort-heading";
import { Labelled } from "@/components/field-box";
import { Section } from "@/components/page";
import { PriceInput } from "@/components/price-input";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { useSupplierCurrency } from "@/lib/cad-rates";
import { useReportEditing } from "@/lib/editing";
import { useHoldLiveUpdates } from "@/lib/live-updates";
import { cadTwin } from "@/lib/price-twin";
import { useSave } from "@/lib/use-save";
import { cn } from "@/lib/utils";

/** What Ink to order and Pallets to order are made of: what to buy of one supplier, as one PO. */

export interface OrderColumn<L> {
  readonly name: string;
  /** What its heading sorts by; without it the column is narrow, its name only read out. */
  readonly by?: (line: L) => SortValue;
  readonly cell: (line: L) => ReactNode;
  readonly right?: boolean;
  /** The screen width it takes to show it. */
  readonly from?: "sm" | "md" | "lg" | "2xl";
  /** At the table's right edge. */
  readonly last?: boolean;
  readonly head?: string;
  readonly className?: string | ((line: L) => string | false);
  readonly shown?: boolean;
}

const FROM = {
  sm: "hidden sm:table-cell",
  md: "hidden md:table-cell",
  lg: "hidden lg:table-cell",
  "2xl": "hidden 2xl:table-cell",
};

export function OrderTable<L extends { readonly partId: number }>({
  label,
  lines,
  columns,
}: {
  readonly label: string;
  readonly lines: ReadonlyArray<L>;
  readonly columns: ReadonlyArray<OrderColumn<L>>;
}) {
  const sort = useSortedRows(
    lines,
    Object.fromEntries(columns.flatMap(({ name, by }) => (by ? [[name, by]] : []))),
  );
  const shown = columns.filter((c) => c.shown !== false);
  const place = ({ by, last, from, right }: OrderColumn<L>) =>
    cn("py-2", by && !last && "pr-3", right && "text-right", from && FROM[from]);
  return (
    <table className={cn("w-full text-sm", condensedTable)} aria-label={label}>
      <thead className="text-muted-foreground border-b text-xs">
        <tr>
          {shown.map((c) =>
            c.by ? (
              <th
                key={c.name}
                className={cn(place(c), !c.right && "text-left", "font-medium", c.head)}
                {...sort.th(c.name, c.right)}
              />
            ) : (
              <th key={c.name} className="w-8 py-2" aria-label={c.name} />
            ),
          )}
        </tr>
      </thead>
      <tbody className="tabular">
        {sort.rows.map((line) => (
          <tr key={line.partId} className="border-b last:border-0">
            {shown.map((c) => (
              <td
                key={c.name}
                className={cn(
                  place(c),
                  typeof c.className === "function" ? c.className(line) : c.className,
                )}
              >
                {c.cell(line)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

interface Proposed {
  readonly partId: number;
  readonly quantity: number;
  readonly price: number | null;
}

interface OrderPayload {
  readonly supplierCode: string;
  readonly lines: ReadonlyArray<{
    readonly partId: number;
    readonly quantity: number;
    readonly price?: number;
  }>;
  readonly dueOn?: IsoDate;
}

const toIsoDate = Schema.decodeUnknownSync(IsoDate);

/**
 * What the buyer changes of what is proposed, and the PO raised from it. `Typed` is a quantity as
 * they typed it. Live updates wait while anything is changed.
 */
export function useOrder<L extends Proposed, Typed>({
  raise,
  keys,
  supplierCode,
  nameOf,
  quantityFrom,
  words,
  more,
}: {
  readonly raise: Parameters<typeof useSave<OrderPayload, { readonly poNo: number }, unknown>>[0];
  readonly keys: ReadonlyArray<unknown>;
  /** "" until one is picked. */
  readonly supplierCode: string;
  readonly nameOf: (line: L) => string;
  /** The quantity typed; NaN when it is not one. */
  readonly quantityFrom: (line: L, typed: Typed) => number;
  readonly words: {
    readonly quantity: string;
    readonly price: string;
    readonly raised: (poNo: number) => string;
  };
  /** What else can be changed. */
  readonly more?: { readonly changed: boolean; readonly reset: () => void };
}) {
  const navigate = useNavigate();
  const { run, busy, error, refuse } = useSave(raise, keys);
  const [skipped, setSkipped] = useState<ReadonlySet<number>>(new Set());
  const [quantities, setQuantities] = useState<Readonly<Record<number, Typed>>>({});
  const [prices, setPrices] = useState<Readonly<Record<number, string>>>({});
  const [dueOn, setDueOn] = useState("");
  const currency = useSupplierCurrency(supplierCode);
  const dirty =
    skipped.size > 0 ||
    Object.keys(quantities).length > 0 ||
    Object.keys(prices).length > 0 ||
    dueOn !== "" ||
    more?.changed === true;
  useHoldLiveUpdates(dirty);
  useReportEditing(dirty);

  const quantityOf = (l: L) => {
    const typed = quantities[l.partId];
    return typed === undefined ? l.quantity : quantityFrom(l, typed);
  };
  const priceOf = (l: L) => {
    const typed = prices[l.partId]?.trim();
    if (!typed) return undefined;
    const n = Number(typed.replace(/[$,]/g, ""));
    return Number.isFinite(n) && n >= 0 ? n : Number.NaN;
  };
  const chosenOf = (lines: ReadonlyArray<L>) => lines.filter((l) => !skipped.has(l.partId));
  const reset = () => {
    setSkipped(new Set());
    setQuantities({});
    setPrices({});
    setDueOn("");
    more?.reset();
  };

  const submit = async (proposed: ReadonlyArray<L>) => {
    const lines = [];
    for (const l of chosenOf(proposed)) {
      const quantity = quantityOf(l);
      const price = priceOf(l);
      if (Number.isNaN(quantity)) return refuse(`${words.quantity} for ${nameOf(l)}`);
      if (Number.isNaN(price)) {
        return refuse(`${words.price} ${nameOf(l)}, or leave it blank for the price on file`);
      }
      lines.push({ partId: l.partId, quantity, ...(price === undefined ? {} : { price }) });
    }
    const raised = await run({
      supplierCode,
      lines,
      ...(dueOn ? { dueOn: toIsoDate(dueOn) } : {}),
    });
    if (!raised) return;
    const { poNo } = raised.value;
    toast.success(words.raised(poNo));
    reset();
    void navigate({ to: "/purchasing/$poNo", params: { poNo: String(poNo) } });
  };

  const tickColumn: OrderColumn<L> = {
    name: "Order",
    cell: (l) => (
      <Checkbox
        aria-label={`Order ${nameOf(l)}`}
        checked={!skipped.has(l.partId)}
        onCheckedChange={(on) =>
          setSkipped(
            (prev) =>
              new Set(
                on === true ? [...prev].filter((id) => id !== l.partId) : [...prev, l.partId],
              ),
          )
        }
      />
    ),
  };
  const priceColumn = (name: string, width: string): OrderColumn<L> => ({
    name,
    right: true,
    by: (l) => l.price,
    cell: (l) => (
      <PriceInput
        twin={cadTwin(currency)}
        aria-label={`${name} of ${nameOf(l)}`}
        className={cn("ml-auto h-8 text-right", width)}
        inputMode="decimal"
        placeholder={l.price === null ? "No price" : l.price.toFixed(2)}
        value={prices[l.partId] ?? ""}
        onChange={(e) => setPrices((prev) => ({ ...prev, [l.partId]: e.target.value }))}
      />
    ),
  });

  return {
    quantities,
    typeQuantity: (l: L, typed: Typed) => setQuantities((prev) => ({ ...prev, [l.partId]: typed })),
    quantityOf,
    tickColumn,
    priceColumn,
    dueOn,
    setDueOn,
    dirty,
    reset,
    submit,
    error,
    canSubmit: (lines: ReadonlyArray<L>) =>
      !busy && supplierCode !== "" && chosenOf(lines).length > 0,
  };
}

/** One supplier's proposal: its lines, then, for staff who may raise it, the due date and buttons. */
export function ProposedOrder<L extends Proposed>({
  order,
  mayRaise,
  back,
  save,
  above,
  note,
  fields,
  title,
  description,
  ...table
}: {
  readonly order: Pick<
    ReturnType<typeof useOrder<L, never>>,
    "dueOn" | "setDueOn" | "dirty" | "reset" | "submit" | "error" | "canSubmit"
  >;
  readonly mayRaise: boolean;
  /** What the button that undoes every change says. */
  readonly back: string;
  readonly save: string;
  readonly above?: ReactNode;
  readonly note?: ReactNode;
  readonly fields?: ReactNode;
  readonly title: string;
  readonly description: string;
} & ComponentProps<typeof OrderTable<L>>) {
  const due = useId();
  return (
    <Section title={title} description={description}>
      <div className="grid gap-4">
        {above}
        <OrderTable {...table} />
        {note}
        {mayRaise && (
          <div className="flex flex-wrap items-end gap-3">
            {fields}
            <Labelled tight id={due} label="Due">
              <Input
                id={due}
                type="date"
                className="h-8 w-40"
                value={order.dueOn}
                onChange={(e) => order.setDueOn(e.target.value)}
              />
            </Labelled>
            {order.dirty && (
              <Button variant="ghost" size="sm" onClick={order.reset}>
                {back}
              </Button>
            )}
            <Button
              size="sm"
              className="ml-auto"
              disabled={!order.canSubmit(table.lines)}
              onClick={() => void order.submit(table.lines)}
            >
              {save}
            </Button>
          </div>
        )}
        <Refusal message={order.error} />
      </div>
    </Section>
  );
}
