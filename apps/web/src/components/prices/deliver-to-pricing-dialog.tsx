import { useAtomSet } from "@effect/atom-react";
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
import * as Exit from "effect/Exit";
import { CalculatorIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { PriceInput } from "@/components/price-input";
import { QueryView } from "@/components/query-view";
import { RaisedPricesNote } from "@/components/specs/break-price";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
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
import { describeExit } from "@/lib/errors";
import { dateTime, each as eachText, formatMoneyIn, qty } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import {
  approveDeliverToPricesAtom,
  customerPricesKey,
  deliverToPricingAtom,
} from "@/rpc/customer-prices";
import { deliverToLabel } from "./edit-prices-dialog";

/**
 * "Margins" on a deliver-to price list (OrderlineBOX `PCKt015a` from `PCKt001dd`): each band's
 * cost from the item's costing, with its allowance (markup) and margin. Typing an allowance or
 * a margin works the price out, typing a price works them out; Recost moves each price onto
 * today's cost at the allowance it was approved at; Approve saves the prices and the costs they
 * were set against. Needs `costs.view` to show and `prices.edit` to approve.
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
        <DialogHeader className="border-b px-6 pt-6 pb-4">
          <DialogTitle>
            Margins for {price.partNo}, deliver to {deliverToLabel(price)}
          </DialogTitle>
          <DialogDescription>
            Costs come from the item's costed quantity breaks. Set each price by allowance, margin
            or price, recost onto today's cost, and approve.
          </DialogDescription>
        </DialogHeader>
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
  /** The list's bands, which say when an approved increase on them starts. */
  readonly bands: CustomerPrice["bands"];
  readonly onDone: () => void;
}) {
  const currency = useCadRates().selling(pricing);
  const [prices, setPrices] = useState<ReadonlyArray<string>>(() =>
    pricing.bands.map((b) => String(shownPriceEach(b.priceEach, pricing.priceUnitPer))),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const approve = useAtomSet(approveDeliverToPricesAtom, { mode: "promiseExit" });
  const parsed = useMemo(
    () =>
      prices.map((p, i) =>
        p.trim() === ""
          ? Number.NaN
          : keptPriceEach(Number(p), [pricing.bands[i]!.priceEach], pricing.priceUnitPer),
      ),
    [prices, pricing.bands, pricing.priceUnitPer],
  );
  const setAt = (i: number, value: string) =>
    setPrices((all) => all.map((p, j) => (j === i ? value : p)));

  const onApprove = async () => {
    if (parsed.some((p) => !Number.isFinite(p) || p < 0)) {
      setError("Enter a price for every band.");
      return;
    }
    setSaving(true);
    setError(null);
    const exit = await approve({
      payload: {
        customerPriceId: pricing.customerPriceId,
        bands: pricing.bands.map((b, i) => ({ fromQty: b.fromQty, priceEach: parsed[i]! })),
      },
      reactivityKeys: [customerPricesKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Deliver-to prices approved for ${pricing.partNo}`);
      onDone();
    } else {
      setError(describeExit(exit));
    }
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
                      stacked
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
        {error && <p className="text-destructive text-sm">{error}</p>}
      </div>
      <DialogFooter className="border-t px-6 py-4">
        <Button
          type="button"
          variant="outline"
          disabled={!pricing.bands.some((b) => b.approvedCostEach !== null && b.costEach !== null)}
          onClick={() =>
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
        >
          Recost
        </Button>
        <Button type="button" disabled={saving} onClick={() => void onApprove()}>
          Approve prices
        </Button>
      </DialogFooter>
    </>
  );
}

/** A percentage typed in place; the price follows when it is committed (Enter or leaving). */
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
