import { useAtomSet } from "@effect/atom-react";
import type { IsoDate, PurchaseInvoice } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { Loader2Icon, PencilIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { ClosedDateNote, NoPeriodNote } from "@/components/finance/closed-date";
import {
  TaxFields,
  type TaxRow,
  taxesToSave,
  useTaxCodes,
} from "@/components/purchasing/supplier-invoice-parts";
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
import { Textarea } from "@/components/ui/textarea";
import { describeExit } from "@/lib/errors";
import { formatMoneyIn } from "@/lib/format";
import { purchasingKey } from "@/rpc/purchasing";
import { updatePurchaseInvoiceAtom } from "@/rpc/supplier-invoices";

/** Corrects an entered invoice's details and its lines' accounts; its History keeps the old. */
export function EditSupplierInvoiceAction({ invoice }: { readonly invoice: PurchaseInvoice }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <PencilIcon />
        Edit
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              Edit supplier {invoice.type === "credit_note" ? "credit note" : "invoice"}{" "}
              {invoice.invoiceNo}
            </DialogTitle>
            <DialogDescription>
              Correct what was keyed. To change the receipts or a charge's value, clear the line and
              allocate it again.
            </DialogDescription>
          </DialogHeader>
          <EditForm invoice={invoice} onDone={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function EditForm({
  invoice: latest,
  onDone,
}: {
  readonly invoice: PurchaseInvoice;
  readonly onDone: () => void;
}) {
  const id = useId();
  // As it was when Edit was pressed: only what was changed from it is saved, so a colleague's
  // change to another field meanwhile stays.
  const [invoice] = useState(latest);
  const update = useAtomSet(updatePurchaseInvoiceAtom, { mode: "promiseExit" });
  const [invoiceNo, setInvoiceNo] = useState(invoice.invoiceNo);
  const [internalRef, setInternalRef] = useState(invoice.internalRef);
  const [invoiceDate, setInvoiceDate] = useState<string>(invoice.invoiceDate);
  const [dueDate, setDueDate] = useState<string>(invoice.dueDate ?? "");
  const [notes, setNotes] = useState(invoice.notes);
  const [nominals, setNominals] = useState<ReadonlyMap<number, string>>(
    new Map(invoice.lines.map((l) => [l.id, l.nominal])),
  );
  const taxCodes = useTaxCodes();
  // A credit note's tax is keyed above 0, as the supplier printed it.
  const [taxes, setTaxes] = useState<ReadonlyArray<TaxRow>>(
    invoice.taxes.map((t, key) => ({
      key,
      code: t.taxCode,
      value: Math.abs(t.value).toFixed(2),
    })),
  );
  const net = Math.abs(invoice.total);
  const taxesNow = taxesToSave(taxes, net, taxCodes);
  const taxesChanged =
    typeof taxesNow === "string" ||
    taxesNow.length !== invoice.taxes.length ||
    taxesNow.some(
      (t) =>
        !invoice.taxes.some(
          (was) => was.taxCode === t.taxCode && Math.abs(Math.abs(was.value) - t.value) < 0.005,
        ),
    );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lines = invoice.lines
    .map((l) => ({ id: l.id, nominal: (nominals.get(l.id) ?? "").trim(), was: l.nominal }))
    .filter((l) => l.nominal !== l.was)
    .map(({ id: lineId, nominal }) => ({ id: lineId, nominal }));
  const changes = {
    ...(invoiceNo.trim() !== invoice.invoiceNo ? { invoiceNo: invoiceNo.trim() } : {}),
    ...(internalRef.trim() !== invoice.internalRef ? { internalRef: internalRef.trim() } : {}),
    ...(invoiceDate !== invoice.invoiceDate ? { invoiceDate: invoiceDate as IsoDate } : {}),
    ...(dueDate !== (invoice.dueDate ?? "")
      ? { dueDate: dueDate === "" ? null : (dueDate as IsoDate) }
      : {}),
    ...(notes.trim() !== invoice.notes ? { notes: notes.trim() } : {}),
    ...(lines.length > 0 ? { lines } : {}),
    ...(taxesChanged && typeof taxesNow !== "string" ? { taxes: taxesNow } : {}),
  };
  const changed = taxesChanged || Object.keys(changes).length > 0;
  useDirtyDialog(changed);

  const save = async () => {
    if (!invoiceNo.trim()) return setError("Enter the supplier's invoice number.");
    if (!invoiceDate) return setError("Enter the invoice date.");
    if (dueDate && dueDate < invoiceDate) {
      return setError("The due date is before the invoice date: check them both.");
    }
    if (typeof taxesNow === "string") return setError(taxesNow);
    if (!changed) return onDone();
    setBusy(true);
    setError(null);
    const exit = await update({
      payload: { id: invoice.id, ...changes },
      reactivityKeys: [purchasingKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) return setError(describeExit(exit));
    toast.success(`Invoice ${exit.value.invoiceNo} saved`);
    onDone();
  };

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor={`${id}-no`}>Supplier invoice no.</FieldLabel>
          <Input
            id={`${id}-no`}
            autoComplete="off"
            maxLength={40}
            value={invoiceNo}
            onChange={(e) => setInvoiceNo(e.target.value)}
          />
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
        <Field>
          <FieldLabel htmlFor={`${id}-date`}>Invoice date</FieldLabel>
          <Input
            id={`${id}-date`}
            type="date"
            value={invoiceDate}
            onChange={(e) => setInvoiceDate(e.target.value)}
          />
          <ClosedDateNote date={invoiceDate} supplier />
          <NoPeriodNote dates={[invoiceDate]} />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-due`}>Due date</FieldLabel>
          <Input
            id={`${id}-due`}
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
          />
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor={`${id}-notes`}>Notes</FieldLabel>
        <Textarea
          id={`${id}-notes`}
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </Field>
      <div className="grid gap-2">
        <p className="text-sm font-medium">Tax</p>
        <TaxFields rows={taxes} onChange={setTaxes} base={net} currency={invoice} />
      </div>
      <div className="grid gap-2">
        <p className="text-sm font-medium">Expense accounts</p>
        {invoice.lines.map((l, i) => (
          <div key={l.id} className="flex items-center gap-3 text-sm">
            <span className="min-w-0 flex-1 truncate" title={l.description}>
              {l.grnNo === null
                ? invoice.type === "credit_note"
                  ? "Credit"
                  : "Charge"
                : `GRN ${l.grnNo}`}{" "}
              · {l.description}
            </span>
            <span className="tabular">{formatMoneyIn(l.value, invoice)}</span>
            <Input
              aria-label={`Expense account, line ${i + 1}`}
              className="h-8 w-40"
              autoComplete="off"
              maxLength={40}
              value={nominals.get(l.id) ?? ""}
              onChange={(e) => setNominals((prev) => new Map(prev).set(l.id, e.target.value))}
            />
          </div>
        ))}
      </div>
      <Refusal message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />}
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}
