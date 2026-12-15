import type { Quote, SentPrice } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { BadgeCheckIcon, MailIcon } from "lucide-react";
import { Code } from "@/components/app/page";
import { formatDate, formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { formatQuotedUnitPrice } from "../price-table";
import { QuoteStatusBadge } from "./badges";

/** "1,000 @ $3.250 · 5,000 @ $2.100" */
const pricesLine = (prices: ReadonlyArray<SentPrice>) =>
  prices
    .filter((p) => p.quantity > 0)
    .map((p) => `${formatInteger(p.quantity)} @ ${formatQuotedUnitPrice(p.unitPrice)}`)
    .join(" · ");

/**
 * Every version of the quote (the first and each requote), oldest first, with the date each
 * was quoted and sent and the prices it went out at. As in rl-erp's quote history (round 26),
 * the version the customer approved (won) is tinted and tagged "Approved by customer" with
 * the date it was won and the quantity ordered; the version being viewed is outlined. Shown
 * once the quote has been requoted.
 */
export function QuoteVersions({ quote }: { readonly quote: Quote }) {
  return (
    <ol className="grid gap-2" aria-label="Versions">
      {quote.versions.map((v, i) => {
        const current = v.quoteNo === quote.quoteNo;
        const won = v.status === "won";
        const next = quote.versions[i + 1];
        return (
          <li
            key={v.quoteNo}
            aria-current={current ? "page" : undefined}
            className={cn(
              "grid gap-1 rounded-lg border px-3 py-2 text-sm",
              won && "border-success/40 bg-success-soft",
              current && "ring-primary/50 ring-2",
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
              {current && <span className="text-muted-foreground text-xs">this one</span>}
              {won ? (
                <span className="text-success-ink inline-flex items-center gap-1 text-xs font-semibold">
                  <BadgeCheckIcon className="size-3.5" />
                  Approved by customer
                  {(v.wonAt !== null || v.wonQuantity !== null) && (
                    <span className="font-normal">
                      {[
                        v.wonAt !== null ? formatDate(v.wonAt) : null,
                        v.wonQuantity !== null ? `${formatInteger(v.wonQuantity)} pcs` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  )}
                </span>
              ) : (
                <QuoteStatusBadge status={v.status} />
              )}
              {!won && next && v.status !== "draft" && (
                <span className="text-muted-foreground text-xs">replaced by {next.reference}</span>
              )}
              <span className="text-muted-foreground ml-auto text-xs">
                Quoted {formatDate(v.quoteDate)} ·{" "}
                {v.sentAt ? `Sent ${formatDate(v.sentAt)}` : "Not sent"}
              </span>
            </div>
            <p className="text-muted-foreground text-xs">
              {v.reason || (i === 0 ? "First quote" : "")}
            </p>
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
