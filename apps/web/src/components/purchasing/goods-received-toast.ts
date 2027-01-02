import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { useAccess } from "@/lib/access";

/** Says goods were received, and offers to match their invoice, or else to open the receipt. */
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
    toast.success(`Goods received · GRN ${grnNos.join(", ")}`, {
      description,
      // Long enough to read and click.
      duration: 10_000,
      // One button: two squeeze the text into a narrow column.
      action: canCall("allocatePurchaseInvoice")
        ? { label: "Match invoice", onClick: toInvoice }
        : { label: "Open receipt", onClick: toReceipt },
    });
  };
}
