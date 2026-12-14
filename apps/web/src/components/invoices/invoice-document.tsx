import type { InvoiceDetail, InvoicePriceUnit } from "@rl-one/domain";
import type { ReactNode } from "react";
import {
  AddressBlock,
  FactList,
  Letterhead,
  PrintSheet,
  SectionHeading,
} from "@/components/print/print-page";
import { formatDate, formatInteger, formatNumber, money, price } from "@/lib/format";

/**
 * An invoice or credit note as the customer gets it: the account and delivery addresses, the
 * lines with their prices, goods, each tax on its own line (GST and PST apart) and the
 * total. Printing it changes nothing: an invoice is issued, not printed
 * (docs/orderline-departures.md).
 */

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

export function InvoiceDocument({ invoice: inv }: { readonly invoice: InvoiceDetail }) {
  const title = documentTitle(inv.type);
  const credit = inv.type === "credit_note";
  const units = new Map(inv.priceUnits.map((u) => [u.code, u]));
  const banner = statusBanner(inv);
  const registrations = [
    ...new Map(
      inv.taxes.filter((t) => t.registrationNo).map((t) => [t.name, t.registrationNo]),
    ).entries(),
  ];
  return (
    <PrintSheet label={`${title} ${inv.invoiceNo}`} className="space-y-5 text-[12px]">
      <Letterhead
        title={title}
        subtitle={
          credit && inv.creditedInvoiceNo !== null
            ? `Against invoice ${inv.creditedInvoiceNo}`
            : undefined
        }
      >
        <FactList
          className="ml-auto w-fit text-[12px]"
          facts={[
            [`${title} no.`, <span className="font-mono">{inv.invoiceNo}</span>],
            ["Date", formatDate(inv.invoiceDate)],
            ["Account", inv.customerCode],
            ...(inv.customerPo ? [["Your PO", inv.customerPo] as const] : []),
            ...(inv.salesOrderNo !== null
              ? [["Our order", String(inv.salesOrderNo)] as const]
              : []),
            ...(inv.despatchNo !== null
              ? [["Despatch note", String(inv.despatchNo)] as const]
              : []),
            ...(inv.paymentTerms ? [["Terms", inv.paymentTerms] as const] : []),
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
          {inv.lines.map((l) => (
            <tr key={l.id} className="border-foreground/20 border-b align-top break-inside-avoid">
              <td className="py-1.5 pr-2">
                <div className="font-medium">{l.description || "—"}</div>
                {(l.partNo || l.isCharge) && (
                  <div className="text-muted-foreground text-[11px]">
                    {[l.partNo, l.isCharge && "Charge"].filter(Boolean).join(" · ")}
                  </div>
                )}
              </td>
              <td className="py-1.5 pr-2 text-right tabular">{formatNumber(l.quantity)}</td>
              <td className="py-1.5 pr-2 text-right whitespace-nowrap tabular">
                {price(l.price)}
                <span className="text-muted-foreground ml-1 text-[10px]">
                  {perText(units.get(l.priceUnitCode))}
                </span>
              </td>
              <td className="text-muted-foreground py-1.5 pr-2 text-right whitespace-nowrap tabular">
                {l.taxRatePct === 0 && l.taxValue === 0 ? "—" : `${formatNumber(l.taxRatePct)}%`}
              </td>
              <td className="py-1.5 text-right font-medium whitespace-nowrap tabular">
                {money(l.goodsValue)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="flex items-start justify-between gap-8 break-inside-avoid">
        <div className="max-w-[55%] space-y-2">
          {inv.narrative && (
            <div>
              <SectionHeading>{credit ? "Reason" : "Notes"}</SectionHeading>
              <p className="whitespace-pre-line">{inv.narrative}</p>
            </div>
          )}
          {credit && inv.returnGoods && <p>Goods returned.</p>}
        </div>
        <dl className="ml-auto w-72 space-y-1">
          <TotalRow label="Goods" value={money(inv.goodsTotal)} />
          {inv.taxes.map((t) => (
            <TotalRow
              key={`${t.taxCode}-${t.name}-${t.ratePct}`}
              label={
                <>
                  {t.name === "No tax" ? t.name : `${t.name} ${formatNumber(t.ratePct)}%`}
                  <span className="text-muted-foreground ml-1 text-[10px]">
                    on {money(t.goodsValue)}
                  </span>
                </>
              }
              value={money(t.taxValue)}
            />
          ))}
          <div className="border-foreground border-t-2 pt-1">
            <TotalRow
              label={<span className="font-semibold">{credit ? "Total credit" : "Total due"}</span>}
              value={
                <span className="text-[14px] font-bold">
                  {money(inv.total)} {inv.currencyCode}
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
          RL Packaging · {title} {inv.invoiceNo} · {formatDate(inv.invoiceDate)}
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
