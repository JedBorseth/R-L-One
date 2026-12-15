import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useAccess } from "@/lib/access";
import { specSourceQuoteQuery } from "@/rpc/quote-workflow";
import { specQuery } from "@/rpc/specs";

/**
 * The item a quote became, with the version it made: the quote's own number. A quote from
 * before item numbers kept a number of its own, so it shows the item's.
 */
export const convertedItem = (quote: { readonly reference: string }, specNo: string) =>
  quote.reference.startsWith(`${specNo}.`) ? quote.reference : specNo;

/**
 * After "Converted to spec N" on a quote converted without an order: says the spec waits for
 * approval while it is pending (gaps 1.3), so whoever converted it knows where it went.
 */
export function ConvertedSpecWaiting({ specNo }: { readonly specNo: string }) {
  const result = useAtomValue(specQuery(specNo));
  if (!AsyncResult.isSuccess(result)) return null;
  const status = result.value.status;
  if (status !== "pending" && status !== "unapproved") return null;
  return (
    <>
      {" "}
      The spec is waiting for approval: approve it on the{" "}
      <Link
        to="/specs/$specNo"
        params={{ specNo: String(specNo) }}
        className="font-medium underline underline-offset-4"
      >
        spec page
      </Link>
      , then enter the order from it.
    </>
  );
}

/** "From quote CPP0001" on a spec converted from a quote (gaps 1.6); nothing otherwise. */
export function SpecSourceQuote({ specNo }: { readonly specNo: string }) {
  const { canCall } = useAccess();
  if (!canCall("listQuotes")) return null;
  return <SourceQuoteLink specNo={specNo} />;
}

function SourceQuoteLink({ specNo }: { readonly specNo: string }) {
  const result = useAtomValue(specSourceQuoteQuery(specNo));
  const quote = AsyncResult.isSuccess(result) ? result.value[0] : undefined;
  if (!quote) return null;
  return (
    <>
      <span aria-hidden>·</span>
      <Link
        to="/quotes/$quoteNo"
        params={{ quoteNo: String(quote.quoteNo) }}
        className="hover:text-foreground underline-offset-4 hover:underline"
      >
        From quote {quote.reference}
      </Link>
    </>
  );
}
