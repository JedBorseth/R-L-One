import {
  type CustomerPrice,
  type DeliverToPricing,
  keptPriceEach,
  marginPctOf,
  markupPctOf,
  priceFromMarginPct,
  priceFromMarkup,
  recostedPrice,
  shownPriceEach,
} from "@rl-one/domain";
import { CalculatorIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { PriceInput } from "@/components/price-input";
import { QueryView } from "@/components/query-view";
import { RaisedPricesNote } from "@/components/specs/break-price";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { dateTime, each as eachText, formatMoneyIn, qty } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { useSave } from "@/lib/use-save";
import {
  approveDeliverToPricesAtom,
  customerPricesKey,
  deliverToPricingAtom,
} from "@/rpc/customer-prices";
import { deliverToLabel } from "./edit-prices-dialog";

/**
 * OrderlineBOX `PCKt015a`: each band's cost, allowance (markup) and margin. Typing one works the
 * price out; Recost moves each price onto today's cost at the allowance it was approved at.
 */
export function DeliverToPricingButton({ price }: { readonly price: CustomerPrice }) {
  const access = useAccess();
  const [open, setOpen] = useState(false);
  if (!access.can("costs.view") || !access.canCall("approveDeliverToPrices")) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-8 compact:h-6 compact:px-2 compact:text-xs"
          aria-label={`Margins for ${price.partNo} ${deliverToLabel(price)}`}
        >
          <CalculatorIcon />
          Margins
        </Button>
      </DialogTrigger>
      <DialogContent className="gap-0 p-0 sm:max-w-[720px]">
        <DialogHead
          framed
          title={
            <>
              Margins for {price.partNo}, deliver to {deliverToLabel(price)}
            </>
          }
        >
          Costs come from the item's costed quantity breaks. Set each price by allowance, margin or
          price, recost onto today's cost, and approve.
        </DialogHead>
        {open && (
          <QueryView atom={deliverToPricingAtom(price.id)}>
            {(pricing) => (
              <PricingBody pricing={pricing} bands={price.bands} onDone={() => setOpen(false)} />
            )}
          </QueryView>
        )}
      </DialogContent>
    </Dialog>
  );
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const pctText = (v: number | null) => (v === null ? "" : String(round2(v)));

function PricingBody({
  pricing,
  bands,
  onDone,
}: {
  readonly pricing: DeliverToPricing;
  readonly bands: CustomerPrice["bands"];
  readonly onDone: () => void;
}) {
  const currency = useCadRates().selling(pricing);
  const [prices, setPrices] = useState<ReadonlyArray<string>>(() =>
    pricing.bands.map((b) => String(shownPriceEach(b.priceEach, pricing.priceUnitPer))),
  );
  const approve = useSave(approveDeliverToPricesAtom, [customerPricesKey]);
  const parsed = prices.map((p, i) =>
    p.trim() === ""
      ? Number.NaN
      : keptPriceEach(Number(p), [pricing.bands[i]!.priceEach], pricing.priceUnitPer),
  );
  const setAt = (i: number, value: string) =>
    setPrices((all) => all.map((p, j) => (j === i ? value : p)));

  const onApprove = async () => {
    if (parsed.some((p) => !Number.isFinite(p) || p < 0)) {
      approve.refuse("Enter a price for every band.");
      return;
    }
    const approved = await approve.run({
      customerPriceId: pricing.customerPriceId,
      bands: pricing.bands.map((b, i) => ({ fromQty: b.fromQty, priceEach: parsed[i]! })),
    });
    if (!approved) return;
    toast.success(`Deliver-to prices approved for ${pricing.partNo}`);
    onDone();
  };

  return (
    <>
      <div className="relative grid max-h-[70vh] gap-4 overflow-y-auto px-6 py-5">
        <RaisedPricesNote prices={bands} />
        <Table aria-label="Deliver-to margins">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>From qty</TableHead>
              <TableHead className="text-right">Cost each</TableHead>
              <TableHead className="text-right">Approved at cost</TableHead>
              <TableHead className="w-28">Allowance %</TableHead>
              <TableHead className="w-28">Margin %</TableHead>
              <TableHead className="w-32">Price each</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {pricing.bands.map((band, i) => {
              const value = parsed[i] ?? Number.NaN;
              const cost = band.costEach;
              const markup = Number.isFinite(value) ? markupPctOf(value, cost) : null;
              const margin = Number.isFinite(value) ? marginPctOf(value, cost) : null;
              const label = `from ${qty(band.fromQty)}`;
              return (
                <TableRow key={band.fromQty}>
                  <TableCell className="tabular-nums">{qty(band.fromQty)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {cost === null ? "—" : formatMoneyIn(cost, currency, eachText)}
                  </TableCell>
                  <TableCell className="text-muted-foreground text-right tabular-nums">
                    {band.approvedCostEach === null
                      ? "—"
                      : formatMoneyIn(band.approvedCostEach, currency, eachText)}
                  </TableCell>
                  <TableCell>
                    <PercentInput
                      label={`Allowance ${label}`}
                      value={markup}
                      disabled={cost === null || cost <= 0}
                      onCommit={(pct) => cost && setAt(i, String(priceFromMarkup(cost, pct)))}
                    />
                  </TableCell>
                  <TableCell>
                    <PercentInput
                      label={`Margin ${label}`}
                      value={margin}
                      disabled={cost === null}
                      onCommit={(pct) => {
                        const next = cost === null ? null : priceFromMarginPct(cost, pct);
                        if (next !== null) setAt(i, String(next));
                      }}
                    />
                  </TableCell>
                  <TableCell>
                    <PriceInput
                      twin={cadTwin(currency)}
                      aria-label={`Price each ${label}`}
                      inputMode="decimal"
                      value={prices[i] ?? ""}
                      onChange={(e) => setAt(i, e.target.value)}
                    />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {pricing.currencyCode === "USD" && (
          <p className="text-muted-foreground text-xs">
            Prices and costs are in US dollars. Costs are converted at the US$ selling rate.
          </p>
        )}
        {pricing.bands.some((b) => b.costEach === null) && (
          <p className="text-muted-foreground text-xs">
            A band with no cost: the item has no costed quantity break. Cost the item first.
          </p>
        )}
        <p className="text-muted-foreground text-xs">
          {pricing.approvedAt
            ? `Approved ${dateTime(pricing.approvedAt)}${pricing.approvedBy ? ` by ${pricing.approvedBy}` : ""}.`
            : "Not approved against cost since the prices last changed."}
        </p>
        {approve.error && <p className="text-destructive text-sm">{approve.error}</p>}
      </div>
      <DialogButtons
        className="border-t px-6 py-4"
        onCancel={() =>
          setPrices(
            pricing.bands.map((b, i) =>
              b.approvedCostEach !== null && b.costEach !== null
                ? String(
                    shownPriceEach(
                      recostedPrice({ ...b, priceEach: parsed[i] ?? b.priceEach }),
                      pricing.priceUnitPer,
                    ),
                  )
                : (prices[i] ?? ""),
            ),
          )
        }
        locked={!pricing.bands.some((b) => b.approvedCostEach !== null && b.costEach !== null)}
        cancel="Recost"
        save="Approve prices"
        disabled={approve.busy}
        onSave={onApprove}
      />
    </>
  );
}

/** The price follows once it is committed (Enter or leaving). */
function PercentInput({
  label,
  value,
  disabled,
  onCommit,
}: {
  readonly label: string;
  readonly value: number | null;
  readonly disabled: boolean;
  readonly onCommit: (pct: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const pct = Number(draft);
    setDraft(null);
    if (draft.trim() !== "" && Number.isFinite(pct)) onCommit(pct);
  };
  return (
    <Input
      aria-label={label}
      inputMode="decimal"
      disabled={disabled}
      value={draft ?? pctText(value)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      }}
    />
  );
}
