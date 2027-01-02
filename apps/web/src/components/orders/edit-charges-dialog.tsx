import type { SalesOrder } from "@rl-one/domain";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { FormDialog } from "@/components/customers/record-dialogs";
import { DialogButtons, submits } from "@/components/dialog-parts";
import { palletsOfLines, RateCardFreight } from "@/components/freight/rate-card-freight";
import { ChargeTypeSelect } from "@/components/orders/charge-type-select";
import { billableLines } from "@/components/orders/order-figures";
import type { OrderDialogProps } from "@/components/orders/parts";
import { PriceInput } from "@/components/price-input";
import { Refusal } from "@/components/refusal";
import { stockErrors } from "@/components/stock/rpc-errors";
import { TickLabel } from "@/components/tick-box";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { describeExit } from "@/lib/errors";
import { formatMoneyIn } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { useSave } from "@/lib/use-save";
import { salesOrdersKey, setOrderChargesAtom } from "@/rpc/orders";

interface ChargeRow {
  readonly key: number;
  readonly chargeType: string;
  readonly description: string;
  readonly value: string;
  readonly recurring: boolean;
}

/**
 * Correct or add an order's extra charges (plates, dies, pallets, freight) without adding a
 * line. Charges already invoiced once stay as they are; the rest are replaced by what is
 * saved here and bill with the order's next despatch ("Once") or every despatch. With no
 * line left to despatch, a charge would never be invoiced: the waiting ones can only be
 * removed, and a new one goes on a manual invoice.
 */
export const EditChargesDialog = ({ order, ...dialog }: OrderDialogProps) => (
  <FormDialog
    {...dialog}
    className="sm:max-w-3xl"
    title={<>Charges on order {order.orderNo}</>}
    hint="Billed on the order's invoices: once, with the next shipment, or with every shipment."
  >
    {(close) => <ChargesForm order={order} onDone={close} />}
  </FormDialog>
);

let nextKey = 0;

function ChargesForm({
  order,
  onDone,
}: {
  readonly order: SalesOrder;
  readonly onDone: () => void;
}) {
  const save = useSave(setOrderChargesAtom, [salesOrdersKey], (exit) =>
    describeExit(exit, stockErrors),
  );
  const invoiced = order.charges.filter((c) => c.invoiced);
  const waiting = order.charges.filter((c) => !c.invoiced);
  // What the form starts from: the save is refused if these change meanwhile (a despatch
  // invoices one), so a charge is never billed twice.
  const [basedOn] = useState(() => waiting.map((c) => c.id));
  const billable = billableLines(order).length > 0;
  const [rows, setRows] = useState<ReadonlyArray<ChargeRow>>(() =>
    waiting.map((c) => ({
      key: nextKey++,
      chargeType: c.chargeType ?? "",
      description: c.description,
      value: c.value === null ? "" : String(c.value),
      recurring: c.recurring,
    })),
  );
  const add = (charge: Partial<ChargeRow>) =>
    setRows((current) => [
      ...current,
      { key: nextKey++, chargeType: "", description: "", value: "", recurring: false, ...charge },
    ]);
  const update = (key: number, change: Partial<ChargeRow>) =>
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...change } : r)));

  const submit = async () => {
    const charges = [];
    for (const [i, row] of rows.entries()) {
      const description = row.description.trim();
      const value = Number(row.value);
      if (description === "" && row.value.trim() === "") continue;
      if (description === "") return save.refuse(`Charge ${i + 1} needs a description.`);
      if (row.value.trim() === "" || !Number.isFinite(value)) {
        return save.refuse(`Enter the value of "${description}".`);
      }
      charges.push({
        description,
        value,
        recurring: row.recurring,
        ...(row.chargeType ? { chargeType: row.chargeType } : {}),
      });
    }
    if (!(await save.run({ orderNo: order.orderNo, charges, basedOn }))) return;
    toast.success(`Charges on order ${order.orderNo} saved`);
    onDone();
  };

  return (
    <form noValidate className="grid gap-4" onSubmit={submits(submit)}>
      {invoiced.length > 0 && (
        <div className="grid gap-1.5">
          <p className="text-muted-foreground text-xs font-medium">
            Already invoiced (correct these with a credit note)
          </p>
          <ul className="bg-muted/40 divide-y rounded-lg border text-sm">
            {invoiced.map((c) => (
              <li key={c.id} className="flex items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1 truncate">{c.description}</span>
                <span className="tabular">{formatMoneyIn(c.value, order)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid gap-2">
        {!billable && (
          <p className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">
            No line on this order is left to ship, so a charge added here would never be invoiced.
            Put a new charge on a manual invoice instead.
          </p>
        )}
        {rows.length === 0 && (
          <p className="text-muted-foreground text-sm">No charges waiting to be invoiced.</p>
        )}
        {rows.map((row, i) => (
          <div key={row.key} className="flex flex-wrap items-center gap-2">
            <ChargeTypeSelect
              charge={row}
              label={`Charge ${i + 1} type`}
              disabled={!billable}
              onChange={(change) => update(row.key, change)}
            />
            <Input
              aria-label={`Charge ${i + 1} description`}
              placeholder="e.g. Print plates"
              value={row.description}
              disabled={!billable}
              onChange={(e) => update(row.key, { description: e.target.value })}
              className="min-w-40 flex-1"
            />
            <PriceInput
              twin={cadTwin(order)}
              decimals={2}
              aria-label={`Charge ${i + 1} value`}
              type="number"
              inputMode="decimal"
              step="0.01"
              placeholder="0.00"
              value={row.value}
              disabled={!billable}
              onChange={(e) => update(row.key, { value: e.target.value })}
              className="w-28 text-right tabular"
            />
            <TickLabel
              className="text-sm whitespace-nowrap"
              aria-label={`Charge ${i + 1} every shipment`}
              checked={row.recurring}
              disabled={!billable}
              onChange={(recurring) => update(row.key, { recurring })}
            >
              Every shipment
            </TickLabel>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`Remove charge ${i + 1}`}
              onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
            >
              <Trash2Icon />
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" disabled={!billable} onClick={() => add({})}>
            <PlusIcon />
            Add charge
          </Button>
          {billable && (
            <RateCardFreight
              customerCode={order.customerCode}
              deliveryAddressId={order.deliveryAddressId}
              pallets={palletsOfLines(order.lines.filter((l) => l.status === "open"))}
              currencyCode={order.currencyCode}
              exchangeRate={order.exchangeRate}
              onAdd={add}
            />
          )}
        </div>
      </div>

      <Refusal message={save.error} />

      <DialogButtons onCancel={onDone} locked={save.busy} save="Save charges" busy={save.busy} />
    </form>
  );
}
