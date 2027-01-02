import type { SupplierReturn } from "@rl-one/domain";
import { forPo, round2 } from "@/components/purchasing/supplier-invoice-parts";
import { formatNumber } from "@/lib/format";
import { returnUnit } from "@/lib/units";
import { newLine, SupplierCreditDialog } from "./supplier-credit";

/**
 * The credit note a supplier owes for goods returned that it had billed: filled in with what it
 * billed them at, ready for the number and date once its credit note comes.
 */
export function ReturnCreditDialog({
  ret,
  open,
  onOpenChange,
}: {
  readonly ret: SupplierReturn;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const [billed, ...others] = ret.billedOn;
  return (
    <SupplierCreditDialog
      open={open}
      onOpenChange={onOpenChange}
      supplierCode={ret.supplierCode}
      // Billed on two invoices, the supplier's credit note is against neither one alone.
      invoice={
        billed && others.length === 0
          ? {
              id: billed.invoiceId,
              invoiceNo: billed.invoiceNo,
              supplierCode: ret.supplierCode,
              currencyCode: ret.currencyCode,
            }
          : undefined
      }
      intro={`Return ${ret.id} sent back ${formatNumber(ret.billedQuantity)} ${returnUnit(ret)} that ${ret.supplierCode} billed on ${ret.billedOn.map((b) => b.invoiceNo).join(" and ")}. Record its credit note now, or close this and do it when it comes: the follow-up stays open until then.`}
      start={{
        ...newLine(),
        ...forPo(ret.poNo),
        description: `Return ${ret.id} · ${formatNumber(ret.billedQuantity)} ${returnUnit(ret)} · ${ret.description}`,
        value: round2(ret.billedOn.reduce((sum, b) => sum + (b.value ?? 0), 0)).toFixed(2),
        nominal: billed?.nominal ?? "",
        ...(ret.creditFollowUpId === null ? {} : { followUpId: ret.creditFollowUpId }),
      }}
    />
  );
}
