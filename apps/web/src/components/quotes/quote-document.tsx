import { useAtomValue } from "@effect/atom-react";
import type { Contact, Customer, CustomerCode, Quote } from "@rl-one/domain";
import {
  type OneTimeCharge,
  type QuoteDescription,
  type QuotingContext,
  quoteEngine,
  runQuote,
} from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useId, useMemo, useState } from "react";
import { BrandMark } from "@/components/app/app-sidebar";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { date, formatInteger } from "@/lib/format";
import { contactsAtom, customerAtom } from "@/rpc/customers";

/**
 * The customer's copy of one or more quotes (printable). Never shows costs or margins.
 * OWNER: quote workflow web agent.
 */
export interface QuoteDocumentProps {
  readonly quotes: ReadonlyArray<Quote>;
  readonly ctx: QuotingContext;
}

const smallNumFormat = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 4,
});
const standardNumFormat = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const moneyFormat = (currency: "CAD" | "USD", unit: boolean) => (v: number) => {
  const text = (unit && Math.abs(v) < 10 ? smallNumFormat : standardNumFormat).format(v);
  return currency === "USD" ? `US$${text}` : `$${text}`;
};
const cadUnit = moneyFormat("CAD", true);
const cadTotal = moneyFormat("CAD", false);
const usdUnit = moneyFormat("USD", true);
const usdTotal = moneyFormat("USD", false);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The stored result's one-time charges (the server's numbers), read tolerantly. */
const storedOneTime = (results: unknown): ReadonlyArray<OneTimeCharge> | null => {
  if (!isRecord(results) || !Array.isArray(results.oneTime)) return null;
  return results.oneTime.filter(
    (c): c is OneTimeCharge =>
      isRecord(c) && typeof c.label === "string" && typeof c.amount === "number",
  );
};

interface DocItem {
  readonly quote: Quote;
  readonly description: QuoteDescription | null;
  readonly oneTime: ReadonlyArray<OneTimeCharge>;
}

const describe = (quote: Quote, ctx: QuotingContext): DocItem => {
  const savedOneTime = storedOneTime(quote.results);
  try {
    if (savedOneTime !== null) {
      // Stored results already hold one-time charges; skip re-running full costing on print.
      const engine = quoteEngine(quote.quoteType);
      const inputs = engine.normalize(quote.inputs, ctx);
      return { quote, description: engine.describe(inputs, ctx), oneTime: savedOneTime };
    }
    const run = runQuote(quote.quoteType, quote.inputs, ctx);
    return { quote, description: run.description, oneTime: run.result.oneTime };
  } catch {
    return { quote, description: null, oneTime: savedOneTime ?? [] };
  }
};

export function QuoteDocument({ quotes, ctx }: QuoteDocumentProps) {
  const items = useMemo(() => quotes.map((q) => describe(q, ctx)), [quotes, ctx]);
  const code = quotes[0]?.customerCode ?? null;
  return code === null ? (
    <DocumentBody items={items} ctx={ctx} customer={null} />
  ) : (
    <WithCustomer code={code} items={items} ctx={ctx} />
  );
}

function WithCustomer({
  code,
  items,
  ctx,
}: {
  readonly code: string;
  readonly items: ReadonlyArray<DocItem>;
  readonly ctx: QuotingContext;
}) {
  const result = useAtomValue(customerAtom(code as CustomerCode));
  return (
    <DocumentBody
      items={items}
      ctx={ctx}
      customer={AsyncResult.isSuccess(result) ? result.value : null}
    />
  );
}

