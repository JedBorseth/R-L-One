import type { IsoDate, PurchaseFollowUp, PurchaseInvoice, SupplierReturn } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import { PlusIcon, ReceiptTextIcon, Undo2Icon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { FieldBox, InputField } from "@/components/field-box";
import {
  CostFields,
  type CostLine,
  costForToSave,
  DocumentDate,
  forPo,
  isFilledIn,
  newCost,
  round2,
  SupplierTaxFields,
  typedNumber,
  useSupplierTax,
} from "@/components/purchasing/supplier-invoice-parts";
import { SupplierPicker } from "@/components/purchasing/supplier-picker";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { formatMoneyIn, formatNumber, label, todayIso } from "@/lib/format";
import { given } from "@/lib/given";
import { purchaseLineText, purchaseUnit } from "@/lib/units";
import { useLoaded } from "@/lib/use-loaded";
import { useSave } from "@/lib/use-save";
import { purchaseFollowUpsAtom, purchasingKey } from "@/rpc/purchasing";
import { recordSupplierCreditAtom } from "@/rpc/supplier-invoices";
import { suppliersAtom } from "@/rpc/suppliers";
import { ReturnCreditDialog } from "./return-credit-dialog";

interface CreditLine extends CostLine {
  readonly followUpId?: number;
}

/** The invoice a credit note corrects. */
type CreditedInvoice = Pick<PurchaseInvoice, "id" | "invoiceNo" | "supplierCode" | "currencyCode">;

/** Records the credit note a supplier sent: on its own, or against `invoice`. */
export function RecordSupplierCreditAction({
  supplierCode,
  invoice,
}: {
  readonly supplierCode?: string | undefined;
  readonly invoice?: PurchaseInvoice;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Undo2Icon />
        Record credit note
      </Button>
      <SupplierCreditDialog
        open={open}
        onOpenChange={setOpen}
        supplierCode={invoice?.supplierCode ?? supplierCode ?? null}
        invoice={invoice}
      />
    </>
  );
}

/** A return's credit note, while the supplier still owes one for goods it had billed. */
export function ReturnCreditAction({ ret }: { readonly ret: SupplierReturn }) {
  const [open, setOpen] = useState(false);
  const canCredit = useAccess().canCall("recordSupplierCredit");
  if (!canCredit || !owesCredit(ret)) return null;
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        aria-label={`Record the credit note for return ${ret.id}`}
        onClick={() => setOpen(true)}
      >
        <ReceiptTextIcon />
        Credit note
      </Button>
      <ReturnCreditDialog ret={ret} open={open} onOpenChange={setOpen} />
    </>
  );
}

/** The supplier billed goods that went back, and its credit note isn't recorded yet. */
export const owesCredit = (ret: SupplierReturn) =>
  ret.billedOn.length > 0 && ret.creditFollowUpId !== null;

