import type { CompanySettings, InvoiceDetail, InvoicePriceUnit } from "@rl-one/domain";
import { Fragment, type ReactNode } from "react";
import {
  AddressBlock,
  FactList,
  Letterhead,
  PrintSheet,
  SectionHeading,
} from "@/components/print/print-page";
import {
  amount,
  formatDate,
  formatInteger,
  formatNumber,
  formatRate,
  linePrice,
} from "@/lib/format";
import { invoiceTaxLabel, lineAdjustments, shipmentFacts } from "./invoice-meta";

/**
 * An invoice or credit note as the customer gets it: the account and delivery addresses, the
 * lines with their prices, goods, each tax on its own line (GST and PST apart) and the
 * total, the due date (from the customer's terms) and where to pay, under RL Packaging's own
 * address and tax registrations (Setup > Company). Printing it changes nothing: an invoice is
 * issued, not printed (docs/departures.md). A reprint is marked "Copy". A line
 * marked `spaceBefore` prints with a blank gap above it, set while the invoice is pending.
 * Each line's Tax column spells out its tax ("GST 5%", "GST 5% + PST 7%"), since a line's
 * tax code can differ from the customer's; OrderlineBOX printed only the code letter.
 */

/**
 * A line's Tax cell: the taxes its code charges, from the invoice's tax summary, joined with
 * " + "; else its rate, else "—" when it bears no tax.
 */
const lineTaxText = (inv: InvoiceDetail, l: InvoiceDetail["lines"][number]) => {
  const names = [
    ...new Set(
      inv.taxes
        .filter((t) => l.taxCode !== null && t.taxCode === l.taxCode)
        .map((t) => (t.ratePct > 0 ? invoiceTaxLabel(t) : t.name)),
    ),
  ];
  if (names.length > 0) return names.join(" + ");
  return l.taxRatePct === 0 && l.taxValue === 0 ? "—" : `${formatRate(l.taxRatePct)}%`;
};

/** RL Packaging's postal address from Setup > Company, one line each. */
export const companyAddressLines = (company: CompanySettings) =>
  [
    ...company.addressLines,
    [company.city, company.region, company.postcode].filter(Boolean).join(" "),
    company.country,
  ].filter(Boolean);

export const documentTitle = (type: InvoiceDetail["type"]) =>
  type === "credit_note" ? "Credit note" : "Invoice";

/** "per 1,000", "each", "lot": how a line's price reads. */
export const perText = (unit: InvoicePriceUnit | undefined) => {
  if (!unit) return "";
  if (unit.perValue === 0) return "lot";
  if (unit.perValue === 1) return "each";
  return `per ${formatInteger(unit.perValue)}`;
};

const statusBanner = (inv: InvoiceDetail) => {
  if (inv.status === "void") return "Void: this document was cancelled and is not payable.";
  if (inv.status === "pending")
    return `Draft: this ${documentTitle(inv.type).toLowerCase()} has not been issued yet.`;
  return null;
};

