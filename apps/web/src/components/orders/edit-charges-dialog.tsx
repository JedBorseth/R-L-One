import { useAtomSet } from "@effect/atom-react";
import type { SalesOrder } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { AlertCircleIcon, Loader2Icon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { palletsOfLines, RateCardFreight } from "@/components/freight/rate-card-freight";
import { ChargeTypeSelect } from "@/components/orders/charge-type-select";
import { PriceInput } from "@/components/price-input";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoneyIn } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { salesOrdersKey, setOrderChargesAtom } from "@/rpc/orders";

interface ChargeRow {
  readonly key: number;
  chargeType: string;
  description: string;
  value: string;
  recurring: boolean;
}

/**
 * Whether a despatch can still bill the order's charges: they go on despatch invoices, so the
 * order needs a line still open that is not make-only.
 */
export const chargesBillable = (order: SalesOrder) =>
  order.lines.some((l) => l.status === "open" && l.orderType !== "works_only");

/**
 * Correct or add an order's extra charges (plates, dies, pallets, freight) without adding a
 * line. Charges already invoiced once stay as they are; the rest are replaced by what is
 * saved here and bill with the order's next despatch ("Once") or every despatch. With no
 * line left to despatch, a charge would never be invoiced: the waiting ones can only be
 * removed, and a new one goes on a manual invoice.
 */
export function EditChargesDialog({
  order,
  open,
  onOpenChange,
}: {
  readonly order: SalesOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Charges on order {order.orderNo}</DialogTitle>
          <DialogDescription>
            Billed on the order's invoices: once, with the next shipment, or with every shipment.
          </DialogDescription>
        </DialogHeader>
        {open && <ChargesForm order={order} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

let nextKey = 0;

function ChargesForm({
  order,
  onDone,
}: {
  readonly order: SalesOrder;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(setOrderChargesAtom, { mode: "promiseExit" });
  const invoiced = order.charges.filter((c) => c.invoiced);
  // What the form starts from: the save is refused if these change meanwhile (a despatch
  // invoices one), so a charge is never billed twice.
  const [basedOn] = useState(() => order.charges.filter((c) => !c.invoiced).map((c) => c.id));
  const billable = chargesBillable(order);
  const [rows, setRows] = useState<Array<ChargeRow>>(() =>
    order.charges
      .filter((c) => !c.invoiced)
      .map((c) => ({
        key: nextKey++,
        chargeType: c.chargeType ?? "",
        description: c.description,
        value: c.value === null ? "" : String(c.value),
        recurring: c.recurring,
      })),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const update = (key: number, change: Partial<ChargeRow>) =>
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...change } : r)));

  const submit = async () => {
    setError(null);
    const charges = [];
    for (const [i, row] of rows.entries()) {
      const description = row.description.trim();
      const value = Number(row.value);
      if (description === "" && row.value.trim() === "") continue;
      if (description === "") {
        setError(`Charge ${i + 1} needs a description.`);
        return;
      }
      if (row.value.trim() === "" || !Number.isFinite(value)) {
        setError(`Enter the value of "${description}".`);
        return;
      }
      charges.push({
        description,
        value,
        recurring: row.recurring,
        ...(row.chargeType ? { chargeType: row.chargeType } : {}),
      });
    }
    setBusy(true);
    const exit = await save({
      payload: { orderNo: order.orderNo, charges, basedOn },
      reactivityKeys: [salesOrdersKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Charges on order ${order.orderNo} saved`);
      onDone();
    } else {
      setError(mutationErrorMessage(exit.cause));
    }
  };

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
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
            <Label className="text-sm font-normal whitespace-nowrap">
              <Checkbox
                aria-label={`Charge ${i + 1} every shipment`}
                checked={row.recurring}
                disabled={!billable}
                onCheckedChange={(v) => update(row.key, { recurring: v === true })}
              />
              Every shipment
            </Label>
            <Button
              type="button"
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
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!billable}
            onClick={() =>
              setRows((current) => [
                ...current,
                { key: nextKey++, chargeType: "", description: "", value: "", recurring: false },
              ])
            }
          >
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
              onAdd={(charge) =>
                setRows((current) => [...current, { key: nextKey++, recurring: false, ...charge }])
              }
            />
          )}
        </div>
      </div>

      {error && (
        <p
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-md px-3 py-2 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />}
          Save charges
        </Button>
      </DialogFooter>
    </form>
  );
}
