import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { InvoiceDetail, InvoiceLine } from "@rl-one/domain";
import { roundLinePrice } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon, Loader2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { condensedTable } from "@/components/data-table/condensed";
import { IncomeAccountSelect, useIncomeAccounts } from "@/components/invoices/income-account";
import { taxCodeLabel, taxCodeRate } from "@/components/invoices/tax-codes";
import { fillColumn, OneLine } from "@/components/one-line";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { describeExit } from "@/lib/errors";
import { formatMoney, formatNumber, formatRate } from "@/lib/format";
import { orderText } from "@/lib/order-ref";
import { cn } from "@/lib/utils";
import {
  invoiceKey,
  invoicesKey,
  invoiceTaxCodesAtom,
  updatePendingInvoiceMutation,
} from "@/rpc/invoices";

/**
 * A pending despatch or manual invoice can be corrected before accounting issues it: the
 * customer's PO and notes, each line's price, tax code and PO, a charge's quantity (how many
 * pallets), and the blank gap printed above a line (layout only, it changes no value). An issued invoice is
 * amended (`amend-invoice-dialog.tsx`) or credited, and a credit note is voided and raised again.
 */
export const canEditInvoice = (invoice: InvoiceDetail) =>
  invoice.type !== "credit_note" && invoice.status === "pending";

interface LineDraft {
  quantity: string;
  price: string;
  taxCode: string;
  customerPo: string;
  spaceBefore: boolean;
  /** "" = no account (a line raised before there were accounts). */
  incomeAccount: string;
}

const NO_TAX = "__none__";
const round2 = (value: number) => Math.round(value * 100) / 100;

