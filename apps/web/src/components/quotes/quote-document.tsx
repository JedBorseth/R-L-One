import { useAtomValue } from "@effect/atom-react";
import {
  type CompanySettings,
  type Contact,
  type Customer,
  type CustomerCode,
  type DeliveryAddress,
  palletsFor,
  palletTotal,
  type Quote,
  type QuoteBreak,
} from "@rl-one/domain";
import {
  coloursText,
  type OneTimeCharge,
  type QuoteDescription,
  type QuotingContext,
  quoteEngine,
  ratesOfQuote,
  roundUnitPrice,
  runQuote,
  withQuoteRates,
} from "@rl-one/domain/quoting";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PencilLineIcon } from "lucide-react";
import { type ReactNode, useId, useMemo, useState } from "react";
import { BrandLogo } from "@/components/app/brand";
import { companyAddressLines } from "@/components/invoices/invoice-document";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { date, formatInteger } from "@/lib/format";
import { countPallets } from "@/lib/pallet-charge";
import { contactsAtom, customerAtom, deliveryAddressesAtom, repCodesAtom } from "@/rpc/customers";
import { companySettingsAtom } from "@/rpc/invoices";
import { PrintedTerms, PrintedText, QUOTE_TERMS_ANCHOR } from "./quote-terms";

/**
 * The customer's copy of one or more quotes (printable on letter paper). It carries what
 * rl-erp's quote PDF carries, which copies the plant's paper quote form: bill to and ship to,
 * our own name, address, phone and email (Setup > Company) under the logo, an account block, the
 * rep to ask, per item our ref / your ref, the product, join, printed, each break's price each or
 * per M (and the delivered price when chosen), what pallets cost, the one-time charges, the note,
 * special instructions and, when the settings print one, an "Approved by" line
 * (docs/quoting.md, "The customer's copy"). Never shows costs or
 * margins; prices come from the server and are null for staff without prices.view.
 * OWNER: quote workflow web agent.
 */
export interface QuoteDocumentProps {
  readonly quotes: ReadonlyArray<Quote>;
  readonly ctx: QuotingContext;
}