export function InvoiceDocument({
  invoice: inv,
  company = null,
  copy = false,
}: {
  readonly invoice: InvoiceDetail;
  /** RL Packaging's details; null prints the logo and name only. */
  readonly company?: CompanySettings | null;
  /** A reprint: marked "Copy" so it is not taken for a second original. */
  readonly copy?: boolean;
}) {
  const title = documentTitle(inv.type);
  const credit = inv.type === "credit_note";
  const units = new Map(inv.priceUnits.map((u) => [u.code, u]));
  const banner = statusBanner(inv);
  // The tax codes' registration numbers, then the company's for any tax they don't name.
  const byName = new Map(
    inv.taxes.filter((t) => t.registrationNo).map((t) => [t.name, t.registrationNo]),
  );
  for (const r of company?.taxRegistrations ?? []) {
    if (!byName.has(r.name)) byName.set(r.name, r.number);
  }
  const registrations = [...byName.entries()];
  // A line names its own order and PO when the invoice covers several, or its PO differs.
  const lineRef = (l: InvoiceDetail["lines"][number]) =>
    [
      l.customerRef && `Your ref ${l.customerRef}`,
      l.customerPo && l.customerPo !== inv.customerPo && `Your PO ${l.customerPo}`,
      inv.salesOrderNo === null && l.orderNo !== null && `Our order ${l.orderNo}`,
    ]
      .filter(Boolean)
      .join(" · ");
  const companyName = company?.name || "RL Packaging";
  const companyAddress = company ? companyAddressLines(company) : [];
  const companyLines = company
    ? [
        ...companyAddress,
        [company.phone && `Tel. ${company.phone}`, company.email].filter(Boolean).join(" · "),
      ].filter(Boolean)
    : [];
  return (
    <PrintSheet label={`${title} ${inv.invoiceNo}`} className="relative space-y-5 text-[12px]">
      {copy && (
        <p
          className="border-foreground absolute top-0 left-1/2 -translate-x-1/2 rounded-sm border-2 px-4 py-0.5 text-[15px] font-bold tracking-[0.3em] uppercase"
          data-testid="copy-mark"
        >
          Copy
        </p>
      )}
      <Letterhead
        title={copy ? `${title} (copy)` : title}
        subtitle={
          credit && inv.creditedInvoiceNo !== null
            ? `Against invoice ${inv.creditedInvoiceNo}`
            : undefined
        }
        from={
          companyLines.length > 0 ? (
            <address className="text-muted-foreground text-[11px] leading-snug not-italic">
              <div className="text-foreground font-semibold">{companyName}</div>
              {companyLines.map((line) => (
                <div key={line}>{line}</div>
              ))}
            </address>
          ) : undefined
        }
      >
        <FactList
          className="ml-auto w-fit max-w-[22rem] text-[12px] [&_dd]:wrap-anywhere"
          facts={[
            [`${title} no.`, <span className="font-mono">{inv.invoiceNo}</span>],
            ["Date", formatDate(inv.invoiceDate)],
            ["Account", inv.customerCode],
            ...(inv.customerPo ? [["Your PO", inv.customerPo] as const] : []),
            ...(inv.salesOrderNo !== null
              ? [["Our order", String(inv.salesOrderNo)] as const]
              : []),
            ...(inv.despatchNo !== null ? [["BOL", String(inv.despatchNo)] as const] : []),
            ...(inv.paymentTerms ? [["Terms", inv.paymentTerms] as const] : []),
            ...(inv.dueOn !== null ? [["Due", formatDate(inv.dueOn)] as const] : []),
            ...shipmentFacts(inv),
          ]}
        />
      </Letterhead>

      {banner && (
        <p className="border-foreground rounded-sm border-2 px-3 py-1.5 text-center text-[13px] font-semibold tracking-[0.04em] uppercase">
          {banner}
        </p>
      )}

      <div className="grid grid-cols-2 gap-6">
        <div>
          <SectionHeading>{credit ? "Credit to" : "Bill to"}</SectionHeading>
          <AddressBlock address={inv.invoiceAddress} />
          {inv.customerTaxNumber && (
            <div className="text-muted-foreground mt-1">Your tax no. {inv.customerTaxNumber}</div>
          )}
        </div>
        <div>
          <SectionHeading>Shipped to</SectionHeading>
          <AddressBlock address={inv.deliveryAddress ?? inv.invoiceAddress} />
        </div>
      </div>

      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-foreground border-b-2 text-[11px] tracking-[0.04em] uppercase">
            <th className="py-1 pr-2 font-semibold">Item</th>
            <th className="py-1 pr-2 text-right font-semibold">Quantity</th>
            <th className="py-1 pr-2 text-right font-semibold">Price</th>
            <th className="py-1 pr-2 text-right font-semibold">Tax</th>
            <th className="py-1 text-right font-semibold">Amount</th>
          </tr>
        </thead>
        <tbody>
          {inv.lines.map((l, index) => (
            <Fragment key={l.id}>
              {/* A gap staff asked for above the line (layout only); none above the first. */}
              {l.spaceBefore && index > 0 && (
                <tr data-testid="line-gap">
                  <td colSpan={5} className="h-6" />
                </tr>
              )}
              <tr className="border-foreground/20 border-b align-top break-inside-avoid">
                <td className="py-1.5 pr-2 wrap-anywhere">
                  <div className="font-medium">{l.description || "—"}</div>
                  {(l.partNo || l.isCharge || lineAdjustments(l)) && (
                    <div className="text-muted-foreground text-[11px]">
                      {[l.partNo, l.isCharge && "Charge", lineAdjustments(l)]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  )}
                  {lineRef(l) && (
                    <div className="text-muted-foreground text-[11px]" data-testid="line-ref">
                      {lineRef(l)}
                    </div>
                  )}
                </td>
                <td className="py-1.5 pr-2 text-right tabular">{formatNumber(l.quantity)}</td>
                <td className="py-1.5 pr-2 text-right whitespace-nowrap tabular">
                  {linePrice(l.price, l.isCharge ? 0 : (units.get(l.priceUnitCode)?.perValue ?? 1))}
                  <span className="text-muted-foreground ml-1 text-[10px]">
                    {perText(units.get(l.priceUnitCode))}
                  </span>
                </td>
                <td className="text-muted-foreground py-1.5 pr-2 text-right whitespace-nowrap tabular">
                  {lineTaxText(inv, l)}
                </td>
                <td className="py-1.5 text-right font-medium whitespace-nowrap tabular">
                  {amount(l.goodsValue)}
                </td>
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>

      <div className="flex items-start justify-between gap-8 break-inside-avoid">
        <div className="min-w-0 max-w-[55%] space-y-2">
          {inv.narrative && (
            <div>
              <SectionHeading>{credit ? "Reason" : "Notes"}</SectionHeading>
              <p className="wrap-anywhere whitespace-pre-line">{inv.narrative}</p>
            </div>
          )}
          {credit && inv.returnGoods && <p>Goods returned.</p>}
          {!credit && company && (
            <div data-testid="remit-to">
              <SectionHeading>Remit to</SectionHeading>
              <address className="not-italic">
                <div className="font-medium">{companyName}</div>
                {companyAddress.map((line) => (
                  <div key={line}>{line}</div>
                ))}
              </address>
              {company.paymentInstructions && (
                <p className="mt-1 whitespace-pre-line">{company.paymentInstructions}</p>
              )}
              {inv.dueOn !== null && (
                <p className="mt-1 font-medium">
                  Payment due by {formatDate(inv.dueOn)}, quoting invoice {inv.invoiceNo}.
                </p>
              )}
            </div>
          )}
        </div>
        <dl className="ml-auto w-72 shrink-0 space-y-1">
          <TotalRow label="Goods" value={amount(inv.goodsTotal)} />
          {inv.taxes.map((t) => (
            <TotalRow
              key={`${t.taxCode}-${t.name}-${t.ratePct}`}
              label={
                <>
                  {invoiceTaxLabel(t)}
                  <span className="text-muted-foreground ml-1 text-[10px]">
                    on {amount(t.goodsValue)}
                  </span>
                </>
              }
              value={amount(t.taxValue)}
            />
          ))}
          <div className="border-foreground border-t-2 pt-1">
            <TotalRow
              label={<span className="font-semibold">{credit ? "Total credit" : "Total due"}</span>}
              value={
                <span className="text-[14px] font-bold">
                  {amount(inv.total)} {inv.currencyCode}
                </span>
              }
            />
          </div>
        </dl>
      </div>

      <footer className="border-foreground/30 text-muted-foreground space-y-0.5 border-t pt-2 text-[10px]">
        {registrations.length > 0 && (
          <p>{registrations.map(([name, no]) => `${name} registration no. ${no}`).join(" · ")}</p>
        )}
        <p>
          {companyName} · {title} {inv.invoiceNo} · {formatDate(inv.invoiceDate)}
          {copy && " · Copy"}
        </p>
      </footer>
    </PrintSheet>
  );
}

function TotalRow({ label, value }: { readonly label: ReactNode; readonly value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt>{label}</dt>
      <dd className="tabular">{value}</dd>
    </div>
  );
}
