import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { useAccess } from "@/lib/access";

/**
 * After goods are received: says so, and offers to match the supplier's invoice to them, or
 * for staff who don't do that, to open the receipt.
 */
export function useGoodsReceived() {
  const navigate = useNavigate();
  const { canCall } = useAccess();
  return (
    supplierCode: string,
    grnNos: ReadonlyArray<number>,
    /** What was received: "2 lines on PO 1042". */
    description: string,
  ) => {
    const [first] = grnNos;
    const toReceipt = () =>
      void navigate({ to: "/goods-in/$grnNo", params: { grnNo: String(first) } });
    const toInvoice = () =>
      void navigate({ to: "/supplier-invoices/new", search: { supplier: supplierCode } });
    const canMatch = canCall("allocatePurchaseInvoice");
    const receipt = { label: "Open receipt", onClick: toReceipt };
    toast.success(`Goods received · GRN ${grnNos.join(", ")}`, {
      description,
      // Long enough to choose from two buttons.
      duration: 10_000,
      action: canMatch ? { label: "Match invoice", onClick: toInvoice } : receipt,
      ...(canMatch && grnNos.length === 1 ? { cancel: receipt } : {}),
    });
  };
}