function DocumentBody({
  items,
  ctx,
  customer,
}: {
  readonly items: ReadonlyArray<DocItem>;
  readonly ctx: QuotingContext;
  readonly customer: Customer | null;
}) {
  const quotes = items.map((i) => i.quote);
  const first = quotes[0];
  const customerCode = first?.customerCode ?? null;
  const contactId = quotes.find((q) => q.contactId !== null)?.contactId ?? null;
  const [usdChoice, setUsdChoice] = useState<boolean | null>(null);
  const usdId = useId();
  const showUsd = usdChoice ?? customer?.currencyCode === "USD";
  const usdSell = ctx.settings.usdSell > 0 ? ctx.settings.usdSell : 1;

  if (!first) return null;

  // ISO dates sort as text: the latest quote date, the earliest expiry.
  const quoteDate =
    quotes
      .map((q) => q.quoteDate)
      .sort()
      .at(-1) ?? first.quoteDate;
  const validUntil = quotes.map((q) => q.validUntil).sort()[0] ?? first.validUntil;
  const numbers = quotes.map((q) => q.reference);
  const terms = ctx.settings.terms
    .split("\n")
    .map((t) => t.trim())
    .filter(Boolean);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-end gap-2 print:hidden">
        <Checkbox id={usdId} checked={showUsd} onCheckedChange={(v) => setUsdChoice(v === true)} />
        <Label htmlFor={usdId} className="text-muted-foreground text-sm font-normal">
          Show US$ prices
        </Label>
      </div>

      <article
        aria-label="Customer quotation"
        className="quote-document bg-card text-card-foreground shadow-card mx-auto w-full max-w-[8.5in] rounded-xl p-5 text-sm leading-relaxed sm:p-10 print:max-w-none print:rounded-none print:p-0 print:shadow-none"
      >
        {/* Letterhead */}
        <header className="flex flex-col gap-4 border-b-2 border-foreground pb-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-center gap-3">
            <BrandMark className="size-11 shrink-0" />
            <div className="leading-tight">
              <div className="text-xl font-semibold tracking-[-0.02em]">RL Packaging</div>
              <div className="text-muted-foreground text-xs">Corrugated packaging</div>
            </div>
          </div>
          <div className="sm:text-right">
            <div className="text-2xl font-bold tracking-[0.08em] uppercase">Quotation</div>
            <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-sm sm:justify-end sm:[&>dd]:text-right">
              <dt className="text-muted-foreground">{numbers.length > 1 ? "Quotes" : "Quote"}</dt>
              <dd className="font-mono font-medium">{numbers.join(", ")}</dd>
              <dt className="text-muted-foreground">Date</dt>
              <dd>{date(quoteDate)}</dd>
              <dt className="text-muted-foreground">Valid until</dt>
              <dd>{date(validUntil)}</dd>
            </dl>
          </div>
        </header>

        {/* Customer */}
        <section className="grid gap-4 py-5 sm:grid-cols-2">
          <div>
            <h2 className="text-muted-foreground mb-1 text-xs font-semibold tracking-[0.06em] uppercase">
              Prepared for
            </h2>
            <CustomerBlock
              name={first.customerName}
              customer={customer}
              contactId={contactId}
              customerCode={customerCode}
            />
          </div>
        </section>

        {/* Items */}
        <div className="space-y-6">
          {items.map((item, i) => (
            <QuoteItem
              key={item.quote.quoteNo}
              item={item}
              index={items.length > 1 ? i + 1 : null}
              showUsd={showUsd}
              usdSell={usdSell}
            />
          ))}
        </div>

        {/* Terms */}
        <section className="mt-8 border-t pt-4 break-inside-avoid">
          <h2 className="text-muted-foreground mb-2 text-xs font-semibold tracking-[0.06em] uppercase">
            Terms
          </h2>
          <ul className="text-muted-foreground list-disc space-y-0.5 pl-5 text-xs">
            {terms.map((t) => (
              <li key={t}>{t}</li>
            ))}
            <li>Prices are valid until {date(validUntil)}.</li>
            {showUsd && (
              <li>
                US$ prices are for reference: the Canadian dollar price ÷ {usdSell}. Invoices follow
                your account's currency.
              </li>
            )}
          </ul>
        </section>
      </article>
    </div>
  );
}

function CustomerBlock({
  name,
  customer,
  contactId,
  customerCode,
}: {
  readonly name: string | null;
  readonly customer: Customer | null;
  readonly contactId: number | null;
  readonly customerCode: string | null;
}) {
  if (customerCode === null) {
    return <p className="text-muted-foreground">No customer picked on this quote.</p>;
  }
  const place = customer
    ? [customer.city, customer.region, customer.postcode].filter((s) => s !== "").join(" ")
    : "";
  return (
    <div className="space-y-0.5">
      <div className="font-semibold">{customer?.name ?? name ?? customerCode}</div>
      {customer?.addressLines
        .filter((l) => l.trim() !== "")
        .map((l) => (
          <div key={l}>{l}</div>
        ))}
      {place !== "" && <div>{place}</div>}
      {contactId !== null && <ContactLine customerCode={customerCode} contactId={contactId} />}
    </div>
  );
}

