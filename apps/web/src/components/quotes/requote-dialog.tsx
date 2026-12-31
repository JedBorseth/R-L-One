import { useAtomSet } from "@effect/atom-react";
import type { Quote, RequotePrices, RequoteReason } from "@rl-one/domain";
import type { QuoteRates } from "@rl-one/domain/quoting";
import * as Exit from "effect/Exit";
import { useId, useState } from "react";
import { toast } from "sonner";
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
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { describeExit } from "@/lib/errors";
import { formatDate, formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { quoteKeys, requoteQuoteMutation } from "@/rpc/quotes";
import { defaultRequoteReason } from "./requote-reason";

export const REQUOTE_REASONS: ReadonlyArray<{ value: RequoteReason; label: string }> = [
  { value: "pricing", label: "Pricing missed the mark" },
  { value: "price_increase", label: "Price increase" },
  { value: "spec_changed", label: "Customer changed the design or quantities" },
  { value: "expired", label: "Quote expired" },
  { value: "other", label: "Other" },
];

/** "+8.2%": a price increase as rl-erp shows it, to one decimal. */
export const increasePctText = (pct: number) => `+${Math.round(pct * 10) / 10}%`;

/**
 * Requote: a sent quote stays as it was sent, so a change makes a new version (a new draft
 * with the next number, linked to this one). Priced, as in rl-erp, from the prices sent, from
 * those prices plus the customer's price increases since (when one has taken effect), or from
 * today's costs. `withIncrease` opens it set up for the increase (the banner's button).
 */
export function RequoteDialog({
  quote,
  open,
  withIncrease = false,
  rates = null,
  onOpenChange,
  onDone,
}: {
  readonly quote: Quote;
  readonly open: boolean;
  readonly withIncrease?: boolean;
  /**
   * The quote's exchange rates when they are not Setup's: the new version may keep them
   * rather than take Setup's (the default).
   */
  readonly rates?: QuoteRates | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDone: (quote: Quote) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Requote {quote.reference}</DialogTitle>
          <DialogDescription>
            Makes a new draft version to change and send. Quote {quote.reference} stays as the
            customer got it, and can still be won or converted until the new version is sent.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <RequoteForm
            quote={quote}
            withIncrease={withIncrease && quote.priceIncreaseSince !== null}
            rates={rates}
            onCancel={() => onOpenChange(false)}
            onDone={onDone}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function RequoteForm({
  quote,
  withIncrease,
  rates,
  onCancel,
  onDone,
}: {
  readonly quote: Quote;
  readonly withIncrease: boolean;
  readonly rates: QuoteRates | null;
  readonly onCancel: () => void;
  readonly onDone: (quote: Quote) => void;
}) {
  const requote = useAtomSet(requoteQuoteMutation, { mode: "promiseExit" });
  const increase = quote.priceIncreaseSince;
  const typed = quote.breaks.filter((b) => b.priceOverride);
  const [reason, setReason] = useState<RequoteReason>(() =>
    withIncrease ? "price_increase" : defaultRequoteReason(quote),
  );
  // A changed design is priced afresh unless the prices were picked: the ones sent are for the old one.
  const [picked, setPrices] = useState<RequotePrices | null>(null);
  const prices: RequotePrices =
    picked ?? (withIncrease ? "with_increase" : reason === "spec_changed" ? "today" : "as_sent");
  const [detail, setDetail] = useState("");
  const [keepRates, setKeepRates] = useState(false);
  const [pending, setPending] = useState(false);
  const reasonId = useId();
  const detailId = useId();
  const keepRatesId = useId();

  const submit = async () => {
    setPending(true);
    const exit = await requote({
      payload: {
        quoteNo: quote.quoteNo,
        reason,
        prices,
        ...(detail.trim() === "" ? {} : { detail: detail.trim() }),
        ...(rates !== null && keepRates ? { keepRates: true } : {}),
      },
      reactivityKeys: quoteKeys(quote.quoteNo),
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Requoted as ${exit.value.reference}`);
      onCancel();
      onDone(exit.value);
      return;
    }
    toast.error("Couldn't requote", { description: describeExit(exit) ?? undefined });
  };

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={reasonId}>Why requote?</Label>
        <Select value={reason} onValueChange={(v) => setReason(v as RequoteReason)}>
          <SelectTrigger id={reasonId} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {REQUOTE_REASONS.map((r) => (
              <SelectItem key={r.value} value={r.value}>
                {r.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <fieldset className="m-0 grid gap-2 border-0 p-0">
        <legend className="mb-2 text-sm font-medium">Start from</legend>
        <PriceChoice
          checked={prices === "as_sent"}
          onSelect={() => setPrices("as_sent")}
          title="The prices sent"
          hint={
            reason === "spec_changed"
              ? "Keeps the prices the customer has. They are for the old design and do not follow a new size, board or quantity."
              : "Keeps the prices the customer has, as typed prices, to adjust from."
          }
        />
        {increase !== null && (
          <PriceChoice
            checked={prices === "with_increase"}
            onSelect={() => setPrices("with_increase")}
            title={`The prices sent plus the price increase since (${increasePctText(increase.pct)})`}
            hint={`Raises each price sent by ${increase.increases
              .map(
                (i) => `${i.name} (${increasePctText(i.pct)} from ${formatDate(i.effectiveDate)})`,
              )
              .join(", ")}, as typed prices.`}
          />
        )}
        <PriceChoice
          checked={prices === "today"}
          onSelect={() => setPrices("today")}
          title="Today's costs"
          hint={`Works every price out again from today's board and labour costs and rates.${
            typed.length === 0
              ? ""
              : ` The ${typed.length === 1 ? "price" : "prices"} typed at ${typed
                  .map((b) => formatInteger(b.quantity))
                  .join(", ")} ${typed.length === 1 ? "is" : "are"} not kept.`
          } The old price shows beside each new one. Costs typed on the quote, its margins and its waste stay.`}
        />
      </fieldset>
      {rates !== null && (
        <div className="flex items-start gap-2">
          <Checkbox
            id={keepRatesId}
            checked={keepRates}
            onCheckedChange={(v) => setKeepRates(v === true)}
            className="mt-0.5"
          />
          <Label htmlFor={keepRatesId} className="grid gap-0.5 font-normal">
            <span className="font-medium">Keep this quote's exchange rates</span>
            <span className="text-muted-foreground text-xs">
              US$ buying rate {rates.fxUSDCAD}, selling divisor {rates.usdSell}. Unticked, the new
              version takes Setup's current rates.
            </span>
          </Label>
        </div>
      )}
      <div className="grid gap-2">
        <Label htmlFor={detailId}>
          Detail <span className="text-muted-foreground font-normal">(optional)</span>
        </Label>
        <Textarea
          id={detailId}
          rows={2}
          value={detail}
          onChange={(e) => setDetail(e.target.value)}
          placeholder="What they asked for, the competitor's price…"
        />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Requoting…" : "Make new version"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function PriceChoice({
  checked,
  onSelect,
  title,
  hint,
}: {
  readonly checked: boolean;
  readonly onSelect: () => void;
  readonly title: string;
  readonly hint: string;
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors",
        checked ? "border-primary bg-primary/5" : "hover:bg-muted/50",
      )}
    >
      <input
        type="radio"
        name="requote-prices"
        className="accent-primary mt-0.5"
        checked={checked}
        onChange={onSelect}
      />
      <span className="grid gap-0.5">
        <span className="font-medium">{title}</span>
        <span className="text-muted-foreground text-xs">{hint}</span>
      </span>
    </label>
  );
}