export function EditInvoiceDialog({
  invoice,
  open,
  onOpenChange,
}: {
  readonly invoice: InvoiceDetail;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-7xl">
        <DialogHeader>
          <DialogTitle>Edit invoice {invoice.invoiceNo}</DialogTitle>
          <DialogDescription>
            Not issued yet, so it can still be corrected. Goods, tax and the total are worked out
            again when you save. Once issued it is amended with a reason until it is posted, and
            after that corrected by a credit note.
          </DialogDescription>
        </DialogHeader>
        {open && <EditInvoiceForm invoice={invoice} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function EditInvoiceForm({
  invoice: live,
  onDone,
}: {
  readonly invoice: InvoiceDetail;
  readonly onDone: () => void;
}) {
  // The invoice as it was when the form opened. Live updates replace the prop while someone
  // types; comparing with that would send every untouched field back to its old value.
  const [invoice] = useState(live);
  const update = useAtomSet(updatePendingInvoiceMutation, { mode: "promiseExit" });
  const taxCodes = AsyncResult.getOrElse(useAtomValue(invoiceTaxCodesAtom), () => []);
  const accounts = useIncomeAccounts();
  const [customerPo, setCustomerPo] = useState(invoice.customerPo);
  const [narrative, setNarrative] = useState(invoice.narrative);
  const [opened] = useState<Record<number, LineDraft>>(() =>
    Object.fromEntries(
      invoice.lines.map((l) => [
        l.id,
        {
          quantity: String(l.quantity),
          price: l.price === null ? "" : String(l.price),
          taxCode: l.taxCode ?? NO_TAX,
          customerPo: l.customerPo,
          spaceBefore: l.spaceBefore,
          incomeAccount: l.incomeAccount ?? "",
        },
      ]),
    ),
  );
  const [lines, setLines] = useState(opened);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const per = new Map(invoice.priceUnits.map((u) => [u.code, u.perValue]));
  const rateOf = (code: string, line: InvoiceLine) => {
    if (code === NO_TAX) return 0;
    if (code === line.taxCode) return line.taxRatePct;
    return taxCodeRate(taxCodes, code) ?? 0;
  };

  /** The line's goods and tax as the server will work them out. */
  const lineValue = (line: InvoiceLine, draft: LineDraft) => {
    // As the server prices it: a new price to 3 decimals, one left alone as it is.
    const typed = Number(draft.price);
    const price = typed === line.price ? typed : roundLinePrice(typed);
    const quantity = Number(draft.quantity);
    if (draft.price.trim() === "" || !Number.isFinite(price)) return null;
    if (draft.quantity.trim() === "" || !Number.isFinite(quantity)) return null;
    const perValue = per.get(line.priceUnitCode) ?? 1;
    const priced = line.isCharge
      ? quantity * price
      : (perValue === 0 ? price : (line.quantity / perValue) * price) *
        (1 + line.plussagePct / 100) *
        (1 - line.discountPct / 100);
    const goods = round2(priced);
    return { goods, tax: round2((goods * rateOf(draft.taxCode, line)) / 100) };
  };
  const totals = invoice.lines.reduce(
    (sum, line) => {
      const value = lineValue(line, lines[line.id]!);
      return value === null
        ? sum
        : { goods: sum.goods + value.goods, tax: round2(sum.tax + value.tax) };
    },
    { goods: 0, tax: 0 },
  );

  const setLine = (id: number, change: Partial<LineDraft>) =>
    setLines((current) => ({ ...current, [id]: { ...current[id]!, ...change } }));

  useDirtyDialog(
    customerPo !== invoice.customerPo ||
      narrative !== invoice.narrative ||
      JSON.stringify(lines) !== JSON.stringify(opened),
  );

  const submit = async () => {
    setError(null);
    const changes = [];
    for (const line of invoice.lines) {
      const draft = lines[line.id]!;
      const price = Number(draft.price);
      if (draft.price.trim() === "" || !Number.isFinite(price) || price < 0) {
        setError(`Line ${line.lineNo} needs a price of 0 or more.`);
        return;
      }
      const quantity = Number(draft.quantity);
      if (draft.quantity.trim() === "" || !Number.isFinite(quantity) || quantity < 0) {
        setError(`Line ${line.lineNo} needs a quantity of 0 or more.`);
        return;
      }
      const change = {
        invoiceLineId: line.id,
        ...(line.isCharge && quantity !== line.quantity ? { quantity } : {}),
        ...(price !== line.price ? { price } : {}),
        ...(draft.taxCode !== (line.taxCode ?? NO_TAX) && draft.taxCode !== NO_TAX
          ? { taxCode: draft.taxCode }
          : {}),
        ...(draft.customerPo.trim() !== line.customerPo
          ? { customerPo: draft.customerPo.trim() }
          : {}),
        ...(draft.spaceBefore !== line.spaceBefore ? { spaceBefore: draft.spaceBefore } : {}),
        ...(draft.incomeAccount !== "" && draft.incomeAccount !== (line.incomeAccount ?? "")
          ? { incomeAccount: draft.incomeAccount }
          : {}),
      };
      if (Object.keys(change).length > 1) changes.push(change);
    }
    setBusy(true);
    const exit = await update({
      payload: {
        invoiceNo: invoice.invoiceNo,
        ...(customerPo.trim() !== invoice.customerPo ? { customerPo: customerPo.trim() } : {}),
        ...(narrative.trim() !== invoice.narrative ? { narrative: narrative.trim() } : {}),
        lines: changes,
      },
      reactivityKeys: [invoicesKey, invoiceKey(invoice.invoiceNo)],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Invoice ${invoice.invoiceNo} saved`, {
        description: `Total ${formatMoney(exit.value.total)} ${exit.value.currencyCode}`,
      });
      onDone();
    } else {
      setError(describeExit(exit));
    }
  };

  const someOrders = invoice.lines.some((line) => line.orderNo !== null);

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="invoice-customer-po">Customer PO</Label>
          <Input
            id="invoice-customer-po"
            value={customerPo}
            onChange={(e) => setCustomerPo(e.target.value)}
            maxLength={60}
            autoComplete="off"
            placeholder={invoice.salesOrderNo === null ? "Each line has its own" : ""}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="invoice-notes">Notes</Label>
          <Textarea
            id="invoice-notes"
            value={narrative}
            onChange={(e) => setNarrative(e.target.value)}
            rows={2}
          />
        </div>
      </div>

      <div className="max-h-[45vh] overflow-auto rounded-lg border">
        <table className={cn("w-full min-w-[68rem] text-sm", condensedTable)}>
          <thead className="bg-muted/40 text-muted-foreground text-xs">
            <tr className="sm:[&>th]:whitespace-nowrap [&>th]:h-8 [&>th]:px-2 [&>th]:font-medium">
              <th className="text-right">Line</th>
              <th className="text-left">Item</th>
              <th className={cn(fillColumn, "text-left")}>Description</th>
              {someOrders && <th className="text-left">Order</th>}
              {invoice.lines.length > 1 && <th className="text-center">Gap above</th>}
              <th className="text-left">Income account</th>
              <th className="text-right">Quantity</th>
              <th className="text-right">Price</th>
              <th className="text-left">Per</th>
              <th className="text-left">Tax code</th>
              <th className="text-left">PO</th>
              <th className="text-right">Goods</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line, index) => {
              const draft = lines[line.id]!;
              const value = lineValue(line, draft);
              return (
                <tr key={line.id} className="border-t [&>td]:px-2 [&>td]:py-1.5">
                  <td className="text-muted-foreground text-right tabular">{line.lineNo}</td>
                  <td className="text-muted-foreground">
                    <OneLine className="max-w-40">
                      {[line.partNo, line.isCharge && "Charge"].filter(Boolean).join(" · ")}
                    </OneLine>
                  </td>
                  <td>
                    <OneLine fill>{line.description}</OneLine>
                  </td>
                  {someOrders && (
                    <td className="text-muted-foreground">
                      <OneLine className="max-w-40">
                        {line.orderNo === null
                          ? null
                          : orderText({ customerPo: line.customerPo, orderNo: line.orderNo })}
                      </OneLine>
                    </td>
                  )}
                  {/* Nothing prints above the first line, so it has no gap to set. */}
                  {invoice.lines.length > 1 && (
                    <td className="text-center">
                      {index > 0 && (
                        <Checkbox
                          aria-label={`Gap above line ${line.lineNo}`}
                          checked={draft.spaceBefore}
                          onCheckedChange={(checked) =>
                            setLine(line.id, { spaceBefore: checked === true })
                          }
                        />
                      )}
                    </td>
                  )}
                  <td>
                    <IncomeAccountSelect
                      className="h-8 w-44 text-xs"
                      label={`Income account, line ${line.lineNo}`}
                      accounts={accounts}
                      value={draft.incomeAccount}
                      onChange={(incomeAccount) => setLine(line.id, { incomeAccount })}
                    />
                  </td>
                  <td className="text-muted-foreground text-right tabular">
                    {/* Goods bill what was despatched; a charge (the pallets) can be recounted. */}
                    {line.isCharge ? (
                      <Input
                        aria-label={`Quantity, line ${line.lineNo}`}
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step="any"
                        className="text-foreground ml-auto h-8 w-20 text-right tabular"
                        value={draft.quantity}
                        onChange={(e) => setLine(line.id, { quantity: e.target.value })}
                      />
                    ) : (
                      formatNumber(line.quantity)
                    )}
                  </td>
                  <td>
                    <Input
                      aria-label={`Price, line ${line.lineNo}`}
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      className="h-8 w-24 text-right tabular"
                      value={draft.price}
                      onChange={(e) => setLine(line.id, { price: e.target.value })}
                    />
                  </td>
                  <td className="text-muted-foreground">{line.priceUnitCode}</td>
                  <td>
                    <Select
                      value={draft.taxCode}
                      onValueChange={(taxCode) => setLine(line.id, { taxCode })}
                    >
                      <SelectTrigger
                        aria-label={`Tax code, line ${line.lineNo}`}
                        size="sm"
                        className="w-36"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {line.taxCode === null && (
                          <SelectItem value={NO_TAX} disabled>
                            No tax code
                          </SelectItem>
                        )}
                        {taxCodes
                          .filter((t) => t.active || t.code === line.taxCode)
                          .map((t) => (
                            <SelectItem key={t.code} value={t.code}>
                              {taxCodeLabel(taxCodes, t.code)}
                            </SelectItem>
                          ))}
                        {line.taxCode !== null &&
                          !taxCodes.some((t) => t.code === line.taxCode) && (
                            <SelectItem value={line.taxCode}>
                              {line.taxCode} · {formatRate(line.taxRatePct)}%
                            </SelectItem>
                          )}
                      </SelectContent>
                    </Select>
                  </td>
                  <td>
                    <Input
                      aria-label={`PO, line ${line.lineNo}`}
                      className="h-8 w-32"
                      maxLength={60}
                      value={draft.customerPo}
                      onChange={(e) => setLine(line.id, { customerPo: e.target.value })}
                    />
                  </td>
                  <td className="text-right tabular">
                    {value === null ? "—" : formatMoney(value.goods)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <dl className="ml-auto grid w-64 gap-1 text-sm">
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Goods</dt>
          <dd className="tabular">{formatMoney(totals.goods)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Tax</dt>
          <dd className="tabular">{formatMoney(totals.tax)}</dd>
        </div>
        <div className="flex justify-between font-medium">
          <dt>Total</dt>
          <dd className="tabular" data-testid="edit-invoice-total">
            {formatMoney(totals.goods + totals.tax)} {invoice.currencyCode}
          </dd>
        </div>
      </dl>

      {error && (
        <p
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-md px-3 py-2 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />}
          Save invoice
        </Button>
      </DialogFooter>
    </form>
  );
}
