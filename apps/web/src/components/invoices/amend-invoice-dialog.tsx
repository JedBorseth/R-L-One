import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type InvoiceDetail,
  type InvoiceLine,
  type IsoDate,
  isPieceUnit,
  measureOf,
  priceUnitOf,
  roundLinePrice,
  roundMoney,
  unitChoice,
  unitsOnce,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Loader2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { condensedTable } from "@/components/data-table/condensed";
import { ClosedDateNote, ClosedDocumentNote, NoPeriodNote } from "@/components/finance/closed-date";
import { IncomeAccountSelect, useIncomeAccounts } from "@/components/invoices/income-account";
import { taxCodeLabel, taxCodeRate } from "@/components/invoices/tax-codes";
import { fillColumn, OneLine } from "@/components/one-line";
import { PriceInput } from "@/components/price-input";
import { Refusal } from "@/components/refusal";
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
import { formatMoneyIn } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { cn } from "@/lib/utils";
import { amendIssuedInvoiceMutation, amendmentsKey } from "@/rpc/finance";
import {
  creditedQuantitiesAtom,
  invoiceKey,
  invoicesKey,
  invoiceTaxCodesAtom,
  priceUnitsAtom,
} from "@/rpc/invoices";
import { DepositRow } from "./deposit-row";
import { billedGoods, documentTotals, known } from "./document-totals";

/**
 * An issued invoice or credit note that accounting has not posted yet can be amended in place
 * (PCKs025): customer PO, notes, date, and each line's quantity, price, per, tax code, cost and
 * PO. Each change is kept with the reason. A credit note's line keeps the unit and tax code it was
 * invoiced in, and its price unless it is a price credit. A posted invoice is corrected by a
 * credit note.
 */
export const canAmendInvoice = (invoice: InvoiceDetail) => invoice.status === "issued";

/** What of a credit note's line follows the invoice line it credits, so isn't amended. */
const lockedOn = (line: InvoiceDetail["lines"][number]) => {
  const credits = line.creditedLineId !== null;
  return {
    unitAndTax: credits,
    price: line.taxCredit || (credits && !line.priceCredit),
    // Its goods went back into stock with it, or it credits tax alone.
    quantity: line.taxCredit || (credits && line.pallets.length > 0),
  };
};

interface LineDraft {
  quantity: string;
  price: string;
  priceUnitCode: string;
  taxCode: string;
  costPrice: string;
  customerPo: string;
  /** "" = no account (a line raised before there were accounts). */
  incomeAccount: string;
}

const NO_TAX = "__none__";
/** A box's number; NaN while it is blank or can't be read. */
const readNumber = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));
const numberText = (n: number | null) => (n === null ? "" : String(n));

