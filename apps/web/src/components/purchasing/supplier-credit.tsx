import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { IsoDate, PurchaseFollowUp, PurchaseInvoice, SupplierReturn } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Loader2Icon, PlusIcon, ReceiptTextIcon, Trash2Icon, Undo2Icon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { ClosedDateNote, NoPeriodNote } from "@/components/finance/closed-date";
import { PriceInput } from "@/components/price-input";
import {
  type ChargeFor,
  ChargeForFields,
  chargeForToSave,
  forNothing,
  forPo,
  OldTaxCodeNote,
  round2,
  rowKey,
  TAX_NOT_CHOSEN,
  TaxFields,
  type TaxRow,
  taxesToSave,
  taxRowsFor,
  taxTotal,
  typedNumber,
  useTaxCodes,
} from "@/components/purchasing/supplier-invoice-parts";
import { SupplierPicker } from "@/components/purchasing/supplier-picker";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { describeExit } from "@/lib/errors";
import { formatMoneyIn, formatNumber, label, todayIso } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { purchaseLineText, purchaseUnit, returnUnit } from "@/lib/units";
import { purchaseFollowUpsAtom, purchasingKey } from "@/rpc/purchasing";
import { recordSupplierCreditAtom } from "@/rpc/supplier-invoices";
import { suppliersAtom } from "@/rpc/suppliers";

interface CreditLine extends ChargeFor {
  readonly key: number;
  readonly description: string;
  readonly value: string;
  readonly nominal: string;
  readonly followUpId?: number;
}

const newLine = (): CreditLine => ({
  key: rowKey(),
  description: "",
  value: "",
  nominal: "",
  ...forNothing,
});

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

