import { useAtomValue } from "@effect/atom-react";
import {
  type CustomerCode,
  FREIGHT_SERVICE_LABELS,
  FREIGHT_SERVICES,
  type FreightServiceLevel,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { TruckIcon } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { formatMoneyIn } from "@/lib/format";
import { freightRateCardAtom, proposeFreightAtom } from "@/rpc/freight";
import { chargeItemsAtom } from "@/rpc/invoices";

/** A delivery to price, and what to do with the charge it gives. */
interface Delivery {
  readonly customerCode: string;
  /** Where the order goes; null for the account's own address. */
  readonly deliveryAddressId: number | null;
  /** The pallets its lines come to; null when an item has no pallet quantity. */
  readonly pallets: number | null;
  readonly currencyCode: string;
  /** Canadian dollars per one of `currencyCode`; null when not known yet. */
  readonly exchangeRate: number | null;
  readonly onAdd: (charge: {
    /** The charge item freight is billed as (Setup > Codes); blank when none is. */
    readonly chargeType: string;
    readonly description: string;
    readonly value: string;
  }) => void;
}

/**
 * "Work out freight" on an order's charges (docs/transport.md, "The zone rate card"): what the
 * rate card gives for the ship-to's zone, which staff add as a charge and can then change.
 * Nothing is added by itself. Shown once the rate card has a zone.
 */
export function RateCardFreight(delivery: Delivery) {
  const { can, canCall } = useAccess();
  const card = useAtomValue(freightRateCardAtom);
  const [open, setOpen] = useState(false);
  if (!can("prices.view") || !canCall("proposeFreight")) return null;
  if (!AsyncResult.isSuccess(card) || card.value.zones.length === 0) return null;
  if (!open) {
    return (
      <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <TruckIcon />
        Work out freight
      </Button>
    );
  }
  return <FreightPanel {...delivery} onClose={() => setOpen(false)} />;
}

function FreightPanel({
  customerCode,
  deliveryAddressId,
  pallets: worked,
  currencyCode,
  exchangeRate,
  onAdd,
  onClose,
}: Delivery & { readonly onClose: () => void }) {
  const id = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const [service, setService] = useState<FreightServiceLevel>("standard");
  const text = typed ?? (worked === null ? "" : String(worked));
  const count = Number(text);
  const pallets = text.trim() !== "" && Number.isInteger(count) && count > 0 ? count : null;
  const result = useAtomValue(
    proposeFreightAtom({
      customerCode: customerCode as CustomerCode,
      deliveryAddressId,
      pallets,
      service,
    }),
  );
  const freight = AsyncResult.isSuccess(result) ? result.value : null;
  const items = AsyncResult.getOrElse(useAtomValue(chargeItemsAtom), () => []);
  const chargeType =
    items.find((i) => {
      const kinds = i.attributes.quoteCharges;
      return Array.isArray(kinds) && kinds.includes("freight");
    })?.code ?? "";
  const cad = freight?.amount ?? null;
  // The card is in Canadian dollars; a US$ order bills in its own.
  const rate = currencyCode === "CAD" ? 1 : exchangeRate;
  const amount = cad === null || !rate ? null : Math.round((cad / rate) * 100) / 100;
  return (
    <fieldset
      aria-label="Freight from the rate card"
      className="m-0 grid w-full gap-2 rounded-lg border px-3 py-2.5 text-sm"
    >
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1">
          <Label htmlFor={`${id}-pallets`} className="text-xs font-normal">
            Pallets
          </Label>
          <Input
            id={`${id}-pallets`}
            inputMode="numeric"
            autoComplete="off"
            className="w-20 text-right tabular"
            value={text}
            onChange={(e) => setTyped(e.target.value)}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor={`${id}-service`} className="text-xs font-normal">
            Service
          </Label>
          <select
            id={`${id}-service`}
            value={service}
            onChange={(e) => setService(e.target.value as FreightServiceLevel)}
            className="border-input bg-background focus-visible:ring-ring/50 h-(--control-h) rounded-md border px-2 text-sm shadow-xs outline-none focus-visible:ring-[3px]"
          >
            {FREIGHT_SERVICES.map((s) => (
              <option key={s} value={s}>
                {FREIGHT_SERVICE_LABELS[s]}
              </option>
            ))}
          </select>
        </div>
        <Button
          type="button"
          size="sm"
          disabled={freight === null || amount === null}
          onClick={() => {
            if (freight === null || amount === null) return;
            onAdd({ chargeType, description: freight.description, value: String(amount) });
            onClose();
          }}
        >
          {amount === null
            ? "Add freight"
            : `Add ${formatMoneyIn(amount, { currencyCode, exchangeRate })} freight`}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
      <p className="text-muted-foreground text-xs" aria-live="polite">
        {freight === null
          ? AsyncResult.isFailure(result)
            ? "The freight could not be worked out."
            : "Working it out…"
          : cad === null
            ? freight.reason
            : amount === null
              ? "The order's exchange rate is not known yet: add a line first."
              : `${freight.basis}${rate === 1 ? "" : ` = C$${cad.toFixed(2)} ÷ ${rate}`}`}
      </p>
    </fieldset>
  );
}

/** The pallets a set of lines ships on; null when any of them has no pallet quantity. */
export const palletsOfLines = (
  lines: ReadonlyArray<{ readonly quantity: number | null; readonly palletQty: number | null }>,
): number | null => {
  let sum = 0;
  for (const l of lines) {
    if (!l.quantity || !l.palletQty) return null;
    sum += Math.ceil(l.quantity / l.palletQty - 1e-9);
  }
  return sum > 0 ? sum : null;
};
