import { useAtomSet } from "@effect/atom-react";
import type { InvoiceSummary } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { Loader2Icon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import { invoicesKey, markInvoicesExportedMutation } from "@/rpc/invoices";

/**
 * Invoices accounting was given (in an export file, or by posting them) that changed afterwards:
 * QuickBooks has the old values until someone keys the new ones.
 */

/** Returns a function that notes these as corrected in QuickBooks; true when saved. */
export function useMarkCorrected() {
  const mark = useAtomSet(markInvoicesExportedMutation, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const corrected = async (invoiceNos: ReadonlyArray<number>) => {
    setBusy(true);
    const exit = await mark({
      payload: { invoiceNos, corrected: true },
      reactivityKeys: [invoicesKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        invoiceNos.length === 1
          ? `${invoiceNos[0]} noted as corrected in QuickBooks`
          : `${invoiceNos.length} documents noted as corrected in QuickBooks`,
      );
      return true;
    }
    toast.error(describeExit(exit));
    return false;
  };
  return { busy, corrected };
}

export function ChangedSinceExportNote({ invoice }: { readonly invoice: InvoiceSummary }) {
  const { busy, corrected } = useMarkCorrected();
  const { canCall } = useAccess();
  if (!invoice.changedSinceExport || invoice.exportedAt === null) return null;
  return (
    <div
      role="note"
      className="bg-warning-soft text-warning-ink flex flex-wrap items-center gap-3 rounded-lg px-3 py-2.5 text-sm"
    >
      <RefreshCwIcon className="size-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">
        {invoice.status === "void" ? "Voided" : "Amended"} after accounting was given it on{" "}
        {endOn(dateTime(invoice.exportedAt))} If it is in QuickBooks,{" "}
        {invoice.status === "void" ? "take it out" : "correct it"} there.
      </p>
      {canCall("markInvoicesExported") && (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void corrected([invoice.invoiceNo])}
        >
          {busy && <Loader2Icon className="animate-spin" />}
          Corrected in QuickBooks
        </Button>
      )}
    </div>
  );
}