function SupplierCreditDialog({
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
        <DialogHeader>
          <DialogTitle>
            Record a supplier's credit note
            {invoice ? ` against invoice ${invoice.invoiceNo}` : ""}
          </DialogTitle>
          <DialogDescription>
            {intro ? `${intro} ` : ""}Key it as the supplier printed it, with amounts above 0. It
            counts below zero in every total. Stock doesn't move
            {start ? "" : ": return goods from their receipt"}.
          </DialogDescription>
        </DialogHeader>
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
  const record = useAtomSet(recordSupplierCreditAtom, { mode: "promiseExit" });
  const taxCodes = useTaxCodes();
  const [supplierCode, setSupplierCode] = useState(startWith);
  const supplier = AsyncResult.getOrElse(useAtomValue(suppliersAtom), () => []).find(
    (s) => s.code === supplierCode,
  );
  const awaiting = AsyncResult.getOrElse(
    useAtomValue(purchaseFollowUpsAtom({ openOnly: true })),
    () => [],
  ).filter((f) => f.supplierCode === supplierCode && f.action === "ask_for_credit");
  const [first] = useState(() => start ?? newLine());
  const [creditNo, setCreditNo] = useState("");
  const [creditDate, setCreditDate] = useState(todayIso());
  const [internalRef, setInternalRef] = useState("");
  const [lines, setLines] = useState<ReadonlyArray<CreditLine>>(() => [first]);
  /** Null until changed: the supplier's own tax code until then. */
  const { buying } = useCadRates();
  const [typedTaxes, setTypedTaxes] = useState<ReadonlyArray<TaxRow> | null>(null);
  const starting = taxRowsFor(supplier?.taxCode, taxCodes);
  const taxes = typedTaxes ?? starting.rows;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const used = lines.filter((l) => l.description.trim() || l.value.trim());
  useDirtyDialog(
    creditNo.trim() !== "" || internalRef.trim() !== "" || used.some((l) => l !== first),
  );
  const net = round2(lines.reduce((sum, l) => sum + (typedNumber(l.value) || 0), 0));
  const tax = taxTotal(taxes, net, taxCodes);
  const currency = buying(invoice ?? supplier);
  const setLine = (key: number, patch: Partial<CreditLine>) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  /** The follow-up's line, in place of the empty one the form starts with. */
  const addFollowUp = (f: PurchaseFollowUp) =>
    setLines((prev) => [
      ...prev.filter((l) => l.description.trim() || l.value.trim()),
      {
        ...newLine(),
        ...forPo(f.poNo),
        description: followUpText(f),
        followUpId: f.id,
        // Goods returned after they were billed: what they were billed at.
        value: f.creditValue === null ? "" : f.creditValue.toFixed(2),
      },
    ]);

  const save = async () => {
    if (!supplierCode) return setError("Choose the supplier.");
    if (!creditNo.trim()) return setError("Enter the supplier's credit note number.");
    if (!creditDate) return setError("Enter the credit note's date.");
    if (used.length === 0) return setError("Say what the supplier credited, and how much.");
    const toSave = [];
    for (const l of used) {
      const value = typedNumber(l.value);
      if (!l.description.trim() || value === null || !(value > 0)) {
        return setError("Give each line a description and an amount above 0.");
      }
      const place = chargeForToSave(l);
      if (typeof place === "string") return setError(place);
      toSave.push({
        description: l.description.trim(),
        value: round2(value),
        ...(l.nominal.trim() ? { nominal: l.nominal.trim() } : {}),
        ...place,
        ...(l.followUpId === undefined ? {} : { followUpId: l.followUpId }),
      });
    }
    if (typedTaxes === null && starting.old !== null) return setError(TAX_NOT_CHOSEN);
    const taxesSaved = taxesToSave(taxes, net, taxCodes);
    if (typeof taxesSaved === "string") return setError(taxesSaved);
    setBusy(true);
    setError(null);
    const exit = await record({
      payload: {
        supplierCode,
        creditNo: creditNo.trim(),
        creditDate: creditDate as IsoDate,
        ...(internalRef.trim() ? { internalRef: internalRef.trim() } : {}),
        ...(invoice ? { creditedInvoiceId: invoice.id } : {}),
        lines: toSave,
        taxes: taxesSaved,
      },
      reactivityKeys: [purchasingKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) return setError(describeExit(exit));
    toast.success(`Credit note ${exit.value.invoiceNo} recorded`);
    onDone();
    navigate({ to: "/supplier-invoices/$id", params: { id: String(exit.value.id) } });
  };

  const waiting = awaiting.filter((f) => !lines.some((l) => l.followUpId === f.id));
  return (
    <form
      noValidate
      className="grid min-w-0 gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-4">
        <Field>
          <FieldLabel htmlFor={`${id}-supplier`}>Supplier</FieldLabel>
          {invoice ? (
            <Input id={`${id}-supplier`} readOnly value={invoice.supplierCode} />
          ) : (
            <SupplierPicker
              id={`${id}-supplier`}
              value={supplierCode}
              onChange={(code) => {
                setSupplierCode(code);
                setTypedTaxes(null);
                setLines((prev) => prev.filter((l) => l.followUpId === undefined));
              }}
            />
          )}
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-no`}>Credit note no.</FieldLabel>
          <Input
            id={`${id}-no`}
            autoComplete="off"
            maxLength={40}
            value={creditNo}
            onChange={(e) => setCreditNo(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-date`}>Credit note date</FieldLabel>
          <Input
            id={`${id}-date`}
            type="date"
            value={creditDate}
            onChange={(e) => setCreditDate(e.target.value)}
          />
          <ClosedDateNote date={creditDate} supplier />
          <NoPeriodNote dates={[creditDate]} />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-ref`}>Internal ref</FieldLabel>
          <Input
            id={`${id}-ref`}
            autoComplete="off"
            value={internalRef}
            onChange={(e) => setInternalRef(e.target.value)}
          />
        </Field>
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
                  type="button"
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
          <div key={l.key} className="flex flex-wrap items-center gap-2">
            <Input
              aria-label={`Credit description, ${i + 1}`}
              className="min-w-48 flex-1"
              maxLength={200}
              value={l.description}
              onChange={(e) => setLine(l.key, { description: e.target.value })}
            />
            <PriceInput
              twin={cadTwin(currency)}
              decimals={2}
              aria-label={`Credit value, ${i + 1}`}
              className="w-28 text-right"
              inputMode="decimal"
              value={l.value}
              onChange={(e) => setLine(l.key, { value: e.target.value })}
            />
            <Input
              aria-label={`Expense account, credit ${i + 1}`}
              className="w-36"
              autoComplete="off"
              maxLength={40}
              placeholder="Expense account"
              value={l.nominal}
              onChange={(e) => setLine(l.key, { nominal: e.target.value })}
            />
            <ChargeForFields
              name={`credit ${i + 1}`}
              value={l}
              onChange={(value) => setLine(l.key, value)}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Remove credit ${i + 1}`}
              onClick={() => setLines((prev) => prev.filter((other) => other.key !== l.key))}
            >
              <Trash2Icon />
            </Button>
          </div>
        ))}
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setLines((prev) => [...prev, newLine()])}
          >
            <PlusIcon />
            Add line
          </Button>
        </div>
      </div>

      <div className="grid gap-2">
        <p className="text-sm font-medium">Tax credited</p>
        {supplierCode && starting.old !== null && (
          <OldTaxCodeNote supplierCode={supplierCode} code={starting.old} />
        )}
        <TaxFields rows={taxes} onChange={setTypedTaxes} base={net} currency={currency} />
      </div>

      <p className="text-sm" data-testid="credit-total">
        <span className="text-muted-foreground">Credit note total </span>
        <span className="font-medium tabular-nums">
          {formatMoneyIn(round2(net + tax), currency)}
        </span>
      </p>
      <Refusal message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />}
          Record credit note
        </Button>
      </DialogFooter>
    </form>
  );
}
