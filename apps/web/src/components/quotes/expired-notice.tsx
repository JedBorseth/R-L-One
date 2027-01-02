import type { IsoDate, Quote, RequotePrices } from "@rl-one/domain";
import { carriedPrices, roundUnitPrice } from "@rl-one/domain/quoting";
import { useNavigate } from "@tanstack/react-router";
import { CalendarClockIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { addDays, formatDate, todayIso } from "@/lib/format";
import { inToast } from "@/lib/in-toast";
import { useSave } from "@/lib/use-save";
import { quoteKeys, requoteQuoteMutation, saveQuoteMutation } from "@/rpc/quotes";
import { isExpired } from "./editor/badges";
import { Callout } from "./parts";
import { increasePctText } from "./requote-reason";

/** Each break's price raised by the customer's increases, as typed prices (as a requote does). */
const raisedPrices = (quote: Quote, factor: number) =>
  carriedPrices(
    Object.fromEntries(
      quote.breaks.flatMap((b) =>
        b.quantity > 0 && b.unitPrice !== null
          ? [[String(Math.round(b.quantity * 100) / 100), roundUnitPrice(b.unitPrice * factor)]]
          : [],
      ),
    ),
    quote.breaks,
  );

/**
 * Warns that a quote is past its valid-until date before it is sent, printed or converted, and
 * offers to date it today: a draft in place, a sent quote as a new version (the customer has
 * the old one). With a customer price increase since the quote date, either can take it.
 * Nothing is refused: the old date may be what is wanted. Shows nothing for a quote in date.
 */
export function ExpiredNotice({
  quote,
  onRedated,
  onRequoted,
}: {
  readonly quote: Quote;
  readonly onRedated?: (quote: Quote) => void;
  /** Opens the new version; left out, it opens in the editor. */
  readonly onRequoted?: (quote: Quote) => void;
}) {
  const couldNot = "Couldn't date the quote today";
  const save = useSave(saveQuoteMutation, quoteKeys(quote.quoteNo), inToast(couldNot));
  const requote = useSave(requoteQuoteMutation, quoteKeys(quote.quoteNo), inToast(couldNot));
  const navigate = useNavigate();
  const access = useAccess();
  // Until the new version is open too, so it isn't made twice.
  const [pending, setPending] = useState(false);
  if (!isExpired(quote)) return null;
  const draft = quote.status === "draft";
  const increase = quote.priceIncreaseSince;
  const canChange = access.canCall(draft ? "saveQuote" : "requoteQuote");
  const today = todayIso();

  const redate = async (factor: number) => {
    const saved = await save.run({
      quoteNo: quote.quoteNo,
      seenUpdatedAt: quote.updatedAt,
      quoteDate: today as IsoDate,
      ...(factor === 1 ? {} : { priceOverrides: raisedPrices(quote, factor) }),
    });
    if (!saved) return;
    const before = new Map(quote.breaks.map((b) => [b.quantity, b.unitPrice]));
    const moved = saved.value.breaks.some((b) => before.get(b.quantity) !== b.unitPrice);
    toast.success(
      `Quote ${quote.reference} dated today, valid until ${formatDate(saved.value.validUntil)}`,
      moved && factor === 1
        ? { description: "Its prices changed with today's costs: check them." }
        : undefined,
    );
    onRedated?.(saved.value);
  };

  const newVersion = async (prices: RequotePrices) => {
    const saved = await requote.run({
      quoteNo: quote.quoteNo,
      reason: prices === "with_increase" ? "price_increase" : "expired",
      prices,
    });
    if (!saved) return;
    toast.success(`Requoted as ${saved.value.reference}, dated today`);
    if (onRequoted) onRequoted(saved.value);
    else {
      await navigate({
        to: "/quotes/$quoteNo",
        params: { quoteNo: String(saved.value.quoteNo) },
      });
    }
  };

  const run = async (withIncrease: boolean) => {
    setPending(true);
    await (draft
      ? redate(withIncrease && increase !== null ? increase.factor : 1)
      : newVersion(withIncrease ? "with_increase" : "as_sent"));
    setPending(false);
  };

  return (
    <Callout
      as="div"
      note={`Quote ${quote.reference} has expired`}
      className="grid gap-2 print:hidden"
    >
      <p className="flex items-start gap-2">
        <CalendarClockIcon className="mt-0.5 size-4 shrink-0" />
        <span>
          Quote {quote.reference} expired {formatDate(quote.validUntil)}: it is dated{" "}
          {formatDate(quote.quoteDate)}, and that date prints on the customer's copy.
          {canChange &&
            (draft
              ? ` Dated today it is valid until ${formatDate(addDays(today, quote.validDays))}.`
              : " The customer has it, so a new version takes today's date.")}
        </span>
      </p>
      {canChange && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={pending} onClick={() => void run(false)}>
            {draft ? "Re-date to today" : "Requote from today"}
          </Button>
          {increase !== null && (
            <Button size="sm" variant="outline" disabled={pending} onClick={() => void run(true)}>
              {draft ? "Re-date" : "Requote"} with the increase ({increasePctText(increase.pct)})
            </Button>
          )}
        </div>
      )}
    </Callout>
  );
}
