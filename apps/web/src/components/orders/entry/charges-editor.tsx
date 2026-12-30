import type { PriceCurrency } from "@rl-one/domain";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useId } from "react";
import { Panel } from "@/components/app/page";
import { palletsOfLines, RateCardFreight } from "@/components/freight/rate-card-freight";
import { ChargeTypeSelect } from "@/components/orders/charge-type-select";
import { PriceInput } from "@/components/price-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cadTwin } from "@/lib/price-twin";
import { chargeProblem, parseQuantity, quotedChargeNote } from "./line-draft";
import type { EntryLines } from "./use-entry-lines";

/**
 * Charges beside the goods: the one-time charges of a won quote (dies, plates), put on by the
 * first order of its spec, and any staff add. A recurring one is invoiced with every despatch.
 */
export function ChargesEditor({
  entry,
  customerCode,
  deliveryAddressId,
  currency,
}: {
  readonly entry: EntryLines;
  readonly customerCode: string;
  readonly deliveryAddressId: number | null;
  /** The order's, at its rate. */
  readonly currency: PriceCurrency;
}) {
  const id = useId();
  const freight = (
    <RateCardFreight
      customerCode={customerCode}
      deliveryAddressId={deliveryAddressId}
      pallets={palletsOfLines(
        entry.lines.map((l) => ({
          quantity: parseQuantity(l.quantity),
          palletQty: entry.priceOf(l.key)?.palletQty ?? null,
        })),
      )}
      currencyCode={currency.currencyCode}
      exchangeRate={
        entry.lines.map((l) => entry.priceOf(l.key)?.exchangeRate ?? null).find((r) => r) ?? null
      }
      onAdd={entry.addCharge}
    />
  );
  return (
    <Panel
      title="Charges"
      {...(entry.charges.length === 0
        ? {
            description: "None",
            className: "pb-(--panel-head-pt)",
            contentClassName: "pb-0 empty:hidden",
          }
        : {})}
      action={
        <Button type="button" variant="outline" size="sm" onClick={() => entry.addCharge()}>
          <PlusIcon />
          Add charge
        </Button>
      }
    >
      {entry.lines.length > 0 && freight}
      {entry.charges.length === 0 ? null : (
        <ul className="mt-2 grid gap-2 first:mt-0">
          {entry.charges.map((charge, i) => {
            const n = i + 1;
            const line = entry.lines.findIndex((l) => l.key === charge.lineKey);
            const problem = entry.checked ? chargeProblem(charge) : null;
            return (
              <li key={charge.key} className="grid gap-1">
                <div className="flex flex-wrap items-center gap-3">
                  <ChargeTypeSelect
                    charge={charge}
                    label={`Charge ${n} type`}
                    onChange={(change) => entry.updateCharge(charge.key, change)}
                  />
                  <Input
                    aria-label={`Charge ${n} description`}
                    className="max-w-sm min-w-48 flex-1"
                    value={charge.description}
                    maxLength={120}
                    onChange={(e) =>
                      entry.updateCharge(charge.key, { description: e.target.value })
                    }
                  />
                  <PriceInput
                    twin={cadTwin(currency)}
                    decimals={2}
                    aria-label={`Charge ${n} value`}
                    inputMode="decimal"
                    className="w-28 text-right tabular"
                    value={charge.value}
                    onChange={(e) => entry.updateCharge(charge.key, { value: e.target.value })}
                  />
                  <span className="flex items-center gap-2">
                    <Checkbox
                      id={`${id}-${charge.key}`}
                      checked={charge.recurring}
                      onCheckedChange={(checked) =>
                        entry.updateCharge(charge.key, { recurring: checked === true })
                      }
                    />
                    <Label htmlFor={`${id}-${charge.key}`} className="font-normal">
                      Every shipment
                    </Label>
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground size-(--control-h)"
                    aria-label={`Remove charge ${n}`}
                    onClick={() => entry.removeCharge(charge.key)}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
                {line >= 0 && (
                  <p className="text-muted-foreground text-xs">
                    One-time charge from the quote for line {line + 1}
                    {(() => {
                      const note = quotedChargeNote(
                        charge,
                        parseQuantity(entry.lines[line]?.quantity ?? ""),
                      );
                      return note ? ` · ${note}` : "";
                    })()}
                  </p>
                )}
                {problem && (
                  <p role="alert" className="text-destructive text-sm">
                    {problem}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
