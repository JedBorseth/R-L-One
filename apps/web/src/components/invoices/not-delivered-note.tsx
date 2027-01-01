import {
  type InvoiceSummary,
  type NotDeliveredYet,
  notDeliveredText,
  waitsOnSupplier,
} from "@rl-one/domain";
import { ClockIcon, TriangleAlertIcon } from "lucide-react";
import { DespatchLink, PurchaseOrderLink, TripLink } from "@/components/links";
import { cn } from "@/lib/utils";

/** Where to look, for one invoice: the PO or trip named in the text, else its BOL. */
function Where({ of }: { readonly of: NotDeliveredYet }) {
  if (waitsOnSupplier(of) && of.poNo !== null)
    return <PurchaseOrderLink poNo={of.poNo}>PO {of.poNo}</PurchaseOrderLink>;
  if (of.tripNo !== null) return <TripLink tripNo={of.tripNo} tripDate={null} />;
  return <DespatchLink despatchNo={of.despatchNo}>BOL {of.despatchNo}</DespatchLink>;
}

/** The invoices whose goods nobody recorded as delivered, by what they wait for. */
const byKind = (rows: ReadonlyArray<InvoiceSummary>) => {
  const kinds = new Map<
    NotDeliveredYet["kind"],
    { readonly of: NotDeliveredYet; readonly invoiceNos: Array<number> }
  >();
  for (const { invoiceNo, notDelivered } of rows) {
    if (notDelivered == null) continue;
    const kind = kinds.get(notDelivered.kind) ?? { of: notDelivered, invoiceNos: [] };
    kind.invoiceNos.push(invoiceNo);
    kinds.set(notDelivered.kind, kind);
  }
  return [...kinds.values()];
};

/**
 * Says which of the invoices bill goods the customer is not known to have yet, and why
 * (docs/transport.md, "Not delivered yet"). Invoicing at shipping is the usual way, so it only
 * tells; a supplier who has not delivered is a warning, as the quantity may still turn out wrong.
 * It never stops one being issued.
 */
export function NotDeliveredNote({
  rows,
  supplierOnly = false,
}: {
  readonly rows: ReadonlyArray<InvoiceSummary>;
  /** Off the Issue window: only what may bill a wrong quantity. */
  readonly supplierOnly?: boolean;
}) {
  const kinds = byKind(rows).filter((k) => !supplierOnly || waitsOnSupplier(k.of));
  if (kinds.length === 0) return null;
  const warns = kinds.some((k) => waitsOnSupplier(k.of));
  const Icon = warns ? TriangleAlertIcon : ClockIcon;
  const [only] = kinds;
  return (
    <div
      role="note"
      aria-label="Not delivered yet"
      className={cn(
        "flex gap-2 rounded-lg px-3 py-2.5 text-sm",
        warns ? "bg-warning-soft text-warning-ink" : "bg-muted/50",
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="grid min-w-0 gap-1">
        {rows.length === 1 && only ? (
          <p>
            {notDeliveredText(only.of)}. See <Where of={only.of} />.
          </p>
        ) : (
          kinds.map(({ of, invoiceNos }) => (
            <p key={of.kind}>
              <strong className="font-semibold">{invoiceNos.join(", ")}</strong>:{" "}
              {notDeliveredText(of, true)}.
            </p>
          ))
        )}
        {warns && (
          <p>
            It bills the quantity on the BOL. If the PO closes with less received, a pending invoice
            is lowered by itself; an issued one needs a credit note.
          </p>
        )}
      </div>
    </div>
  );
}
