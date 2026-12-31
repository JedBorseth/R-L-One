import type { InvoiceSummary } from "@rl-one/domain";
import { TriangleAlertIcon } from "lucide-react";

/**
 * Warns that an invoice takes off a deposit whose own invoice is still to issue: the customer
 * would be credited with money nobody has billed them for.
 */
export function DepositNotIssuedNote({
  deposits,
  invoices,
}: {
  /** The deposit invoices still to issue. */
  readonly deposits: ReadonlyArray<number>;
  /** The invoices that take them off, when more than one is being issued. */
  readonly invoices?: ReadonlyArray<number>;
}) {
  const one = deposits.length === 1;
  return (
    <div
      role="note"
      aria-label="Deposit warning"
      className="bg-warning-soft text-warning-ink flex gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p>
        {invoices === undefined
          ? "This invoice takes"
          : `${invoices.length === 1 ? "Invoice" : "Invoices"} ${invoices.join(", ")} ${invoices.length === 1 ? "takes" : "take"}`}{" "}
        off {one ? "deposit invoice" : "deposit invoices"} {deposits.join(", ")}, still to issue:
        the customer hasn't been billed for {one ? "it" : "them"} yet. Issue the{" "}
        {one ? "deposit" : "deposits"} first, or together with this.
      </p>
    </div>
  );
}

/** The deposits the invoices take off that are not issued and are not being issued with them. */
export function DepositsNotIssued({ rows }: { readonly rows: ReadonlyArray<InvoiceSummary> }) {
  const issuing = new Set(rows.map((r) => r.invoiceNo));
  const early = rows
    .map((r) => ({ ...r, waiting: r.depositsNotIssued.filter((no) => !issuing.has(no)) }))
    .filter((r) => r.waiting.length > 0);
  if (early.length === 0) return null;
  const deposits = [...new Set(early.flatMap((r) => r.waiting))];
  return (
    <DepositNotIssuedNote
      deposits={deposits}
      {...(rows.length === 1 ? {} : { invoices: early.map((r) => r.invoiceNo) })}
    />
  );
}
