import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ReceiptTextIcon } from "lucide-react";
import { NextStep } from "@/components/app/next-step";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { queryIf } from "@/rpc/allowed";
import { unallocatedReceiptsAtom } from "@/rpc/supplier-invoices";

/**
 * On a purchase order or a goods receipt: what it received isn't on a supplier invoice yet.
 * Only for staff who match invoices; nothing once it is all matched.
 */
export function MatchInvoiceStep({
  supplierCode,
  poNo,
  grnNo,
}: {
  readonly supplierCode: string;
  readonly poNo: number;
  /** Only this receipt's goods. */
  readonly grnNo?: number;
}) {
  const { canCall } = useAccess();
  const allowed = canCall("allocatePurchaseInvoice") && canCall("listUnallocatedReceipts");
  const result = useAtomValue(queryIf(allowed, () => unallocatedReceiptsAtom({ supplierCode })));
  const waiting =
    AsyncResult.isSuccess(result) &&
    (result.value ?? []).some(
      (receipt) => receipt.poNo === poNo && (grnNo === undefined || receipt.grnNo === grnNo),
    );
  if (!waiting) return null;
  return (
    <NextStep
      icon={ReceiptTextIcon}
      action={
        <Button size="sm" variant={grnNo === undefined ? "outline" : "default"} asChild>
          <Link
            to="/supplier-invoices/new"
            search={{ supplier: supplierCode, find: String(grnNo ?? poNo) }}
          >
            Match supplier invoice
          </Link>
        </Button>
      }
    >
      Goods received {grnNo === undefined && "on this PO "}aren't matched to the supplier's invoice
      yet.
    </NextStep>
  );
}
