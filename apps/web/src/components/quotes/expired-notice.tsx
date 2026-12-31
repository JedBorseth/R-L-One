import { useAtomSet } from "@effect/atom-react";
import type { IsoDate, Quote, RequotePrices } from "@rl-one/domain";
import { carriedPrices, roundUnitPrice } from "@rl-one/domain/quoting";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { CalendarClockIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { addDays, formatDate, todayIso } from "@/lib/format";
import { quoteKeys, requoteQuoteMutation, saveQuoteMutation } from "@/rpc/quotes";
import { isExpired } from "./editor/badges";
import { increasePctText } from "./requote-dialog";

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
  const save = useAtomSet(saveQuoteMutation, { mode: "promiseExit" });
  const requote = useAtomSet(requoteQuoteMutation, { mode: "promiseExit" });
  const navigate = useNavigate();
  const access = useAccess();
  const [pending, setPending] = useState(false);
  if (!isExpired(quote)) return null;
  const draft = quote.status === "draft";
  const increase = quote.priceIncreaseSince;
  const canChange = access.canCall(draft ? "saveQuote" : "requoteQuote");
  const today = todayIso();

  const redate = async (factor: number) => {
    const exit = await save({
      payload: {
        quoteNo: quote.quoteNo,
        seenUpdatedAt: quote.updatedAt,
        quoteDate: today as IsoDate,
        ...(factor === 1 ? {} : { priceOverrides: raisedPrices(quote, factor) }),
      },
      reactivityKeys: quoteKeys(quote.quoteNo),
    });
    if (Exit.isFailure(exit)) return describeExit(exit) ?? "";
    const before = new Map(quote.breaks.map((b) => [b.quantity, b.unitPrice]));
    const moved = exit.value.breaks.some((b) => before.get(b.quantity) !== b.unitPrice);
    toast.success(
      `Quote ${quote.reference} dated today, valid until ${formatDate(exit.value.validUntil)}`,
      moved && factor === 1
        ? { description: "Its prices changed with today's costs: check them." }
        : undefined,
    );
    onRedated?.(exit.value);
    return null;
  };

  const newVersion = async (prices: RequotePrices) => {
    const exit = await requote({
      payload: {
        quoteNo: quote.quoteNo,
        reason: prices === "with_increase" ? "price_increase" : "expired",
        prices,
      },
      reactivityKeys: quoteKeys(quote.quoteNo),
    });
    if (Exit.isFailure(exit)) return describeExit(exit) ?? "";
    toast.success(`Requoted as ${exit.value.reference}, dated today`);
    if (onRequoted) onRequoted(exit.value);
    else {
      await navigate({
        to: "/quotes/$quoteNo",
        params: { quoteNo: String(exit.value.quoteNo) },
      });
    }
    return null;
  };

  const run = async (withIncrease: boolean) => {
    setPending(true);
    const failed = await (draft
      ? redate(withIncrease && increase !== null ? increase.factor : 1)
      : newVersion(withIncrease ? "with_increase" : "as_sent"));
    setPending(false);
    if (failed !== null) {
      toast.error("Couldn't date the quote today", { description: failed || undefined });
    }
  };

  return (
    <div
      role="note"
      aria-label={`Quote ${quote.reference} has expired`}
      className="bg-warning-soft text-warning-ink grid gap-2 rounded-md px-3 py-2 text-sm print:hidden"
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
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => void run(false)}
          >
            {draft ? "Re-date to today" : "Requote from today"}
          </Button>
          {increase !== null && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => void run(true)}
            >
              {draft ? "Re-date" : "Requote"} with the increase ({increasePctText(increase.pct)})
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
