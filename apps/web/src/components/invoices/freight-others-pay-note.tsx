import { type InvoiceSummary, othersPayFreightText } from "@rl-one/domain";
import { TriangleAlertIcon } from "lucide-react";
import { DespatchLink } from "@/components/links";

/**
 * Says which of the invoices bill freight on a Collect or Third party load, and why when somebody
 * gave a reason (docs/transport.md, "Freight"): an invoice may be older than that question, or its load's terms
 * may have been wrong all along. It only tells: a reason is asked for where the freight is set.
 */
export function FreightOthersPayNote({ rows }: { readonly rows: ReadonlyArray<InvoiceSummary> }) {
  const billed = rows.flatMap(({ invoiceNo, freightOthersPay: of }) =>
    of == null ? [] : [{ invoiceNo, of }],
  );
  if (billed.length === 0) return null;
  return (
    <div
      role="note"
      aria-label="Freight somebody else pays"
      className="bg-warning-soft text-warning-ink flex gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="grid min-w-0 gap-1">
        {billed.map(({ invoiceNo, of }) => (
          <p key={invoiceNo}>
            {rows.length > 1 && (
              <>
                <strong className="font-semibold">{invoiceNo}</strong>:{" "}
              </>
            )}
            {othersPayFreightText(of.freightTerms)}.{" "}
            {of.reason === "" ? "Nobody said why it is billed." : `Billed because: ${of.reason}.`}{" "}
            See <DespatchLink despatchNo={of.despatchNo}>BOL {of.despatchNo}</DespatchLink>.
          </p>
        ))}
      </div>
    </div>
  );
}
