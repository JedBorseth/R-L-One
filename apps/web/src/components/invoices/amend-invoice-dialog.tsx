import { useAtomValue } from "@effect/atom-react";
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
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { useDirtyDialog } from "@/components/confirm";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { ClosedDocumentNote } from "@/components/finance/closed-date";
import { Refusal } from "@/components/refusal";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatMoneyIn } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { amendIssuedInvoiceMutation, amendmentsKey } from "@/rpc/finance";
import { creditedQuantitiesAtom, invoiceKey, invoicesKey } from "@/rpc/invoices";
import { DayNotes, isDay, usePriceUnits, useTaxCodes } from "./document-form";
import { billedGoods, documentTotals } from "./document-totals";
import {
  AccountCell,
  DepositRow,
  DraftRow,
  DraftTable,
  type LineDraft,
  LineFacts,
  LineTaxCell,
  lineChange,
  NO_TAX,
  NumberInCell,
  PoCell,
  readNumber,
  unusable,
  useInvoiceDraft,
} from "./line-drafts";
import { taxCodeRate } from "./tax-codes";

/** What of a credit note's line follows the invoice line it credits, so isn't amended. */
const lockedOn = (line: InvoiceLine) => {
  const credits = line.creditedLineId !== null;
  return {
    unitAndTax: credits,
    price: line.taxCredit || (credits && !line.priceCredit),
    // Its goods went back into stock with it, or it credits tax alone.
    quantity: line.taxCredit || (credits && line.pallets.length > 0),
  };
};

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
        <DialogHead
          title={
            <>
              Amend {credit ? "credit note" : "invoice"} {invoice.invoiceNo}
            </>
          }
        >
          Issued and not yet posted. Every change is recorded with your reason; goods, tax and the
          total are worked out again.{" "}
          {credit && invoice.onAccount
            ? "It is on account, so nothing checks what it credits against an invoice. A quantity of 0 takes a line off."
            : credit
              ? "A line can't credit more than its invoice line has left. A quantity of 0 takes a line off. Only a price credit's price can change."
              : "A new quantity changes what is billed, not the BOL or stock. A price per 1,000 ft², pound or pallet is saved as a price per 1,000 pieces."}{" "}
          The customer already has the issued copy, so send them the amended one.
        </DialogHead>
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
  const save = useSave(amendIssuedInvoiceMutation, [
    invoicesKey,
    invoiceKey(invoice.invoiceNo),
    amendmentsKey(invoice.invoiceNo),
  ]);
  const taxCodes = useTaxCodes();
  const units = usePriceUnits();
  const typed = useInvoiceDraft(invoice);
  const { setLine } = typed;
  const [invoiceDate, setInvoiceDate] = useState<string>(invoice.invoiceDate);
  const [reason, setReason] = useState("");
  const [accountDetails, setAccountDetails] = useState(false);
  const credited = AsyncResult.getOrElse(
    useAtomValue(creditedQuantitiesAtom(invoice.invoiceNo)),
    () => null,
  );

  useDirtyDialog(
    reason !== "" || accountDetails || typed.changed || invoiceDate !== invoice.invoiceDate,
  );

  /**
   * The units a line's price can be typed in: those that count pieces, and for an item also per
   * area, weight or pallet, which the server saves as a price per 1,000.
   */
  const unitsFor = (line: InvoiceLine) =>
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
    (line) => line.depositInvoiceNo === null && revalued(line, typed.draft(line)),
  );
  const totals = changed
    ? documentTotals(
        taxCodes,
        invoice.lines.map((line) => {
          const draft = typed.draft(line);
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

  /** What is wrong with what was typed, or null. */
  const findProblem = (own: ReadonlyArray<InvoiceLine>): string | null => {
    if (reason.trim() === "") return `Say why the ${document} is amended.`;
    if (!isDay(invoiceDate)) return `Enter the ${document} date.`;
    for (const line of own) {
      const { quantity, price, costPrice } = typed.draft(line);
      const needs = (what: string) => `Line ${line.lineNo} needs a ${what} of 0 or more.`;
      if (unusable(quantity)) return needs("quantity");
      if (unusable(price)) return needs("price");
      // A cost box left blank is a cost of 0.
      if (line.costPrice !== null && costPrice.trim() !== "" && unusable(costPrice))
        return needs("cost");
    }
    return null;
  };

  const submit = async () => {
    const own = invoice.lines.filter((line) => line.depositInvoiceNo === null);
    const problem = findProblem(own);
    if (problem !== null) return save.refuse(problem);
    const changes = own.flatMap((line) => lineChange(line, typed.draft(line)) ?? []);
    const saved = await save.run({
      invoiceNo: invoice.invoiceNo,
      reason: reason.trim(),
      ...typed.header,
      ...(invoiceDate !== invoice.invoiceDate ? { invoiceDate: invoiceDate as IsoDate } : {}),
      ...(accountDetails ? { accountDetails } : {}),
      ...(changes.length > 0 ? { lines: changes } : {}),
    });
    if (!saved) return;
    toast.success(
      `${document === "invoice" ? "Invoice" : "Credit note"} ${invoice.invoiceNo} amended`,
      { description: `Total ${formatMoneyIn(saved.value.total, saved.value)}` },
    );
    onDone();
  };

  return (
    <form
      noValidate
      className="grid gap-4"
      onChange={() => save.refuse(null)}
      onSubmit={submits(submit)}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Labelled id="amend-customer-po" label="Customer PO">
          <Input
            id="amend-customer-po"
            value={typed.customerPo}
            maxLength={60}
            autoComplete="off"
            onChange={(e) => typed.setCustomerPo(e.target.value)}
          />
        </Labelled>
        <Labelled
          id="amend-date"
          label={document === "invoice" ? "Invoice date" : "Credit note date"}
        >
          <Input
            id="amend-date"
            type="date"
            value={invoiceDate}
            onChange={(e) => setInvoiceDate(e.target.value)}
          />
          {invoiceDate !== invoice.invoiceDate && <DayNotes day={invoiceDate} />}
        </Labelled>
        <Labelled id="amend-notes" label="Notes">
          <Textarea
            id="amend-notes"
            rows={2}
            value={typed.narrative}
            onChange={(e) => typed.setNarrative(e.target.value)}
          />
        </Labelled>
      </div>

      <DraftTable
        className="max-h-[40vh]"
        tableClass="min-w-[64rem]"
        head={
          <>
            <th className="text-left">Income account</th>
            <th className="text-right">Quantity</th>
            <th className="text-right">Price</th>
            <th className="text-left">Per</th>
            <th className="text-left">Tax code</th>
            <th className="text-right">Cost</th>
            <th className="text-left">PO</th>
          </>
        }
      >
        {invoice.lines.map((line) => {
          if (line.depositInvoiceNo !== null)
            return <DepositRow currency={invoice} key={line.id} line={line} columns={10} />;
          const draft = typed.draft(line);
          const locked = lockedOn(line);
          const box = (key: Exclude<keyof LineDraft, "spaceBefore">) => ({
            name: `line ${line.lineNo}`,
            value: draft[key],
            onChange: (value: string) => setLine(line.id, { [key]: value }),
          });
          return (
            <DraftRow key={line.id}>
              <LineFacts
                line={line}
                kind={
                  line.taxCredit
                    ? "Tax only: void it to change it"
                    : line.priceCredit && "Price credit"
                }
              />
              <AccountCell {...box("incomeAccount")} />
              <td>
                <NumberInCell box="Quantity" disabled={locked.quantity} {...box("quantity")} />
              </td>
              <td>
                <NumberInCell
                  box="Price"
                  currency={invoice}
                  disabled={locked.price}
                  {...box("price")}
                />
              </td>
              <td>
                {line.isCharge ? (
                  // A charge is its quantity times its price, whatever the unit.
                  <span className="text-muted-foreground">{unitChoice(line.priceUnitCode)}</span>
                ) : (
                  <Choice
                    value={draft.priceUnitCode}
                    onChange={(priceUnitCode) => setLine(line.id, { priceUnitCode })}
                    options={[
                      !units.some((u) => u.code === line.priceUnitCode) && [
                        line.priceUnitCode,
                        unitChoice(line.priceUnitCode),
                      ],
                      ...unitsFor(line).map((u) => [u.code, unitChoice(u)] as const),
                    ]}
                    disabled={locked.unitAndTax}
                    aria-label={`Per, line ${line.lineNo}`}
                    size="sm"
                    className="w-24"
                  />
                )}
              </td>
              <LineTaxCell
                line={line}
                taxCodes={taxCodes}
                disabled={locked.unitAndTax}
                {...box("taxCode")}
              />
              <td>
                {line.costPrice === null ? (
                  <span className="text-muted-foreground">—</span>
                ) : (
                  <NumberInCell box="Cost" {...box("costPrice")} />
                )}
              </td>
              <PoCell {...box("customerPo")} />
            </DraftRow>
          );
        })}
      </DraftTable>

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
              {formatMoneyIn(value, invoice)}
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

      <Labelled id="amend-reason" label="Reason for the amendment">
        <Textarea
          id="amend-reason"
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Labelled>

      <Refusal message={save.error} />
      <DialogButtons onCancel={onDone} locked={save.busy} save="Save amendment" busy={save.busy} />
    </form>
  );
}
