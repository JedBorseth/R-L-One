import type { Quote } from "@rl-one/domain";
import { isFreeTooling, oneTimePrintedLabel, quoteFreight } from "@rl-one/domain/quoting";
import { useAccess } from "@/lib/access";
import { useQuoteCurrency } from "@/lib/customer-currency";
import { formatCadIn } from "@/lib/format";
import { freightWords } from "./freight-text";
import { storedOneTime } from "./quote-copy";

/**
 * What a saved quote bills beside its prices: dies and plates once, and freight for each quantity.
 * An approver who only sees the prices would approve less than the customer is asked for.
 */
export function AlsoBilled({ quote }: { readonly quote: Quote }) {
  const access = useAccess();
  const currency = useQuoteCurrency(quote);
  if (!access.can("prices.view")) return null;
  const once = storedOneTime(quote.results) ?? [];
  const freight = freightWords(quoteFreight(quote.results), (n) => formatCadIn(n, currency));
  if (once.length === 0 && freight === "") return null;
  return (
    <dl
      aria-label="Billed beside the prices"
      className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm tabular-nums"
    >
      {once.map((c) => (
        <div key={c.key} className="contents">
          <dt className="text-muted-foreground">{oneTimePrintedLabel(c)}, once</dt>
          <dd className="font-medium">
            {isFreeTooling(c.status)
              ? "No charge"
              : c.toConfirm
                ? "To be confirmed"
                : formatCadIn(c.amount, currency)}
          </dd>
        </div>
      ))}
      {freight !== "" && (
        <>
          <dt className="text-muted-foreground">Freight, not in the prices</dt>
          <dd className="font-medium">{freight}</dd>
        </>
      )}
    </dl>
  );
}