export function SupplierCreditDialog({
  open,
  onOpenChange,
  supplierCode,
  invoice,
  intro,
  start,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly supplierCode: string | null;
  readonly invoice: CreditedInvoice | undefined;
  readonly intro?: string;
  readonly start?: CreditLine;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
        <DialogHead
          title={
            <>
              Record a supplier's credit note
              {invoice ? ` against invoice ${invoice.invoiceNo}` : ""}
            </>
          }
        >
          {intro ? `${intro} ` : ""}Key it as the supplier printed it, with amounts above 0. It
          counts below zero in every total. Stock doesn't move
          {start ? "" : ": return goods from their receipt"}.
        </DialogHead>
        <CreditForm
          startWith={supplierCode}
          invoice={invoice}
          start={start}
          onDone={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

const followUpText = (f: PurchaseFollowUp) =>
  [label(f.reason), `${formatNumber(f.quantity)} ${purchaseUnit(f)}`, purchaseLineText(f)].join(
    " · ",
  );

function CreditForm({
  startWith,
  invoice,
  start,
  onDone,
}: {
  readonly startWith: string | null;
  readonly invoice: CreditedInvoice | undefined;
  readonly start: CreditLine | undefined;
  readonly onDone: () => void;
}) {
  const id = useId();
  const navigate = useNavigate();
  const save = useSave(recordSupplierCreditAtom, [purchasingKey]);
  const [supplierCode, setSupplierCode] = useState(startWith);
  const supplier = useLoaded(suppliersAtom)?.find((s) => s.code === supplierCode);
  const followUps = useLoaded(purchaseFollowUpsAtom({ openOnly: true })) ?? [];
  const [first] = useState<CreditLine>(() => start ?? newCost());
  const [creditNo, setCreditNo] = useState("");
  const [creditDate, setCreditDate] = useState(todayIso());
  const [internalRef, setInternalRef] = useState("");
  const [lines, setLines] = useState<ReadonlyArray<CreditLine>>(() => [first]);
  const tax = useSupplierTax(supplier?.taxCode);

  const used = lines.filter(isFilledIn);
  useDirtyDialog(
    creditNo.trim() !== "" || internalRef.trim() !== "" || used.some((l) => l !== first),
  );
  const net = round2(lines.reduce((sum, l) => sum + (typedNumber(l.value) || 0), 0));
  const currency = useCadRates().buying(invoice ?? supplier);
  const setLine = (key: number, patch: Partial<CreditLine>) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  /** The follow-up's line, in place of the empty one the form starts with. */
  const addFollowUp = (f: PurchaseFollowUp) =>
    setLines((prev) => [
      ...prev.filter(isFilledIn),
      {
        ...newCost(),
        ...forPo(f.poNo),
        description: followUpText(f),
        followUpId: f.id,
        // Goods returned after they were billed: what they were billed at.
        value: f.creditValue === null ? "" : f.creditValue.toFixed(2),
      },
    ]);

  const submit = async () => {
    if (!supplierCode) return save.refuse("Choose the supplier.");
    if (!creditNo.trim()) return save.refuse("Enter the supplier's credit note number.");
    if (!creditDate) return save.refuse("Enter the credit note's date.");
    if (used.length === 0) return save.refuse("Say what the supplier credited, and how much.");
    const toSave = [];
    for (const l of used) {
      const value = typedNumber(l.value);
      if (!l.description.trim() || value === null || !(value > 0)) {
        return save.refuse("Give each line a description and an amount above 0.");
      }
      const isFor = costForToSave(l);
      if (typeof isFor === "string") return save.refuse(isFor);
      toSave.push({
        description: l.description.trim(),
        value: round2(value),
        ...given({ nominal: l.nominal.trim() || undefined, followUpId: l.followUpId }),
        ...isFor,
      });
    }
    const taxes = tax.toSave(net);
    if (typeof taxes === "string") return save.refuse(taxes);
    const saved = await save.run({
      supplierCode,
      creditNo: creditNo.trim(),
      creditDate: creditDate as IsoDate,
      ...given({
        internalRef: internalRef.trim() || undefined,
        creditedInvoiceId: invoice?.id,
      }),
      lines: toSave,
      taxes,
    });
    if (!saved) return;
    toast.success(`Credit note ${saved.value.invoiceNo} recorded`);
    onDone();
    navigate({ to: "/supplier-invoices/$id", params: { id: String(saved.value.id) } });
  };

  const waiting = followUps.filter(
    (f) =>
      f.supplierCode === supplierCode &&
      f.action === "ask_for_credit" &&
      !lines.some((l) => l.followUpId === f.id),
  );
  return (
    <form noValidate className="grid min-w-0 gap-5" onSubmit={submits(submit)}>
      <div className="grid gap-4 sm:grid-cols-4">
        <FieldBox id={id} label="Supplier">
          {invoice ? (
            <Input id={id} readOnly value={invoice.supplierCode} />
          ) : (
            <SupplierPicker
              id={id}
              value={supplierCode}
              onChange={(code) => {
                setSupplierCode(code);
                tax.set(null);
                setLines((prev) => prev.filter((l) => l.followUpId === undefined));
              }}
            />
          )}
        </FieldBox>
        <InputField
          label="Credit note no."
          autoComplete="off"
          maxLength={40}
          value={creditNo}
          onValue={setCreditNo}
        />
        <DocumentDate label="Credit note date" value={creditDate} onValue={setCreditDate} />
        <InputField
          label="Internal ref"
          autoComplete="off"
          value={internalRef}
          onValue={setInternalRef}
        />
      </div>

      {waiting.length > 0 && (
        <div className="grid gap-2">
          <p className="text-sm font-medium">Waiting for credit from {supplierCode}</p>
          <ul className="divide-y rounded-lg border text-sm">
            {waiting.map((f) => (
              <li key={f.id} className="flex items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1 truncate" title={followUpText(f)}>
                  PO {f.poNo}/{f.lineNo} · {followUpText(f)}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`Credited, PO ${f.poNo} line ${f.lineNo}`}
                  onClick={() => addFollowUp(f)}
                >
                  <PlusIcon />
                  Credited
                </Button>
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground text-xs">
            Saving the credit note clears the ones added to it.
          </p>
        </div>
      )}

      <div className="grid gap-2">
        <p className="text-sm font-medium">What is credited</p>
        {lines.map((l, i) => (
          <CostFields
            key={l.key}
            kind="credit"
            no={i + 1}
            line={l}
            currency={currency}
            onChange={(patch) => setLine(l.key, patch)}
            onRemove={() => setLines((prev) => prev.filter((other) => other.key !== l.key))}
          />
        ))}
        <div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setLines((prev) => [...prev, newCost()])}
          >
            <PlusIcon />
            Add line
          </Button>
        </div>
      </div>

      <div className="grid gap-2">
        <p className="text-sm font-medium">Tax credited</p>
        <SupplierTaxFields tax={tax} supplierCode={supplierCode} base={net} currency={currency} />
      </div>

      <p className="text-sm" data-testid="credit-total">
        <span className="text-muted-foreground">Credit note total </span>
        <span className="font-medium tabular-nums">
          {formatMoneyIn(round2(net + tax.total(net)), currency)}
        </span>
      </p>
      <Refusal message={save.error} />
      <DialogButtons
        onCancel={onDone}
        locked={save.busy}
        save="Record credit note"
        busy={save.busy}
      />
    </form>
  );
}
