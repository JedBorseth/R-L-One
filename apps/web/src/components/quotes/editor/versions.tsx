import type { Quote, SentPrice } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { MailIcon } from "lucide-react";
import { Code } from "@/components/app/page";
import { formatDate, formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { formatUnitPrice } from "../price-table";
import { QuoteStatusBadge } from "./badges";

/** "1,000 @ $3.250 · 5,000 @ $2.100" */
const pricesLine = (prices: ReadonlyArray<SentPrice>) =>
  prices
    .filter((p) => p.quantity > 0)
    .map((p) => `${formatInteger(p.quantity)} @ ${formatUnitPrice(p.unitPrice)}`)
    .join(" · ");

/**
 * Every version of the quote (the first and each requote), oldest first, with the prices each
 * went out at. Shown once the quote has been requoted.
 */
export function QuoteVersions({ quote }: { readonly quote: Quote }) {
  return (
    <ol className="grid gap-2" aria-label="Versions">
      {quote.versions.map((v, i) => {
        const current = v.quoteNo === quote.quoteNo;
        return (
          <li
            key={v.quoteNo}
            className={cn(
              "grid gap-1 rounded-lg border px-3 py-2 text-sm",
              current && "border-primary/40 bg-primary/5",
            )}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground text-xs tabular-nums">v{i + 1}</span>
              {current ? (
                <Code>{v.reference}</Code>
              ) : (
                <Link
                  to="/quotes/$quoteNo"
                  params={{ quoteNo: String(v.quoteNo) }}
                  className="hover:underline"
                >
                  <Code>{v.reference}</Code>
                </Link>
              )}
              <QuoteStatusBadge status={v.status} />
              <span className="text-muted-foreground ml-auto text-xs">
                {v.sentAt ? `Sent ${formatDate(v.sentAt)}` : formatDate(v.quoteDate)}
              </span>
            </div>
            {v.reason && <p className="text-muted-foreground text-xs">{v.reason}</p>}
            {v.prices.length > 0 && <p className="text-xs tabular-nums">{pricesLine(v.prices)}</p>}
          </li>
        );
      })}
    </ol>
  );
}

/** Each send recorded on the quote, newest first: who, when, by whom and the prices sent. */
export function SentLog({ quote }: { readonly quote: Quote }) {
  if (quote.sends.length === 0) {
    return <p className="text-muted-foreground text-sm">Not sent yet.</p>;
  }
  return (
    <ul className="grid gap-2" aria-label="Sent log">
      {[...quote.sends].reverse().map((s) => (
        <li key={s.id} className="grid gap-1 rounded-lg border px-3 py-2 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <MailIcon className="text-muted-foreground size-3.5" />
            {/* Recipients are customer emails: empty for staff without contacts.view. */}
            <span className="font-medium break-all">{s.recipients.join(", ") || "Sent"}</span>
            <span className="text-muted-foreground ml-auto text-xs">
              {formatDate(s.sentAt)}
              {s.sentByName ? ` · ${s.sentByName}` : ""}
            </span>
          </div>
          {s.note && <p className="text-muted-foreground text-xs">{s.note}</p>}
          {s.prices.length > 0 && <p className="text-xs tabular-nums">{pricesLine(s.prices)}</p>}
        </li>
      ))}
    </ul>
  );
}
