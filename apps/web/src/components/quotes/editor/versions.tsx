import type { Quote, QuoteEmail, QuoteSend, SentPrice } from "@rl-one/domain";
import { unitPriceText } from "@rl-one/domain/quoting";
import { Link } from "@tanstack/react-router";
import { BadgeCheckIcon, MailIcon, MailWarningIcon } from "lucide-react";
import { Code } from "@/components/app/page";
import { formatDate, formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SEND_METHODS } from "../sent-how";
import { QuoteStatusBadge } from "./badges";

/** "1,000 @ $3.250 · 5,000 @ $2.100" */
const pricesLine = (prices: ReadonlyArray<SentPrice>) =>
  prices
    .filter((p) => p.quantity > 0)
    .map((p) => `${formatInteger(p.quantity)} @ ${unitPriceText(p.unitPrice)}`)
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

/** A send, with the email from orders@ that made it; or an email that did not go out. */
type LogEntry =
  | { readonly kind: "send"; readonly send: QuoteSend; readonly email: QuoteEmail | undefined }
  | { readonly kind: "unsent"; readonly email: QuoteEmail };

/**
 * Each send recorded on the quote, newest first: who, when, by whom and the prices sent. A send
 * RL One emailed from orders@ says so; an email that did not go out (email isn't set up here,
 * staging held it back, Microsoft refused it) shows why, and recorded nothing else.
 */
export function SentLog({ quote }: { readonly quote: Quote }) {
  const entries: Array<LogEntry & { readonly at: number }> = [
    ...quote.sends.map((send) => ({
      kind: "send" as const,
      send,
      email: quote.emails.find((e) => e.sendId === send.id),
      at: send.sentAt.getTime(),
    })),
    ...quote.emails
      .filter((e) => e.sendId === null)
      .map((email) => ({ kind: "unsent" as const, email, at: email.sentAt.getTime() })),
  ].sort((a, b) => b.at - a.at);
  if (entries.length === 0) {
    return <p className="text-muted-foreground text-sm">Not sent yet.</p>;
  }
  return (
    <ul className="grid gap-2" aria-label="Sent log">
      {entries.map((entry) =>
        entry.kind === "send" ? (
          <SendEntry key={`s${entry.send.id}`} send={entry.send} email={entry.email} />
        ) : (
          <UnsentEntry key={`e${entry.email.id}`} email={entry.email} />
        ),
      )}
    </ul>
  );
}

function SendEntry({
  send: s,
  email,
}: {
  readonly send: QuoteSend;
  readonly email: QuoteEmail | undefined;
}) {
  return (
    <li className="grid gap-1 rounded-lg border px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <MailIcon className="text-muted-foreground size-3.5" />
        {/* Recipients are customer emails: empty for staff without contacts.view. */}
        <span className="font-medium break-all">{s.recipients.join(", ") || "Sent"}</span>
        {email ? (
          <span className="text-muted-foreground text-xs">Emailed from orders@</span>
        ) : (
          s.method !== "other" && (
            <span className="text-muted-foreground text-xs">{SEND_METHODS[s.method]}</span>
          )
        )}
        <span className="text-muted-foreground ml-auto text-xs">
          {formatDate(s.sentAt)}
          {s.sentByName ? ` · ${s.sentByName}` : ""}
        </span>
      </div>
      {email && (
        <p className="text-muted-foreground text-xs">
          Subject: {email.subject}
          {email.cc.length > 0 && <> · Copy to {email.cc.join(", ")}</>}
        </p>
      )}
      {email?.detail && <p className="text-muted-foreground text-xs">{email.detail}</p>}
      {s.note && <p className="text-muted-foreground text-xs">{s.note}</p>}
      {s.prices.length > 0 && <p className="text-xs tabular-nums">{pricesLine(s.prices)}</p>}
    </li>
  );
}

function UnsentEntry({ email }: { readonly email: QuoteEmail }) {
  return (
    <li className="text-muted-foreground grid gap-1 rounded-lg border border-dashed px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <MailWarningIcon
          className={cn("size-3.5", email.outcome === "failed" && "text-destructive")}
        />
        <span className="break-all">
          {email.outcome === "failed" ? "Email failed" : "Email not sent"}
          {email.recipients.length > 0 && <>: {email.recipients.join(", ")}</>}
        </span>
        <span className="ml-auto text-xs">
          {formatDate(email.sentAt)}
          {email.sentByName ? ` · ${email.sentByName}` : ""}
        </span>
      </div>
      <p className="text-xs">{email.detail}</p>
    </li>
  );
}