function ContactLine({
  customerCode,
  contactId,
}: {
  readonly customerCode: string;
  readonly contactId: number;
}) {
  const result = useAtomValue(contactsAtom(customerCode as CustomerCode));
  if (!AsyncResult.isSuccess(result)) return null;
  const contact: Contact | undefined = result.value.find((c) => c.id === contactId);
  if (!contact) return null;
  const name = [contact.forename, contact.surname].filter(Boolean).join(" ");
  return (
    <div className="pt-1">
      <span className="text-muted-foreground">Attn: </span>
      {name}
      {contact.email && <div className="text-muted-foreground text-xs">{contact.email}</div>}
    </div>
  );
}

function QuoteItem({
  item,
  index,
  showUsd,
  usdSell,
}: {
  readonly item: DocItem;
  readonly index: number | null;
  readonly showUsd: boolean;
  readonly usdSell: number;
}) {
  const { quote: q, description: d, oneTime } = item;
  const title = q.title.trim() || d?.title || q.description;
  const lines = [
    ...(d && d.title !== title ? [d.title] : []),
    ...(d?.lines ?? (q.description && q.description !== title ? [q.description] : [])),
  ].filter((l) => l.trim() !== "" && l !== title);
  const breaks = q.breaks.filter((b) => b.quantity > 0);

  return (
    <section className="break-inside-avoid">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="text-base font-semibold">
          {index !== null && <span className="text-muted-foreground mr-2">Item {index}</span>}
          {title}
        </h3>
        <span className="text-muted-foreground font-mono text-xs">Quote {q.reference}</span>
      </div>
      {lines.length > 0 && (
        <ul className="text-muted-foreground mb-3 space-y-0.5">
          {lines.map((l, i) => (
            // Lines can repeat; their position keeps them distinct.
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-foreground border-b text-xs">
              <th className="py-1.5 pr-3 text-left font-semibold">Quantity</th>
              <th className="py-1.5 pr-3 text-right font-semibold">Unit price (CAD)</th>
              {showUsd && (
                <th className="py-1.5 pr-3 text-right font-semibold">Unit price (US$)</th>
              )}
              <th className="py-1.5 text-right font-semibold">Total (CAD)</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {breaks.length === 0 && oneTime.length === 0 && (
              <tr>
                <td colSpan={showUsd ? 4 : 3} className="text-muted-foreground py-2">
                  No prices on this quote yet.
                </td>
              </tr>
            )}
            {breaks.map((b) => (
              <tr key={b.seq} className="border-b">
                <td className="py-1.5 pr-3">{formatInteger(b.quantity)}</td>
                <td className="py-1.5 pr-3 text-right">{cadUnit(b.unitPrice)}</td>
                {showUsd && (
                  <td className="py-1.5 pr-3 text-right">{usdUnit(b.unitPrice / usdSell)}</td>
                )}
                <td className="py-1.5 text-right">{cadTotal(b.total)}</td>
              </tr>
            ))}
            {oneTime.map((c) => (
              <tr key={c.key} className="border-b">
                <td className="py-1.5 pr-3">
                  {c.label} <span className="text-muted-foreground text-xs">(one-time)</span>
                </td>
                <td className="py-1.5 pr-3 text-right">—</td>
                {showUsd && (
                  <td className="py-1.5 pr-3 text-right">{usdTotal(c.amount / usdSell)}</td>
                )}
                <td className="py-1.5 text-right">{cadTotal(c.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {q.customerNotes.trim() !== "" && (
        <p className="bg-muted mt-3 rounded-md px-3 py-2 whitespace-pre-wrap break-words print:bg-transparent print:px-0">
          {q.customerNotes}
        </p>
      )}
    </section>
  );
}
