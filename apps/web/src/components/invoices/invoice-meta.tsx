import type {
  InvoiceDetail,
  InvoiceLine,
  InvoiceStatus,
  InvoiceSummary,
  InvoiceTax,
  InvoiceType,
} from "@rl-one/domain";
import { FileMinusIcon, FilePenLineIcon, FileTextIcon } from "lucide-react";
import type { ComponentType } from "react";
import { StatusBadge, type Tone } from "@/components/app/page";
import type { FacetOption } from "@/components/data-table/features";
import { formatDate, formatInteger, formatMoney, formatNumber, formatRate } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Labels, tones and sign rules shared by the invoice register and the invoice sheet. */

export const statusMeta: Record<InvoiceStatus, { label: string; tone: Tone; hint: string }> = {
  pending: {
    label: "To issue",
    tone: "warning",
    hint: "Raised, not yet issued by accounting",
  },
  issued: { label: "Issued", tone: "info", hint: "Issued, waiting to be posted to QuickBooks" },
  posted: { label: "Posted", tone: "success", hint: "Posted to QuickBooks" },
  void: { label: "Void", tone: "neutral", hint: "Cancelled before it was issued" },
};

export const typeMeta: Record<
  InvoiceType,
  { label: string; short: string; icon: ComponentType<{ className?: string }> }
> = {
  invoice: { label: "Invoice", short: "Invoice", icon: FileTextIcon },
  manual_invoice: { label: "Manual invoice", short: "Manual", icon: FilePenLineIcon },
  credit_note: { label: "Credit note", short: "Credit", icon: FileMinusIcon },
};

export const statusOptions: ReadonlyArray<FacetOption> = (
  ["pending", "issued", "posted", "void"] as const
).map((value) => ({ value, label: statusMeta[value].label }));

export const typeOptions: ReadonlyArray<FacetOption> = (
  ["invoice", "manual_invoice", "credit_note"] as const
).map((value) => ({ value, label: typeMeta[value].label, icon: typeMeta[value].icon }));

export function InvoiceStatusBadge({ status }: { readonly status: InvoiceStatus }) {
  const meta = statusMeta[status];
  return <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>;
}

/** The document type: a quiet outlined chip, since type is not a state. */
export function InvoiceTypeBadge({ type }: { readonly type: InvoiceType }) {
  const meta = typeMeta[type];
  const Icon = meta.icon;
  return (
    <span
      className={cn(
        "inline-flex h-[22px] items-center gap-1 rounded-md border px-1.5 text-xs font-medium whitespace-nowrap",
        type === "credit_note"
          ? "border-dashed text-muted-foreground"
          : "text-foreground/80 border-border",
      )}
    >
      <Icon className="size-3.5 opacity-70" />
      {meta.short}
    </span>
  );
}

/** Credit notes carry positive money; their type makes them count against sales. */
export const signOf = (invoice: Pick<InvoiceSummary, "type">) =>
  invoice.type === "credit_note" ? -1 : 1;

/**
 * Money with a credit note's sign applied: "−$1,234.50" in the muted ink. Null (an amount
 * the user may not see) shows a dash.
 */
export function SignedMoney({
  value,
  credit,
  className,
}: {
  readonly value: number | null;
  readonly credit: boolean;
  readonly className?: string;
}) {
  return (
    <span className={cn("tabular", credit && "text-muted-foreground", className)}>
      {value === null ? "—" : credit && value !== 0 ? `−${formatMoney(value)}` : formatMoney(value)}
    </span>
  );
}

/**
 * What the invoice says about the shipment and its references (SOPe002): despatch date,
 * haulier, note number, weights, volume, stillages and a credit note's own reference. Only
 * the facts it has.
 */
export const shipmentFacts = (inv: InvoiceDetail): ReadonlyArray<readonly [string, string]> => {
  const facts: Array<readonly [string, string]> = [];
  if (inv.despatchedOn) facts.push(["Shipped on", formatDate(inv.despatchedOn)]);
  if (inv.haulier) facts.push(["Haulier", inv.haulier]);
  if (inv.noteNo) facts.push(["Note no.", inv.noteNo]);
  if (inv.creditRef) facts.push(["Credit ref.", inv.creditRef]);
  if (inv.grossWeight !== null) facts.push(["Gross weight", `${formatNumber(inv.grossWeight)} lb`]);
  if (inv.netWeight !== null) facts.push(["Net weight", `${formatNumber(inv.netWeight)} lb`]);
  if (inv.volume !== null) facts.push(["Volume", `${formatNumber(inv.volume)} ft³`]);
  if (inv.stillages !== null) facts.push(["Stillages", formatInteger(inv.stillages)]);
  return facts;
};

/** "+10% plussage · 5% discount", "Price credit", or null for a plain line. */
export const lineAdjustments = (line: InvoiceLine): string | null => {
  const parts = [
    line.priceCredit ? "Price credit" : null,
    line.plussagePct > 0 ? `+${formatNumber(line.plussagePct)}% plussage` : null,
    line.discountPct > 0 ? `${formatNumber(line.discountPct)}% discount` : null,
  ].filter((p): p is string => p !== null);
  return parts.length === 0 ? null : parts.join(" · ");
};

/**
 * The pallets a line moved stock on, for staff screens (not the printed invoice): "Pallets
 * 12 (300), 13 (200)", or null when it moved none.
 */
export const linePallets = (line: InvoiceLine): string | null =>
  line.pallets.length === 0
    ? null
    : `${line.pallets.length === 1 ? "Pallet" : "Pallets"} ${line.pallets
        .map((p) => `${p.palletId} (${formatNumber(p.quantity)})`)
        .join(", ")}`;

/**
 * How one line of an invoice's tax summary reads: "GST 5%", "PST 7%", "No tax". A code that is
 * not split prints its description, which often names the rate already ("HST 13%").
 */
export const invoiceTaxLabel = (tax: Pick<InvoiceTax, "name" | "ratePct">): string =>
  tax.name === "No tax" || tax.name.includes("%")
    ? tax.name
    : `${tax.name} ${formatRate(tax.ratePct)}%`;
