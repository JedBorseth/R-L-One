import { PackagePlusIcon } from "lucide-react";
import { EmptyMessage } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { formatMoneyIn } from "@/lib/format";
import { ChargesEditor } from "./charges-editor";
import { ItemPicker } from "./item-picker";
import { LineCard } from "./line-card";
import type { EntryLines } from "./use-entry-lines";

/** The lines, charges, totals and save button both order entry screens share. */
export function LinesEditor({
  entry,
  customerCode,
  currencyCode = "CAD",
  orderNo,
  deliveryAddressId,
  orderDate,
  firstNumber = 1,
  taken = [],
  blocked,
  pending,
  saveLabel,
  onCancel,
}: {
  readonly entry: EntryLines;
  readonly customerCode: string;
  /** The currency the order is in: the order's, else the customer's (docs/sales.md). */
  readonly currencyCode?: string;
  /** The saved order lines are added to: priced in its currency at its rate. */
  readonly orderNo?: number;
  readonly deliveryAddressId: number | null;
  readonly orderDate: string;
  /** The number the first new line will take. */
  readonly firstNumber?: number;
  /** Part numbers already on the saved order. */
  readonly taken?: ReadonlyArray<string>;
  /** Why nothing can be saved for this customer, if so. */
  readonly blocked?: string | null;
  readonly pending: boolean;
  readonly saveLabel: string;
  readonly onCancel: () => void;
}) {
  const used = new Set([...taken, ...entry.lines.map((l) => l.item.partNo)]);
  const count = entry.lines.length;
  const picker = (
    <ItemPicker customerCode={customerCode} taken={used} onPick={(item) => entry.add(item)} />
  );
  return (
    <>
      <section aria-label="Lines" className="grid gap-3">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold">Lines</h2>
            <p className="text-muted-foreground text-[13px]">
              Each line has its own job, due date, deliveries and invoices.
            </p>
          </div>
          {count > 0 && picker}
        </div>
        {count === 0 ? (
          <div className="bg-card shadow-card rounded-xl">
            <EmptyMessage
              icon={PackagePlusIcon}
              title="No lines yet"
              description="Add a line for each approved or live item the customer is ordering."
              action={picker}
            />
          </div>
        ) : (
          entry.lines.map((line, i) => (
            <LineCard
              key={line.key}
              line={line}
              number={firstNumber + i}
              customerCode={customerCode}
              {...(orderNo === undefined ? {} : { orderNo })}
              deliveryAddressId={deliveryAddressId}
              orderDate={orderDate}
              problem={entry.problemOf(line)}
              onChange={entry.update}
              onRemove={entry.remove}
              onPriced={entry.priced}
            />
          ))
        )}
      </section>

      <ChargesEditor entry={entry} />

      <div className="bg-card/95 shadow-card sticky bottom-4 z-10 grid gap-3 rounded-xl border px-5 py-3.5 backdrop-blur">
        {(entry.error ?? blocked) && (
          <p role="alert" className="text-destructive text-sm">
            {entry.error ?? blocked}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <Total
              label={`${count} line${count === 1 ? "" : "s"}`}
              value={entry.goods}
              currencyCode={currencyCode}
            />
            {entry.chargesValue !== 0 && (
              <Total label="Charges" value={entry.chargesValue} currencyCode={currencyCode} />
            )}
            <Total
              label="Total before tax"
              value={entry.goods + entry.chargesValue}
              currencyCode={currencyCode}
              strong
            />
          </dl>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={pending || entry.pricing || count === 0 || Boolean(blocked)}
            >
              {pending ? "Saving…" : saveLabel}
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}

function Total({
  label,
  value,
  currencyCode,
  strong = false,
}: {
  readonly label: string;
  readonly value: number;
  readonly currencyCode: string;
  readonly strong?: boolean;
}) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={strong ? "font-semibold tabular" : "tabular"}>
        {formatMoneyIn(value, currencyCode)}
      </dd>
    </div>
  );
}