/** A price each prints to 3 decimals; a price per M, like a total, to the cent. */
const unitNumFormat = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});
const standardNumFormat = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const moneyFormat = (currency: "CAD" | "USD", unit: boolean) => (v: number | null) => {
  // Prices are null for staff without prices.view (who aren't offered printing).
  if (v === null) return "—";
  const text = (unit ? unitNumFormat : standardNumFormat).format(v);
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

/** Pieces per pallet as the stored result has it; null when the quote type works none out. */
const storedPerPallet = (results: unknown): number | null => {
  const pallet = isRecord(results) && isRecord(results.pallet) ? results.pallet.perPallet : null;
  return typeof pallet === "number" && pallet > 0 ? pallet : null;
};

interface DocItem {
  readonly quote: Quote;
  readonly description: QuoteDescription | null;
  readonly oneTime: ReadonlyArray<OneTimeCharge>;
  /** Pieces per pallet; null when not known. */
  readonly perPallet: number | null;
}

const describe = (quote: Quote, setupCtx: QuotingContext): DocItem => {
  // Priced at the quote's own exchange rates, saved with it.
  const ctx = withQuoteRates(setupCtx, ratesOfQuote(quote, setupCtx.settings));
  const savedOneTime = storedOneTime(quote.results);
  const perPallet = storedPerPallet(quote.results);
  try {
    if (savedOneTime !== null) {
      // Stored results already hold one-time charges; skip re-running full costing on print.
      const engine = quoteEngine(quote.quoteType);
      const inputs = engine.normalize(quote.inputs, ctx);
      return {
        quote,
        description: engine.describe(inputs, ctx),
        oneTime: savedOneTime,
        perPallet,
      };
    }
    const run = runQuote(quote.quoteType, quote.inputs, ctx);
    return {
      quote,
      description: run.description,
      oneTime: run.result.oneTime,
      perPallet: storedPerPallet(run.result),
    };
  } catch {
    return { quote, description: null, oneTime: savedOneTime ?? [], perPallet };
  }
};

/**
 * The Printed column when the quote's copy leaves it blank: the colours the quote's own
 * description prints with (by name once they are named), so the column never says PLAIN under
 * "Printed 1 colour".
 */
export const printedText = (d: QuoteDescription | null): string =>
  d?.colours === undefined ? "" : d.colours > 0 ? coloursText(d.colours, d.inks) : "PLAIN";

/** The breaks a quote prints: those with a quantity that the copy does not leave off. */
export const copyBreaks = (q: Quote): ReadonlyArray<QuoteBreak> => {
  const hidden = new Set(q.copy.hiddenQuantities.map((h) => Math.round(h * 100)));
  return q.breaks.filter((b) => b.quantity > 0 && !hidden.has(Math.round(b.quantity * 100)));
};

/** What a party block prints: a name and the lines under it. */
interface Party {
  readonly name: string;
  readonly lines: ReadonlyArray<string>;
}

const placeLine = (a: { city: string; region: string | null; postcode: string }) =>
  [a.city, a.region ?? "", a.postcode].filter((s) => s.trim() !== "").join(" ");

const customerParty = (c: Customer): Party => ({
  name: c.name,
  lines: [...c.addressLines.filter((l) => l.trim() !== ""), placeLine(c)].filter(Boolean),
});

const addressParty = (customerName: string, a: DeliveryAddress): Party => ({
  name: a.name.trim() || customerName,
  lines: [...a.addressLines.filter((l) => l.trim() !== ""), placeLine(a)].filter(Boolean),
});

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
  const [usdChoice, setUsdChoice] = useState<boolean | null>(null);
  const usdId = useId();
  const company = AsyncResult.getOrElse(useAtomValue(companySettingsAtom), () => null);
  const showUsd = usdChoice ?? customer?.currencyCode === "USD";
  // Each quote's US$ prices use its own selling divisor, saved with it.
  const usdSellOf = (q: Quote) => {
    const d = ratesOfQuote(q, ctx.settings).usdSell;
    return d > 0 ? d : 1;
  };
  const usdSells = [...new Set(quotes.map(usdSellOf))];
  const usdRateText =
    usdSells.length === 1
      ? String(usdSells[0])
      : `each item's exchange rate (${usdSells.join(", ")})`;
  // Addresses, phone, email and attention are contact details (docs/auth.md); the server
  // blanks the quote's, and the copy leaves the customer's out, for staff without them.
  const access = useAccess();
  const seesContacts = access.can("contacts.view");
  // Terms are quoting settings: offered to whoever may change them (and see the screen).
  const canEditTerms = access.canCall("updateQuotingSettings") && access.can("costs.view");

  if (!first) return null;

  // ISO dates sort as text: the latest quote date, the earliest expiry.
  const quoteDate =
    quotes
      .map((q) => q.quoteDate)
      .sort()
      .at(-1) ?? first.quoteDate;
  const validUntil = quotes.map((q) => q.validUntil).sort()[0] ?? first.validUntil;
  const numbers = quotes.map((q) => q.reference);
  // Document-level choices come from the first quote that sets each one.
  const pick = (f: (q: Quote) => string) => quotes.map(f).find((v) => v.trim() !== "") ?? "";
  const note = pick((q) => q.copy.note);
  const special = pick((q) => q.copy.specialInstructions);
  const approvedBy = pick((q) => q.copy.approvedBy);
  const approvalLine = ctx.settings.printApprovalLine;
  const attention = pick((q) => q.copy.attention);
  const contactId = quotes.find((q) => q.contactId !== null)?.contactId ?? null;
  const shipToId = quotes.find((q) => q.copy.shipToAddressId !== null)?.copy.shipToAddressId;
  const anyDelivered = quotes.some(
    (q) => q.copy.showDelivered && copyBreaks(q).some((b) => b.deliveredUnitPrice !== null),
  );
  const customerName = customer?.name ?? first.customerName ?? customerCode ?? "";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 print:hidden">
        {canEditTerms ? (
          <Link
            to="/setup/quoting-rates"
            hash={QUOTE_TERMS_ANCHOR}
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-sm underline-offset-4 hover:underline"
          >
            <PencilLineIcon className="size-3.5" />
            Edit terms and closing
          </Link>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-2">
          <Checkbox
            id={usdId}
            checked={showUsd}
            onCheckedChange={(v) => setUsdChoice(v === true)}
          />
          <Label htmlFor={usdId} className="text-muted-foreground text-sm font-normal">
            Show US$ prices
          </Label>
        </div>
      </div>

      <article
        aria-label="Customer quotation"
        className="quote-document bg-card text-card-foreground shadow-card mx-auto w-full max-w-[8.5in] rounded-xl p-5 text-sm leading-relaxed sm:p-10 print:max-w-none print:rounded-none print:p-0 print:text-[9.5pt] print:shadow-none"
      >
        {/* Letterhead */}
        <header className="flex flex-col gap-4 border-b-2 border-foreground pb-4 sm:flex-row sm:items-start sm:justify-between print:flex-row">
          <div className="flex shrink-0 flex-col gap-2">
            <BrandLogo className="h-16 w-fit" />
            {company && <CompanyBlock company={company} />}
          </div>
          <div className="text-2xl font-bold tracking-[0.08em] uppercase sm:text-right">
            Quotation
          </div>
        </header>

        {/* Bill to, ship to, account */}
        <section className="grid gap-4 py-5 sm:grid-cols-[1fr_1fr_auto] print:grid-cols-[1fr_1fr_auto]">
          <PartyBlock title="Bill to">
            {customerCode === null ? (
              <p className="text-muted-foreground">No customer picked on this quote.</p>
            ) : (
              <>
                {seesContacts && (
                  <AttentionLine
                    attention={attention}
                    customerCode={customerCode}
                    contactId={contactId}
                  />
                )}
                <PartyLines
                  party={
                    customer && seesContacts
                      ? customerParty(customer)
                      : { name: customerName, lines: [] }
                  }
                />
              </>
            )}
          </PartyBlock>
          <PartyBlock title="Ship to">
            {customerCode !== null && !seesContacts && (
              <PartyLines party={{ name: customerName, lines: [] }} />
            )}
            {customerCode !== null && seesContacts && (
              <ShipTo
                customerCode={customerCode}
                customerName={customerName}
                shipToId={shipToId ?? null}
                fallback={customer ? customerParty(customer) : { name: customerName, lines: [] }}
              />
            )}
          </PartyBlock>
          <div className="space-y-3 sm:min-w-52">
            <dl
              aria-label="Account"
              className="grid grid-cols-[auto_1fr] content-start gap-x-3 gap-y-0.5 text-sm"
            >
              <AccountRow label="Date">{date(quoteDate)}</AccountRow>
              <AccountRow label={numbers.length > 1 ? "Quotes" : "Quote #"}>
                <span className="font-mono font-medium">{numbers.join(", ")}</span>
              </AccountRow>
              <AccountRow label="Account number">
                <span className="font-mono">{customerCode ?? ""}</span>
              </AccountRow>
              {seesContacts && (
                <>
                  <AccountRow label="Phone">{customer?.phone ?? ""}</AccountRow>
                  <AccountRow label="Email">
                    <span className="break-all">{customer?.email ?? ""}</span>
                  </AccountRow>
                </>
              )}
              <AccountRow label="Valid until">{date(validUntil)}</AccountRow>
            </dl>
            <RepContact code={customer?.repCode ?? null} />
          </div>
        </section>

        {note !== "" && <p className="mb-4 whitespace-pre-wrap break-words">{note}</p>}

        {/* Items */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-xs print:text-[8.5pt]">
            <thead>
              <tr className="border-foreground border-y text-left align-bottom">
                <th className="py-1.5 pr-2 font-semibold">
                  Our ref /<br />
                  Your ref
                </th>
                <th className="py-1.5 pr-2 font-semibold">Product</th>
                <th className="py-1.5 pr-2 font-semibold">Join</th>
                <th className="py-1.5 pr-2 font-semibold">Printed</th>
                <th className="py-1.5 pr-2 text-right font-semibold">Quantity</th>
                <th className="py-1.5 pr-2 text-right font-semibold">Unit price (CAD)</th>
                {anyDelivered && (
                  <th className="py-1.5 pr-2 text-right font-semibold">Delivered (CAD)</th>
                )}
                {showUsd && <th className="py-1.5 pr-2 text-right font-semibold">Price (US$)</th>}
                <th className="py-1.5 pr-2 font-semibold">Unit</th>
                <th className="py-1.5 text-right font-semibold">Total (CAD)</th>
              </tr>
            </thead>
            {items.map((item, i) => (
              <QuoteItemRows
                key={item.quote.quoteNo}
                item={item}
                index={items.length > 1 ? i + 1 : null}
                showDelivered={anyDelivered}
                showUsd={showUsd}
                usdSell={usdSellOf(item.quote)}
              />
            ))}
          </table>
        </div>

        {/* Approved by and special instructions stay together; the closing and terms may run
            onto the next page a line at a time. */}
        {(approvalLine || special !== "") && (
          <section className="mt-6 space-y-4 break-inside-avoid">
            {approvalLine && (
              <div className="flex items-end justify-end gap-3 border-t pt-4">
                <span className="text-sm font-semibold">Approved by:</span>
                <span className="border-foreground min-w-48 border-b px-1 pb-0.5 text-sm">
                  {approvedBy}
                </span>
              </div>
            )}
            {special !== "" && (
              <div>
                <h2 className="text-muted-foreground mb-1 text-xs font-semibold tracking-[0.06em] uppercase">
                  Special instructions
                </h2>
                <p className="whitespace-pre-wrap break-words">{special}</p>
              </div>
            )}
          </section>
        )}
        {ctx.settings.closing.trim() !== "" && (
          <section aria-label="Closing" className="mt-5">
            <PrintedText text={ctx.settings.closing} className="text-sm print:text-[9pt]" />
          </section>
        )}
        <section aria-label="Terms" className="mt-5">
          <PrintedTerms
            text={ctx.settings.terms}
            extra={[
              ...(ctx.settings.printValidUntil
                ? [`Prices are valid until ${date(validUntil)}.`]
                : []),
              ...(showUsd
                ? [
                    customer?.currencyCode === "USD"
                      ? `Your account is in US dollars: orders are priced and invoiced at the US$ prices (the Canadian dollar price ÷ ${usdRateText}).`
                      : `US$ prices are for reference: the Canadian dollar price ÷ ${usdRateText}. Invoices follow your account's currency.`,
                  ]
                : []),
            ]}
            className="text-muted-foreground text-xs print:text-[8pt]"
          />
        </section>
      </article>
    </div>
  );
}

/** Our name, address, phone and email from Setup > Company, under the logo. */
function CompanyBlock({ company }: { readonly company: CompanySettings }) {
  const contact = [company.phone && `Phone ${company.phone}`, company.email].filter(Boolean);
  return (
    <address aria-label="From" className="text-xs leading-snug not-italic print:text-[8.5pt]">
      <div className="font-semibold">{company.name}</div>
      {companyAddressLines(company).map((line) => (
        <div key={line}>{line}</div>
      ))}
      {contact.length > 0 && <div>{contact.join(" · ")}</div>}
    </address>
  );
}

function PartyBlock({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h2 className="text-muted-foreground mb-1 text-xs font-semibold tracking-[0.06em] uppercase">
        {title}
      </h2>
      {children}
    </section>
  );
}

function PartyLines({ party }: { readonly party: Party }) {
  return (
    <div className="space-y-0.5">
      <div className="font-semibold">{party.name}</div>
      {party.lines.map((l) => (
        <div key={l}>{l}</div>
      ))}
    </div>
  );
}

function AccountRow({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="sm:text-right">{children}</dd>
    </>
  );
}

/** Ship to: the chosen delivery address, else the default one, else the account address. */
function ShipTo({
  customerCode,
  customerName,
  shipToId,
  fallback,
}: {
  readonly customerCode: string;
  readonly customerName: string;
  readonly shipToId: number | null;
  readonly fallback: Party;
}) {
  const result = useAtomValue(deliveryAddressesAtom(customerCode as CustomerCode));
  const addresses = AsyncResult.isSuccess(result) ? result.value : [];
  const address =
    (shipToId === null ? undefined : addresses.find((a) => a.id === shipToId)) ??
    addresses.find((a) => a.isDefault);
  return <PartyLines party={address ? addressParty(customerName, address) : fallback} />;
}

/** "Attn:" the copy's attention, else the quote's contact. */
function AttentionLine({
  attention,
  customerCode,
  contactId,
}: {
  readonly attention: string;
  readonly customerCode: string;
  readonly contactId: number | null;
}) {
  if (attention !== "") return <Attn name={attention} />;
  if (contactId === null) return null;
  return <ContactAttn customerCode={customerCode} contactId={contactId} />;
}

function ContactAttn({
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
  return name === "" ? null : <Attn name={name} />;
}

function Attn({ name }: { readonly name: string }) {
  return (
    <div className="mb-0.5">
      <span className="text-muted-foreground">Attn: </span>
      {name}
    </div>
  );
}

/**
 * Who at RL Packaging to ask: the rep's name, phone and email (Setup › Codes), apart from the
 * customer's own phone and email above. What isn't filled in prints nothing.
 */
function RepContact({ code }: { readonly code: string | null }) {
  const result = useAtomValue(repCodesAtom);
  if (code === null) return null;
  const rep = AsyncResult.isSuccess(result) ? result.value.find((r) => r.code === code) : null;
  const lines = [rep?.attributes.phone, rep?.attributes.email].filter(
    (v): v is string => typeof v === "string" && v.trim() !== "",
  );
  return (
    <section aria-label="Your contact" className="text-sm">
      <h2 className="text-muted-foreground mb-0.5 text-xs font-semibold tracking-[0.06em] uppercase">
        Your contact at RL Packaging
      </h2>
      <div className="font-medium">{rep?.description || code}</div>
      {lines.map((l) => (
        <div key={l} className="break-all">
          {l}
        </div>
      ))}
    </section>
  );
}

function QuoteItemRows({
  item,
  index,
  showDelivered,
  showUsd,
  usdSell,
}: {
  readonly item: DocItem;
  readonly index: number | null;
  readonly showDelivered: boolean;
  readonly showUsd: boolean;
  readonly usdSell: number;
}) {
  const { quote: q, description: d, oneTime, perPallet } = item;
  // Every type's first line is its title written out in full ("SW RSC · 12 × 9 × 13 in ID
  // (outside …)" for "SW RSC 12 × 9 × 13 ID"), so the size prints once: as the heading when
  // nobody typed a title, else as the first line under the typed one.
  const typed = q.title.trim();
  const full = d?.lines[0];
  const title = typed || full || d?.title || q.description;
  const lines = (
    d
      ? typed || full === undefined
        ? d.lines
        : d.lines.slice(1)
      : q.description && q.description !== title
        ? [q.description]
        : []
  ).filter((l) => l.trim() !== "" && l !== title);
  const breaks = copyBreaks(q);
  const perM = q.copy.priceUnit === "per_m";
  const unitWord = perM ? "per M" : "each";
  const delivered = showDelivered && q.copy.showDelivered;
  // What a pallet costs is a price: null for staff without prices.view, who don't print copies.
  const palletPrice = breaks.length === 0 ? null : q.copy.palletPrice;
  const palletSize = q.copy.palletSize.trim();
  // One column past Quantity for each price shown, the unit and the total.
  const priceColumns = 3 + (showDelivered ? 1 : 0) + (showUsd ? 1 : 0);
  const pallets = breaks.flatMap((b) => {
    const count = palletsFor(b.quantity, perPallet);
    return count === null ? [] : [{ seq: b.seq, quantity: b.quantity, count }];
  });
  const palletRows = palletPrice === null ? 0 : palletPrice > 0 && pallets.length > 0 ? 2 : 1;
  const rowCount = Math.max(1, breaks.length + oneTime.length + palletRows);
  const empty = breaks.length === 0 && oneTime.length === 0;

  const lead = (
    <>
      <td rowSpan={rowCount} className="py-1.5 pr-2 align-top">
        {/* Our ref (else the quote number), and under it what the customer calls the item. */}
        {q.copy.ourRef !== "" ? (
          <div>{q.copy.ourRef}</div>
        ) : (
          <div className="font-mono">{q.reference}</div>
        )}
        {q.copy.yourRef !== "" && <div>{q.copy.yourRef}</div>}
      </td>
      <td rowSpan={rowCount} className="py-1.5 pr-2 align-top">
        <div className="font-semibold">
          {index !== null && <span className="text-muted-foreground mr-1.5">{index}.</span>}
          {title}
        </div>
        {lines.map((l, i) => (
          // Lines can repeat; their position keeps them distinct.
          <div key={i} className="text-muted-foreground">
            {l}
          </div>
        ))}
        {q.customerNotes.trim() !== "" && (
          <div className="mt-1 whitespace-pre-wrap break-words">{q.customerNotes}</div>
        )}
      </td>
      <td rowSpan={rowCount} className="py-1.5 pr-2 align-top">
        {q.copy.join}
      </td>
      <td rowSpan={rowCount} className="py-1.5 pr-2 align-top">
        {q.copy.printed || printedText(d)}
      </td>
    </>
  );
  const cadPrice = (v: number | null) =>
    perM ? cadTotal(v === null ? null : v * 1000) : cadUnit(v);
  const usdPrice = (v: number | null) =>
    perM ? usdTotal(v === null ? null : v * 1000) : usdUnit(v);

  return (
    <tbody className="border-b tabular-nums break-inside-avoid">
      {empty && (
        <tr>
          {lead}
          <td
            colSpan={4 + (showDelivered ? 1 : 0) + (showUsd ? 1 : 0)}
            className="text-muted-foreground py-1.5"
          >
            No prices on this quote yet.
          </td>
        </tr>
      )}
      {breaks.map((b, i) => (
        <tr key={b.seq}>
          {i === 0 && lead}
          <td className="py-1.5 pr-2 text-right">{formatInteger(b.quantity)}</td>
          <td className="py-1.5 pr-2 text-right">{cadPrice(b.unitPrice)}</td>
          {showDelivered && (
            <td className="py-1.5 pr-2 text-right">
              {delivered && b.deliveredUnitPrice !== null ? cadPrice(b.deliveredUnitPrice) : ""}
            </td>
          )}
          {showUsd && (
            <td className="py-1.5 pr-2 text-right">
              {usdPrice(b.unitPrice === null ? null : roundUnitPrice(b.unitPrice / usdSell))}
            </td>
          )}
          <td className="py-1.5 pr-2">{unitWord}</td>
          <td className="py-1.5 text-right">{cadTotal(b.total)}</td>
        </tr>
      ))}
      {palletPrice === 0 && (
        <tr>
          <td colSpan={1 + priceColumns} className="py-1.5">
            Pallets included
          </td>
        </tr>
      )}
      {palletPrice !== null && palletPrice > 0 && (
        <tr>
          <td className="py-1.5 pr-2 text-right">
            {palletSize !== "" ? `${palletSize} pallets` : "Pallets"}{" "}
            <span className="text-muted-foreground">(extra)</span>
          </td>
          <td className="py-1.5 pr-2 text-right">{cadTotal(palletPrice)}</td>
          {showDelivered && <td />}
          {showUsd && <td className="py-1.5 pr-2 text-right">{usdTotal(palletPrice / usdSell)}</td>}
          <td colSpan={2} className="py-1.5">
            per pallet
          </td>
        </tr>
      )}
      {palletPrice !== null && palletPrice > 0 && pallets.length > 0 && (
        <tr>
          <td colSpan={1 + priceColumns} className="text-muted-foreground pb-1.5">
            <span className="flex flex-wrap justify-end gap-x-3">
              {pallets.map((p) => (
                <span key={p.seq} className="whitespace-nowrap">
                  {formatInteger(p.quantity)}: {countPallets(p.count)},{" "}
                  {cadTotal(palletTotal(p.count, palletPrice))}
                </span>
              ))}
            </span>
          </td>
        </tr>
      )}
      {oneTime.map((c, i) => (
        <tr key={c.key}>
          {breaks.length === 0 && i === 0 && lead}
          <td className="py-1.5 pr-2 text-right">
            {c.label} <span className="text-muted-foreground whitespace-nowrap">(one-time)</span>
          </td>
          {c.toConfirm ? (
            <td colSpan={priceColumns} className="py-1.5 text-right">
              To be confirmed
            </td>
          ) : (
            <>
              <td className="py-1.5 pr-2 text-right">{cadTotal(c.amount)}</td>
              {showDelivered && <td />}
              {showUsd && (
                <td className="py-1.5 pr-2 text-right">{usdTotal(c.amount / usdSell)}</td>
              )}
              <td className="py-1.5 pr-2">lot</td>
              <td className="py-1.5 text-right">{cadTotal(c.amount)}</td>
            </>
          )}
        </tr>
      ))}
    </tbody>
  );
}