export function AmendInvoiceDialog({
  invoice,
  open,
  onOpenChange,
}: {
  readonly invoice: InvoiceDetail;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const credit = invoice.type === "credit_note";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-7xl">
        <DialogHeader>
          <DialogTitle>
            Amend {credit ? "credit note" : "invoice"} {invoice.invoiceNo}
          </DialogTitle>
          <DialogDescription>
            Issued and not yet posted. Every change is recorded with your reason; goods, tax and the
            total are worked out again.{" "}
            {credit && invoice.onAccount
              ? "It is on account, so nothing checks what it credits against an invoice. A quantity of 0 takes a line off."
              : credit
                ? "A line can't credit more than its invoice line has left. A quantity of 0 takes a line off. Only a price credit's price can change."
                : "A new quantity changes what is billed, not the BOL or stock. A price per 1,000 ft², pound or pallet is saved as a price per 1,000 pieces."}{" "}
            The customer already has the issued copy, so send them the amended one.
          </DialogDescription>
        </DialogHeader>
        <ClosedDocumentNote date={invoice.invoiceDate}>
          {`Its date, quantities, prices and tax stay as they are: ${
            credit
              ? "bill the difference on a manual invoice, or raise another credit"
              : "credit it and bill it again"
          }. The PO, notes, costs and income accounts can still be put right.`}
        </ClosedDocumentNote>
        {open && <AmendForm invoice={invoice} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function AmendForm({
  invoice: live,
  onDone,
}: {
  readonly invoice: InvoiceDetail;
  readonly onDone: () => void;
}) {
  // The invoice as it was when the form opened. Live updates replace the prop while someone
  // types; comparing with that would send every untouched field back to its old value.
  const [invoice] = useState(live);
  const document = invoice.type === "credit_note" ? "credit note" : "invoice";
  const amend = useAtomSet(amendIssuedInvoiceMutation, { mode: "promiseExit" });
  const taxCodes = AsyncResult.getOrElse(useAtomValue(invoiceTaxCodesAtom), () => []);
  const units = AsyncResult.getOrElse(useAtomValue(priceUnitsAtom), () => []);
  const accounts = useIncomeAccounts();
  const [customerPo, setCustomerPo] = useState(invoice.customerPo);
  const [narrative, setNarrative] = useState(invoice.narrative);
  const [invoiceDate, setInvoiceDate] = useState<string>(invoice.invoiceDate);
  const [reason, setReason] = useState("");
  const [accountDetails, setAccountDetails] = useState(false);
  const [opened] = useState<Record<number, LineDraft>>(() =>
    Object.fromEntries(
      invoice.lines.map((l) => [
        l.id,
        {
          quantity: numberText(l.quantity),
          price: numberText(l.price),
          priceUnitCode: l.priceUnitCode,
          taxCode: l.taxCode ?? NO_TAX,
          costPrice: numberText(l.costPrice),
          customerPo: l.customerPo,
          incomeAccount: l.incomeAccount ?? "",
        },
      ]),
    ),
  );
  const [lines, setLines] = useState(opened);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setLine = (id: number, change: Partial<LineDraft>) =>
    setLines((current) => ({ ...current, [id]: { ...current[id]!, ...change } }));
  const credited = AsyncResult.getOrElse(
    useAtomValue(creditedQuantitiesAtom(invoice.invoiceNo)),
    () => null,
  );

  useDirtyDialog(
    reason !== "" ||
      accountDetails ||
      customerPo !== invoice.customerPo ||
      narrative !== invoice.narrative ||
      invoiceDate !== invoice.invoiceDate ||
      JSON.stringify(lines) !== JSON.stringify(opened),
  );

  /**
   * The units a line's price can be typed in: those that count pieces, and for an item also per
   * area, weight or pallet, which the server saves as a price per 1,000.
   */
  const unitsFor = (line: InvoiceDetail["lines"][number]) =>
    unitsOnce(units, line.priceUnitCode).filter((row) => {
      const unit = priceUnitOf(row);
      return (
        row.code === line.priceUnitCode ||
        isPieceUnit(unit) ||
        (line.partId !== null && measureOf(unit) !== null)
      );
    });

  /** Whether a line's quantity, price, per or tax code changed: its goods or tax come out new. */
  const revalued = (line: InvoiceLine, draft: LineDraft) =>
    Number(draft.quantity) !== line.quantity ||
    Number(draft.price) !== line.price ||
    draft.priceUnitCode !== line.priceUnitCode ||
    draft.taxCode !== (line.taxCode ?? NO_TAX);

  /**
   * What the document comes to as amended, as the server will work it out; NaN, a dash, while a
   * box can't be read, or for what only the server knows: a price per area or weight, and what a
   * credit note's line has left of the invoice line it credits.
   */
  const goodsOf = (line: InvoiceLine, draft: LineDraft) => {
    const quantity = roundMoney(readNumber(draft.quantity));
    const typed = readNumber(draft.price);
    const price = typed === line.price ? typed : roundLinePrice(typed);
    const repriced =
      quantity !== line.quantity ||
      price !== line.price ||
      draft.priceUnitCode !== line.priceUnitCode;
    if (!repriced) return line.goodsValue ?? Number.NaN;
    if (line.creditedLineId !== null || quantity < 0 || price < 0) return Number.NaN;
    const unit = units.find((u) => u.code === draft.priceUnitCode);
    const perValue =
      (unit && priceUnitOf(unit).perValue) ??
      invoice.priceUnits.find((u) => u.code === draft.priceUnitCode)?.perValue;
    if (perValue === undefined || (unit && !isPieceUnit(priceUnitOf(unit)))) return Number.NaN;
    return billedGoods(line, quantity, price, perValue);
  };
  const changed = invoice.lines.some(
    (line) => line.depositInvoiceNo === null && revalued(line, lines[line.id]!),
  );
  const totals = changed
    ? documentTotals(
        taxCodes,
        invoice.lines.map((line) => {
          const draft = lines[line.id]!;
          const keeps = line.depositInvoiceNo !== null || credited?.has(line.id);
          return {
            goods: goodsOf(line, draft),
            taxCode: draft.taxCode === NO_TAX ? null : draft.taxCode,
            ratePct:
              draft.taxCode === (line.taxCode ?? NO_TAX)
                ? line.taxRatePct
                : (taxCodeRate(taxCodes, draft.taxCode) ?? 0),
            fixedTax: keeps ? (line.taxValue ?? 0) : undefined,
          };
        }),
      )
    : { goods: invoice.goodsTotal ?? Number.NaN, tax: invoice.taxTotal ?? Number.NaN };

  const submit = async () => {
    setError(null);
    if (reason.trim() === "") {
      setError(`Say why the ${document} is amended.`);
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(invoiceDate)) {
      setError(`Enter the ${document} date.`);
      return;
    }
    const changes = [];
    for (const line of invoice.lines) {
      if (line.depositInvoiceNo !== null) continue;
      const draft = lines[line.id]!;
      const quantity = Number(draft.quantity);
      const price = Number(draft.price);
      const cost = Number(draft.costPrice);
      if (draft.quantity.trim() === "" || !Number.isFinite(quantity) || quantity < 0) {
        setError(`Line ${line.lineNo} needs a quantity of 0 or more.`);
        return;
      }
      if (draft.price.trim() === "" || !Number.isFinite(price) || price < 0) {
        setError(`Line ${line.lineNo} needs a price of 0 or more.`);
        return;
      }
      if (line.costPrice !== null && (!Number.isFinite(cost) || cost < 0)) {
        setError(`Line ${line.lineNo} needs a cost of 0 or more.`);
        return;
      }
      const change = {
        invoiceLineId: line.id,
        ...(quantity !== line.quantity ? { quantity } : {}),
        ...(price !== line.price ? { price } : {}),
        ...(draft.priceUnitCode !== line.priceUnitCode
          ? { priceUnitCode: draft.priceUnitCode }
          : {}),
        ...(draft.taxCode !== (line.taxCode ?? NO_TAX) && draft.taxCode !== NO_TAX
          ? { taxCode: draft.taxCode }
          : {}),
        ...(line.costPrice !== null && cost !== line.costPrice ? { costPrice: cost } : {}),
        ...(draft.customerPo.trim() !== line.customerPo
          ? { customerPo: draft.customerPo.trim() }
          : {}),
        ...(draft.incomeAccount !== "" && draft.incomeAccount !== (line.incomeAccount ?? "")
          ? { incomeAccount: draft.incomeAccount }
          : {}),
      };
      if (Object.keys(change).length > 1) changes.push(change);
    }
    setBusy(true);
    const exit = await amend({
      payload: {
        invoiceNo: invoice.invoiceNo,
        reason: reason.trim(),
        ...(customerPo.trim() !== invoice.customerPo ? { customerPo: customerPo.trim() } : {}),
        ...(narrative.trim() !== invoice.narrative ? { narrative: narrative.trim() } : {}),
        ...(invoiceDate !== invoice.invoiceDate ? { invoiceDate: invoiceDate as IsoDate } : {}),
        ...(accountDetails ? { accountDetails } : {}),
        ...(changes.length > 0 ? { lines: changes } : {}),
      },
      reactivityKeys: [
        invoicesKey,
        invoiceKey(invoice.invoiceNo),
        amendmentsKey(invoice.invoiceNo),
      ],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        `${document === "invoice" ? "Invoice" : "Credit note"} ${invoice.invoiceNo} amended`,
        {
          description: `Total ${formatMoneyIn(exit.value.total, exit.value)}`,
        },
      );
      onDone();
    } else {
      setError(describeExit(exit));
    }
  };

  return (
    <form
      noValidate
      className="grid gap-4"
      onChange={() => setError(null)}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="grid gap-2">
          <Label htmlFor="amend-customer-po">Customer PO</Label>
          <Input
            id="amend-customer-po"
            value={customerPo}
            maxLength={60}
            autoComplete="off"
            onChange={(e) => setCustomerPo(e.target.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="amend-date">
            {document === "invoice" ? "Invoice date" : "Credit note date"}
          </Label>
          <Input
            id="amend-date"
            type="date"
            value={invoiceDate}
            onChange={(e) => setInvoiceDate(e.target.value)}
          />
          {invoiceDate !== invoice.invoiceDate && <ClosedDateNote date={invoiceDate} />}
          {invoiceDate !== invoice.invoiceDate && <NoPeriodNote dates={[invoiceDate]} />}
        </div>
        <div className="grid gap-2">
          <Label htmlFor="amend-notes">Notes</Label>
          <Textarea
            id="amend-notes"
            rows={2}
            value={narrative}
            onChange={(e) => setNarrative(e.target.value)}
          />
        </div>
      </div>

      <div className="max-h-[40vh] overflow-auto rounded-lg border">
        <table className={cn("w-full min-w-[64rem] text-sm", condensedTable)}>
          <thead className="bg-muted/40 text-muted-foreground text-xs">
            <tr className="sm:[&>th]:whitespace-nowrap [&>th]:h-8 [&>th]:px-2 [&>th]:font-medium">
              <th className="text-right">Line</th>
              <th className="text-left">Item</th>
              <th className={cn(fillColumn, "text-left")}>Description</th>
              <th className="text-left">Income account</th>
              <th className="text-right">Quantity</th>
              <th className="text-right">Price</th>
              <th className="text-left">Per</th>
              <th className="text-left">Tax code</th>
              <th className="text-right">Cost</th>
              <th className="text-left">PO</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line) => {
              const draft = lines[line.id]!;
              const locked = lockedOn(line);
              if (line.depositInvoiceNo !== null) {
                return (
                  <DepositRow
                    currency={invoice}
                    key={line.id}
                    line={line}
                    columns={10}
                    amount={line.goodsValue}
                  />
                );
              }
              return (
                <tr key={line.id} className="border-t [&>td]:px-2 [&>td]:py-1.5">
                  <td className="text-muted-foreground text-right tabular">{line.lineNo}</td>
                  <td className="text-muted-foreground">
                    <OneLine className="max-w-40">
                      {[
                        line.partNo,
                        line.isCharge && "Charge",
                        line.taxCredit
                          ? "Tax only: void it to change it"
                          : line.priceCredit && "Price credit",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </OneLine>
                  </td>
                  <td>
                    <OneLine fill>{line.description}</OneLine>
                  </td>
                  <td>
                    <IncomeAccountSelect
                      className="h-8 w-44 text-xs"
                      label={`Income account, line ${line.lineNo}`}
                      accounts={accounts}
                      value={draft.incomeAccount}
                      onChange={(incomeAccount) => setLine(line.id, { incomeAccount })}
                    />
                  </td>
                  <td>
                    <Input
                      aria-label={`Quantity, line ${line.lineNo}`}
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      className="h-8 w-24 text-right tabular"
                      value={draft.quantity}
                      disabled={locked.quantity}
                      onChange={(e) => setLine(line.id, { quantity: e.target.value })}
                    />
                  </td>
                  <td>
                    <PriceInput
                      twin={cadTwin(invoice)}
                      stacked
                      aria-label={`Price, line ${line.lineNo}`}
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      className="h-8 w-24 text-right tabular"
                      value={draft.price}
                      disabled={locked.price}
                      onChange={(e) => setLine(line.id, { price: e.target.value })}
                    />
                  </td>
                  <td>
                    {line.isCharge ? (
                      // A charge is its quantity times its price, whatever the unit.
                      <span className="text-muted-foreground">
                        {unitChoice(line.priceUnitCode)}
                      </span>
                    ) : (
                      <Select
                        value={draft.priceUnitCode}
                        disabled={locked.unitAndTax}
                        onValueChange={(priceUnitCode) => setLine(line.id, { priceUnitCode })}
                      >
                        <SelectTrigger
                          aria-label={`Per, line ${line.lineNo}`}
                          size="sm"
                          className="w-24"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {!units.some((u) => u.code === line.priceUnitCode) && (
                            <SelectItem value={line.priceUnitCode}>
                              {unitChoice(line.priceUnitCode)}
                            </SelectItem>
                          )}
                          {unitsFor(line).map((u) => (
                            <SelectItem key={u.code} value={u.code}>
                              {unitChoice(u)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </td>
                  <td>
                    <Select
                      value={draft.taxCode}
                      disabled={locked.unitAndTax}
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
                        {line.taxCode !== null &&
                          !taxCodes.some((t) => t.code === line.taxCode) && (
                            <SelectItem value={line.taxCode}>{line.taxCode}</SelectItem>
                          )}
                        {taxCodes
                          .filter((t) => t.active || t.code === line.taxCode)
                          .map((t) => (
                            <SelectItem key={t.code} value={t.code}>
                              {taxCodeLabel(taxCodes, t.code)}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </td>
                  <td>
                    {line.costPrice === null ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <Input
                        aria-label={`Cost, line ${line.lineNo}`}
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step="any"
                        className="h-8 w-24 text-right tabular"
                        value={draft.costPrice}
                        onChange={(e) => setLine(line.id, { costPrice: e.target.value })}
                      />
                    )}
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
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <dl className="ml-auto grid min-w-64 gap-1 text-sm">
        {(
          [
            ["Goods", totals.goods, invoice.goodsTotal],
            ["Tax", totals.tax, invoice.taxTotal],
            ["Total", roundMoney(totals.goods + totals.tax), invoice.total],
          ] as const
        ).map(([label, value, before]) => (
          <div key={label} className="flex justify-between gap-6 last:font-medium">
            <dt className="not-last:text-muted-foreground">{label}</dt>
            <dd className="tabular" data-testid={`amend-${label.toLowerCase()}`}>
              {changed && value !== before && (
                <span className="text-muted-foreground mr-2 font-normal line-through">
                  {formatMoneyIn(before, invoice)}
                </span>
              )}
              {formatMoneyIn(known(value), invoice)}
            </dd>
          </div>
        ))}
        {Number.isNaN(totals.goods) && (
          <p className="text-muted-foreground text-xs">
            A dash is worked out when you save, or waits for a number that can be read.
          </p>
        )}
      </dl>

      <div className="flex items-start gap-2">
        <Checkbox
          id="amend-account-details"
          checked={accountDetails}
          onCheckedChange={(checked) => setAccountDetails(checked === true)}
        />
        <Label htmlFor="amend-account-details" className="grid gap-0.5 font-normal">
          <span>Use the customer's address, terms and tax number as they are now</span>
          <span className="text-muted-foreground text-xs">
            The {document} keeps the ones from the day it was issued. Correct the customer or
            delivery address first, then tick this.
          </span>
        </Label>
      </div>

      <div className="grid gap-2">
        <Label htmlFor="amend-reason">Reason for the amendment</Label>
        <Textarea
          id="amend-reason"
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>

      <Refusal message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />}
          Save amendment
        </Button>
      </DialogFooter>
    </form>
  );
}
