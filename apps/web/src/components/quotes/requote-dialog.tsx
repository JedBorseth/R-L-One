import type { RequotePrices, RequoteReason } from "@rl-one/domain";
import type { QuoteRates } from "@rl-one/domain/quoting";
import { useState } from "react";
import { toast } from "sonner";
import { DialogButtons, submits } from "@/components/dialog-parts";
import { TickBox } from "@/components/tick-box";
import { formatDate, formatInteger } from "@/lib/format";
import { inToast } from "@/lib/in-toast";
import { useSave } from "@/lib/use-save";
import { cn } from "@/lib/utils";
import { quoteKeys, requoteQuoteMutation } from "@/rpc/quotes";
import {
  Aside,
  FormDialog,
  NoteField,
  PickField,
  type QuoteDialogProps,
  type QuoteFormProps,
} from "./parts";
import { defaultRequoteReason, increasePctText } from "./requote-reason";

const reasons: ReadonlyArray<readonly [RequoteReason, string]> = [
  ["pricing", "Pricing missed the mark"],
  ["price_increase", "Price increase"],
  ["spec_changed", "Customer changed the design or quantities"],
  ["expired", "Quote expired"],
  ["other", "Other"],
];

/**
 * Requote: a sent quote stays as it was sent, so a change makes a new version (a new draft
 * with the next number, linked to this one). Priced, as in rl-erp, from the prices sent, from
 * those prices plus the customer's price increases since (when one has taken effect), or from
 * today's costs. `withIncrease` opens it set up for the increase (the banner's button).
 */
export function RequoteDialog({
  quote,
  withIncrease = false,
  rates = null,
  onDone,
  ...dialog
}: QuoteDialogProps & {
  readonly withIncrease?: boolean;
  /**
   * The quote's exchange rates when they are not Setup's: the new version may keep them
   * rather than take Setup's (the default).
   */
  readonly rates?: QuoteRates | null;
}) {
  return (
    <FormDialog
      {...dialog}
      title={`Requote ${quote.reference}`}
      about={`Makes a new draft version to change and send. Quote ${quote.reference} stays as the customer got it, and can still be won or converted until the new version is sent.`}
    >
      {(close) => (
        <RequoteForm
          quote={quote}
          withIncrease={withIncrease && quote.priceIncreaseSince !== null}
          rates={rates}
          onCancel={close}
          onDone={onDone}
        />
      )}
    </FormDialog>
  );
}

function RequoteForm({
  quote,
  withIncrease,
  rates,
  onCancel,
  onDone,
}: QuoteFormProps & { readonly withIncrease: boolean; readonly rates: QuoteRates | null }) {
  const requote = useSave(
    requoteQuoteMutation,
    quoteKeys(quote.quoteNo),
    inToast("Couldn't requote"),
  );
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

  const choice = (of: RequotePrices) => ({
    checked: prices === of,
    onSelect: () => setPrices(of),
  });
  const submit = async () => {
    const saved = await requote.run({
      quoteNo: quote.quoteNo,
      reason,
      prices,
      ...(detail.trim() === "" ? {} : { detail: detail.trim() }),
      ...(rates !== null && keepRates ? { keepRates: true } : {}),
    });
    if (!saved) return;
    toast.success(`Requoted as ${saved.value.reference}`);
    onCancel();
    onDone(saved.value);
  };

  return (
    <form className="grid gap-4" onSubmit={submits(submit)}>
      <PickField label="Why requote?" value={reason} onChange={setReason} options={reasons} />
      <fieldset className="m-0 grid gap-2 border-0 p-0">
        <legend className="mb-2 text-sm font-medium">Start from</legend>
        <PriceChoice
          {...choice("as_sent")}
          title="The prices sent"
          hint={
            reason === "spec_changed"
              ? "Keeps the prices the customer has. They are for the old design and do not follow a new size, board or quantity."
              : "Keeps the prices the customer has, as typed prices, to adjust from."
          }
        />
        {increase !== null && (
          <PriceChoice
            {...choice("with_increase")}
            title={`The prices sent plus the price increase since (${increasePctText(increase.pct)})`}
            hint={`Raises each price sent by ${increase.increases
              .map(
                (i) => `${i.name} (${increasePctText(i.pct)} from ${formatDate(i.effectiveDate)})`,
              )
              .join(", ")}, as typed prices.`}
          />
        )}
        <PriceChoice
          {...choice("today")}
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
        <TickBox
          checked={keepRates}
          onChange={setKeepRates}
          className="items-start gap-2"
          boxClassName="mt-0.5"
          labelClassName="grid gap-0.5 font-normal"
          label={
            <>
              <span className="font-medium">Keep this quote's exchange rates</span>
              <span className="text-muted-foreground text-xs">
                US$ buying rate {rates.fxUSDCAD}, selling divisor {rates.usdSell}. Unticked, the new
                version takes Setup's current rates.
              </span>
            </>
          }
        />
      )}
      <NoteField
        label={<Aside label="Detail" />}
        rows={2}
        value={detail}
        onType={setDetail}
        placeholder="What they asked for, the competitor's price…"
      />
      <DialogButtons
        onCancel={onCancel}
        locked={requote.busy}
        save={requote.busy ? "Requoting…" : "Make new version"}
        disabled={requote.busy}
      />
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
