import type {
  GoodsBack,
  InvoiceDetail,
  InvoiceLine,
  InvoiceSendMethod,
  InvoiceStatus,
  InvoiceSummary,
  InvoiceType,
  PriceCurrency,
} from "@rl-one/domain";
import { FileMinusIcon, FilePenLineIcon, FileTextIcon } from "lucide-react";
import type { ComponentType } from "react";
import { StatusBadge, type Tone } from "@/components/app/page";
import type { FacetOption } from "@/components/data-table/features";
import { formatMoneyIn, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Labels, tones and sign rules shared by the invoice register and the invoice sheet. */

export { invoiceTaxLabel, lineAdjustments, shipmentFacts, taxedGoods } from "./invoice-wording";

export const statusMeta: Record<InvoiceStatus, { label: string; tone: Tone; hint: string }> = {
  pending: {
    label: "To issue",
    tone: "warning",
    hint: "Raised, not yet issued by accounting",
  },
  issued: { label: "Issued", tone: "info", hint: "Issued, waiting to be posted to QuickBooks" },
  posted: { label: "Posted", tone: "success", hint: "Posted to QuickBooks" },
  void: { label: "Void", tone: "neutral", hint: "Cancelled: it counts for nothing" },
};

export const typeMeta: Record<
  InvoiceType,
  { label: string; short: string; icon: ComponentType<{ className?: string }> }
> = {
  invoice: { label: "Invoice", short: "Invoice", icon: FileTextIcon },
  manual_invoice: { label: "Manual invoice", short: "Manual", icon: FilePenLineIcon },
  credit_note: { label: "Credit note", short: "Credit", icon: FileMinusIcon },
};

/** What became of the goods a credit note credits. */
export const goodsBackLabel: Record<GoodsBack, string> = {
  not_returned: "Not returned",
  restocked: "Back in stock",
  scrapped: "Returned and scrapped",
  on_return: "On a return against its BOL",
};

export const sendMethodLabel: Record<InvoiceSendMethod, string> = {
  email: "Email",
  post: "Post",
  portal: "Customer portal",
  other: "Another way",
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

/** An amount as it counts, less than nothing on a credit note: a file's column adds up. */
export const signedValue = (invoice: Pick<InvoiceSummary, "type">, value: number | null) =>
  value === null || value === 0 ? value : signOf(invoice) * value;

/**
 * Money with a credit note's sign applied: "−$1,234.50" in the muted ink. Null (an amount
 * the user may not see) shows a dash.
 */
export function SignedMoney({
  value,
  credit,
  currency,
  className,
}: {
  readonly value: number | null;
  readonly credit: boolean;
  readonly currency: PriceCurrency;
  readonly className?: string | undefined;
}) {
  return (
    <span className={cn("tabular", credit && "text-muted-foreground", className)}>
      {credit && value !== null && value !== 0 ? "−" : ""}
      {formatMoneyIn(value, currency)}
    </span>
  );
}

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

/** Held for a price dispute, its own or its order's: it can't be issued. */
export const isHeld = (invoice: InvoiceSummary) =>
  invoice.status === "pending" && (invoice.priceHold !== null || invoice.heldOrderNos.length > 0);

export const canHold = (invoice: InvoiceSummary) =>
  invoice.status === "pending" && invoice.type !== "credit_note" && invoice.priceHold === null;

/** An issued or posted document is one the customer can have been sent. */
export const canMarkSent = (invoice: Pick<InvoiceSummary, "status">) =>
  invoice.status === "issued" || invoice.status === "posted";

export const canCredit = (invoice: InvoiceSummary) =>
  invoice.type !== "credit_note" && canMarkSent(invoice);

/**
 * A pending manual invoice can be voided, and a credit note until accounting posts it. A despatch
 * invoice is cancelled with its despatch, and an issued invoice is corrected by a credit note.
 */
export const canVoid = (invoice: InvoiceSummary) =>
  (invoice.type !== "invoice" && invoice.status === "pending") ||
  (invoice.type === "credit_note" && invoice.status === "issued");

/**
 * A pending invoice can be corrected before accounting issues it. An issued one is amended or
 * credited, and a credit note is voided and raised again.
 */
export const canEditInvoice = (invoice: InvoiceDetail) =>
  invoice.type !== "credit_note" && invoice.status === "pending";

/** Issued and not posted yet (PCKs025); a posted invoice is corrected by a credit note. */
export const canAmendInvoice = (invoice: InvoiceDetail) => invoice.status === "issued";
