import { useAtomValue } from "@effect/atom-react";
import {
  type InvoiceDetail,
  type InvoiceLine,
  invoiceDeliveryWarning,
  notDeliveredText,
  roundLinePrice,
  roundMoney,
  unitPer,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PlusIcon, XIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { useDirtyDialog } from "@/components/confirm";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { OneLine } from "@/components/one-line";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatMoneyIn, formatNumber } from "@/lib/format";
import { orderText } from "@/lib/order-ref";
import { useSave } from "@/lib/use-save";
import { customerReturnsKey } from "@/rpc/customer-returns";
import { despatchKey } from "@/rpc/despatch";
import {
  chargeItemsAtom,
  invoiceKey,
  invoicesKey,
  updatePendingInvoiceMutation,
} from "@/rpc/invoices";
import { deliveryCount, fewestBilled } from "./billed-quantity";
import { TotalRow, useTaxCodes } from "./document-form";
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
import { taxCodeLabel, taxCodeRate } from "./tax-codes";

/** A line to add: a charge item (Setup > Codes), or one typed. */
interface NewLine {
  readonly key: number;
  /** "" = typed. */
  chargeType: string;
  description: string;
  quantity: string;
  price: string;
  taxCode: string;
  incomeAccount: string;
}

/** A line one of whose boxes can't be read. */
const UNREAD = { goods: Number.NaN, ratePct: 0 };
/** Select value for a new line that is typed, not a charge item. */
const TYPED = "__typed__";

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
        <DialogHead title={<>Edit invoice {invoice.invoiceNo}</>}>
          Not issued yet, so it can still be corrected. When fewer arrived than were shipped, or
          some came back, lower the quantity and say why. Goods, tax and the total are worked out
          again when you save. Add a charge that was forgotten with Add charge. Once issued it is
          amended with a reason until it is posted, and after that corrected by a credit note.
        </DialogHead>
        {open && <EditInvoiceForm invoice={invoice} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

/** The first thing wrong with any of these, or null. */
const firstOf = <T,>(
  items: ReadonlyArray<T>,
  problem: (item: T, index: number) => string | null,
): string | null => {
  for (const [index, item] of items.entries()) {
    const found = problem(item, index);
    if (found !== null) return found;
  }
  return null;
};

/** Goods billed that the customer has not got, and a button that lowers their quantities to what it has. */
const LowerTo = ({
  counts,
  setLine,
  button,
  children,
}: {
  readonly counts: ReadonlyArray<{ readonly line: InvoiceLine; readonly count: number }>;
  readonly setLine: (id: number, change: Partial<LineDraft>) => void;
  readonly button: string;
  readonly children: ReactNode;
}) => (
  <div className="bg-warning-soft text-warning-ink flex flex-wrap items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-sm">
    <p>{children}</p>
    <Button
      size="sm"
      variant="outline"
      onClick={() => {
        for (const { line, count } of counts) setLine(line.id, { quantity: String(count) });
      }}
    >
      {button}
    </Button>
  </div>
);

const TakeOff = ({ name, onClick }: { readonly name: string; readonly onClick: () => void }) => (
  <Button
    variant="ghost"
    size="icon"
    className="size-8"
    aria-label={`Take off ${name}`}
    onClick={onClick}
  >
    <XIcon />
  </Button>
);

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
  // Goods taken off settle their return, and the delivery problem with it.
  const save = useSave(updatePendingInvoiceMutation, [
    invoicesKey,
    invoiceKey(invoice.invoiceNo),
    customerReturnsKey,
    despatchKey,
  ]);
  const taxCodes = useTaxCodes();
  const typed = useInvoiceDraft(invoice);
  const { setLine } = typed;
  const recorded =
    invoiceDeliveryWarning(invoice) ??
    (invoice.notDelivered?.kind === "supplier_part" ? notDeliveredText(invoice.notDelivered) : "");
  const { noneArrived, arrived } = deliveryCount(invoice);
  const fewest = (line: InvoiceLine) => fewestBilled(line, invoice);
  /** The lines counted short at the door, or not taken, that this invoice still bills for more. */
  const billedShort = invoice.lines.flatMap((line) => {
    const count = arrived(line);
    return count !== undefined && count < line.quantity ? [{ line, count }] : [];
  });
  /** The lines whose goods came back, uncredited, that it still bills as if they had not. */
  const cameBack = invoice.lines.flatMap((line) =>
    fewest(line) !== null &&
    arrived(line) === undefined &&
    line.keptQuantity !== null &&
    line.keptQuantity < line.quantity
      ? [{ line, count: line.keptQuantity }]
      : [],
  );
  const returnNos = invoice.returnsToCredit.flatMap((r) => (r.billedAgain ? [] : [r.returnNo]));
  const returned = `Goods came back on ${returnNos.length === 1 ? "return" : "returns"} ${returnNos.join(", ")}`;
  /** Why the quantity of goods billed changed: what the delivery or return says, to start with. */
  const [quantityReason, setQuantityReason] = useState(
    recorded !== "" ? recorded : cameBack.length > 0 ? returned : "",
  );
  const requantified = invoice.lines.some(
    (line) => fewest(line) !== null && Number(typed.draft(line).quantity) !== line.quantity,
  );
  const charges = AsyncResult.getOrElse(useAtomValue(chargeItemsAtom), () => []);
  const [added, setAdded] = useState<ReadonlyArray<NewLine>>([]);
  /** Lines added here before and now taken off. */
  const [removed, setRemoved] = useState<ReadonlySet<number>>(new Set());
  const kept = invoice.lines.filter((line) => !removed.has(line.id));
  const per = new Map(invoice.priceUnits.map((u) => [u.code, u.perValue]));
  const rateOf = (code: string, line: InvoiceLine) => {
    if (code === NO_TAX) return 0;
    if (code === line.taxCode) return line.taxRatePct;
    return taxCodeRate(taxCodes, code) ?? 0;
  };

  /**
   * The line's goods and tax as the server will work them out: again when the price or quantity
   * changed, the tax when its code did too, and otherwise as they are.
   */
  const lineValue = (line: InvoiceLine, draft: LineDraft) => {
    // As the server prices it: a new price to 3 decimals, one left alone as it is.
    const typed = Number(draft.price);
    const price = typed === line.price ? typed : roundLinePrice(typed);
    const quantity = roundMoney(Number(draft.quantity));
    const repriced = price !== line.price || quantity !== line.quantity;
    const retaxed = draft.taxCode !== (line.taxCode ?? NO_TAX);
    const ratePct = rateOf(draft.taxCode, line);
    if (!repriced && !retaxed && line.goodsValue !== null && line.taxValue !== null) {
      return { goods: line.goodsValue, ratePct };
    }
    if (!Number.isFinite(readNumber(draft.price))) return null;
    if (!Number.isFinite(readNumber(draft.quantity))) return null;
    const goods =
      repriced || line.goodsValue === null
        ? billedGoods(line, quantity, price, per.get(line.priceUnitCode) ?? 1)
        : line.goodsValue;
    return { goods, ratePct };
  };
  const newLineValue = (line: NewLine) => {
    const quantity = readNumber(line.quantity);
    const price = roundLinePrice(readNumber(line.price));
    if (!Number.isFinite(quantity) || !Number.isFinite(price)) return null;
    const goods = roundMoney(roundMoney(quantity) * price);
    const ratePct = line.taxCode === NO_TAX ? 0 : (taxCodeRate(taxCodes, line.taxCode) ?? 0);
    return { goods, ratePct };
  };
  const codeOf = (code: string) => (code === NO_TAX ? null : code);
  const totals = documentTotals(taxCodes, [
    ...kept.map((line) => ({
      ...(lineValue(line, typed.draft(line)) ?? UNREAD),
      taxCode: codeOf(typed.draft(line).taxCode),
      fixedTax: line.depositInvoiceNo === null ? undefined : (line.taxValue ?? 0),
    })),
    // One with no price yet bills nothing yet.
    ...added
      .filter((line) => line.price.trim() !== "" && line.quantity.trim() !== "")
      .map((line) => ({ ...(newLineValue(line) ?? UNREAD), taxCode: codeOf(line.taxCode) })),
  ]);

  // A new line starts at the tax code of the invoice's other lines: they go to the same place.
  const usualTax = invoice.lines[0]?.taxCode ?? NO_TAX;
  const addLine = () =>
    setAdded((current) => [
      ...current,
      {
        key: (current.at(-1)?.key ?? 0) + 1,
        chargeType: "",
        description: "",
        quantity: "1",
        price: "",
        taxCode: usualTax,
        incomeAccount: "",
      },
    ]);
  const setNew = (key: number, change: Partial<NewLine>) =>
    setAdded((current) =>
      current.map((line) => (line.key === key ? { ...line, ...change } : line)),
    );
  /** A charge item fills in what it is set up with; every value stays editable. */
  const pickCharge = (key: number, code: string) => {
    const charge = charges.find((c) => c.code === code);
    if (!charge) return setNew(key, { chargeType: "" });
    const { price, taxCode, incomeAccount } = charge.attributes;
    // Its price is in Canadian dollars.
    const rate = invoice.currencyCode === "CAD" ? null : invoice.exchangeRate;
    setNew(key, {
      chargeType: code,
      description: charge.description,
      price:
        typeof price === "number" ? String(rate === null ? price : roundMoney(price / rate)) : "",
      taxCode: typeof taxCode === "string" ? taxCode : usualTax,
      incomeAccount: typeof incomeAccount === "string" ? incomeAccount : "",
    });
  };

  useDirtyDialog(added.length > 0 || removed.size > 0 || typed.changed);

  /** What is wrong with a line the invoice has, or null. */
  const problemOf = (line: InvoiceLine): string | null => {
    const { price, quantity } = typed.draft(line);
    if (unusable(price)) return `Line ${line.lineNo} needs a price of 0 or more.`;
    if (unusable(quantity)) return `Line ${line.lineNo} needs a quantity of 0 or more.`;
    const least = fewest(line);
    if (least === null || Number(quantity) === line.quantity) return null;
    if (Number(quantity) > line.raisedQuantity)
      return `Line ${line.lineNo} can bill no more than the ${formatNumber(line.raisedQuantity)} that shipped.`;
    return Number(quantity) < least
      ? `Line ${line.lineNo} can bill no fewer than ${formatNumber(least)}, which is what the customer kept.`
      : null;
  };
  const problemOfNew = (line: NewLine, index: number): string | null => {
    const name = `New line ${index + 1}`;
    if (line.description.trim() === "") return `${name} needs a description.`;
    if (unusable(line.quantity) || Number(line.quantity) === 0)
      return `${name} needs a quantity over 0.`;
    return unusable(line.price) ? `${name} needs a price of 0 or more.` : null;
  };

  const submit = async () => {
    // A deposit is worked out again from what the other lines come to once they are saved.
    const own = kept.filter((line) => line.depositInvoiceNo === null);
    const problem =
      firstOf(own, problemOf) ??
      (requantified && quantityReason.trim() === ""
        ? "Say why the quantity billed changed."
        : firstOf(added, problemOfNew));
    if (problem !== null) return save.refuse(problem);
    const saved = await save.run({
      invoiceNo: invoice.invoiceNo,
      ...typed.header,
      lines: own.flatMap((line) => lineChange(line, typed.draft(line)) ?? []),
      ...(requantified ? { quantityReason: quantityReason.trim() } : {}),
      ...(added.length > 0
        ? {
            addLines: added.map((line) => ({
              ...(line.chargeType === "" ? {} : { chargeType: line.chargeType }),
              description: line.description.trim(),
              quantity: Number(line.quantity),
              price: Number(line.price),
              ...(line.taxCode === NO_TAX ? {} : { taxCode: line.taxCode }),
              ...(line.incomeAccount === "" ? {} : { incomeAccount: line.incomeAccount }),
            })),
          }
        : {}),
      ...(removed.size > 0 ? { removeLineIds: [...removed] } : {}),
    });
    if (!saved) return;
    toast.success(`Invoice ${invoice.invoiceNo} saved`, {
      description: `Total ${formatMoneyIn(saved.value.total, saved.value)}`,
    });
    onDone();
  };

  const someOrders = invoice.lines.some((line) => line.orderNo !== null);
  const someGaps = invoice.lines.length > 1;
  // Only a line added by hand can come off: the others bill what was despatched.
  const someTakeOff = added.length > 0 || kept.some((line) => line.addedByHand);

  return (
    <form noValidate className="grid gap-4" onSubmit={submits(submit)}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Labelled id="invoice-customer-po" label="Customer PO">
          <Input
            id="invoice-customer-po"
            value={typed.customerPo}
            onChange={(e) => typed.setCustomerPo(e.target.value)}
            maxLength={60}
            autoComplete="off"
            placeholder={invoice.salesOrderNo === null ? "Each line has its own" : ""}
          />
        </Labelled>
        <Labelled id="invoice-notes" label="Notes">
          <Textarea
            id="invoice-notes"
            value={typed.narrative}
            onChange={(e) => typed.setNarrative(e.target.value)}
            rows={2}
          />
        </Labelled>
      </div>

      {billedShort.length > 0 && (
        <LowerTo
          counts={billedShort}
          setLine={setLine}
          button={noneArrived ? "Bill none of the goods" : "Bill what arrived"}
        >
          {recorded}.{" "}
          {noneArrived
            ? "Its goods are still billed; check its charges too."
            : `${invoice.deliveryProblem === null ? "The supplier has delivered" : "Counted at the door"}: ${billedShort
                .map(
                  ({ line, count }) =>
                    `line ${line.lineNo}, ${formatNumber(count)} of ${formatNumber(line.quantity)}`,
                )
                .join("; ")}.`}
        </LowerTo>
      )}

      {cameBack.length > 0 && (
        <LowerTo counts={cameBack} setLine={setLine} button="Take off what came back">
          {returned}, and this invoice still bills them:{" "}
          {cameBack
            .map(
              ({ line, count }) =>
                `line ${line.lineNo}, ${formatNumber(roundMoney(line.quantity - count))} of ${formatNumber(line.quantity)}`,
            )
            .join("; ")}
          . Taking them off settles the return.
        </LowerTo>
      )}

      <DraftTable
        className="max-h-[45vh]"
        tableClass="min-w-[68rem]"
        head={
          <>
            {someOrders && <th className="text-left">Order</th>}
            {someGaps && <th className="text-center">Gap above</th>}
            <th className="text-left">Income account</th>
            <th className="text-right">Quantity</th>
            <th className="text-right">Price</th>
            <th className="text-left">Per</th>
            <th className="text-left">Tax code</th>
            <th className="text-left">PO</th>
            <th className="text-right">Goods</th>
            {someTakeOff && (
              <th>
                <span className="sr-only">Take off</span>
              </th>
            )}
          </>
        }
      >
        {kept.map((line, index) => {
          if (line.depositInvoiceNo !== null) {
            return (
              <DepositRow
                currency={invoice}
                key={line.id}
                line={line}
                columns={10 + Number(someOrders) + Number(someGaps)}
              />
            );
          }
          const draft = typed.draft(line);
          const box = (key: "quantity" | "price" | "taxCode" | "customerPo" | "incomeAccount") => ({
            name: `line ${line.lineNo}`,
            value: draft[key],
            onChange: (value: string) => setLine(line.id, { [key]: value }),
          });
          return (
            <DraftRow key={line.id}>
              <LineFacts line={line} />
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
              {someGaps && (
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
              <AccountCell {...box("incomeAccount")} />
              <td className="text-muted-foreground text-right tabular">
                {/* Goods bill what shipped, or fewer when they did not all arrive or some came
                    back; a charge (the pallets) can be recounted. */}
                {line.isCharge || fewest(line) !== null ? (
                  <NumberInCell
                    box="Quantity"
                    className="text-foreground ml-auto w-20"
                    {...box("quantity")}
                  />
                ) : (
                  formatNumber(line.quantity)
                )}
              </td>
              <td>
                <NumberInCell box="Price" currency={invoice} {...box("price")} />
              </td>
              <td className="text-muted-foreground whitespace-nowrap">
                {unitPer(line.priceUnitCode)}
              </td>
              <LineTaxCell line={line} taxCodes={taxCodes} withRate {...box("taxCode")} />
              <PoCell {...box("customerPo")} />
              <td className="text-right tabular">
                {formatMoneyIn(lineValue(line, draft)?.goods, invoice)}
              </td>
              {someTakeOff && (
                <td>
                  {line.addedByHand && (
                    <TakeOff
                      name={`line ${line.lineNo}`}
                      onClick={() => setRemoved((current) => new Set([...current, line.id]))}
                    />
                  )}
                </td>
              )}
            </DraftRow>
          );
        })}
        {added.map((line, index) => {
          const name = `new line ${index + 1}`;
          const box = (key: "quantity" | "price" | "taxCode" | "incomeAccount") => ({
            name,
            value: line[key],
            onChange: (value: string) => setNew(line.key, { [key]: value }),
          });
          return (
            <DraftRow key={`new-${line.key}`}>
              <td />
              <td>
                {charges.length > 0 && (
                  <Choice
                    value={line.chargeType || TYPED}
                    onChange={(code) => pickCharge(line.key, code)}
                    options={[
                      [TYPED, "Typed"],
                      ...charges.map(
                        (c) =>
                          [
                            c.code,
                            c.description ? `${c.code} · ${c.description}` : c.code,
                          ] as const,
                      ),
                    ]}
                    aria-label={`Charge item, ${name}`}
                    size="sm"
                    className="w-40"
                  />
                )}
              </td>
              <td>
                <Input
                  aria-label={`Description, ${name}`}
                  className="h-8 min-w-48"
                  maxLength={500}
                  placeholder="What it is for"
                  value={line.description}
                  onChange={(e) => setNew(line.key, { description: e.target.value })}
                />
              </td>
              {someOrders && <td />}
              {someGaps && <td />}
              <AccountCell {...box("incomeAccount")} />
              <td>
                <NumberInCell box="Quantity" className="ml-auto w-20" {...box("quantity")} />
              </td>
              <td>
                <NumberInCell box="Price" currency={invoice} {...box("price")} />
              </td>
              <td />
              <td>
                <Choice
                  value={line.taxCode}
                  onChange={(taxCode) => setNew(line.key, { taxCode })}
                  options={[
                    line.taxCode === NO_TAX && [NO_TAX, "The customer's"],
                    ...taxCodes
                      .filter((t) => t.active || t.code === line.taxCode)
                      .map((t) => [t.code, taxCodeLabel(taxCodes, t.code)] as const),
                  ]}
                  aria-label={`Tax code, ${name}`}
                  size="sm"
                  className="w-36"
                />
              </td>
              <td />
              <td className="text-right tabular">
                {formatMoneyIn(newLineValue(line)?.goods, invoice)}
              </td>
              <td>
                <TakeOff
                  name={name}
                  onClick={() => setAdded((current) => current.filter((l) => l.key !== line.key))}
                />
              </td>
            </DraftRow>
          );
        })}
      </DraftTable>
      {/* All of a deposit's invoice comes off later ones, so it bills nothing else. */}
      {invoice.depositOrderNo === null && (
        <Button variant="outline" size="sm" className="justify-self-start" onClick={addLine}>
          <PlusIcon />
          Add charge
        </Button>
      )}

      <dl className="ml-auto grid min-w-64 gap-1 text-sm">
        <TotalRow label="Goods">{formatMoneyIn(totals.goods, invoice)}</TotalRow>
        <TotalRow label="Tax">{formatMoneyIn(totals.tax, invoice)}</TotalRow>
        <TotalRow bold label="Total" testId="edit-invoice-total">
          {formatMoneyIn(totals.goods + totals.tax, invoice)}
        </TotalRow>
      </dl>

      {requantified && (
        <Labelled id="invoice-quantity-reason" label="Why the quantity billed changed">
          <Textarea
            id="invoice-quantity-reason"
            value={quantityReason}
            onChange={(e) => setQuantityReason(e.target.value)}
            rows={2}
            maxLength={500}
            placeholder="e.g. 200 short at the door, or billed 40 too few by mistake"
          />
          <p className="text-muted-foreground text-xs">
            Kept with the invoice, not printed. It changes what is billed only: the BOL, the order
            and stock stay as they are.
          </p>
        </Labelled>
      )}

      <Refusal message={save.error} />

      <DialogButtons onCancel={onDone} locked={save.busy} save="Save invoice" busy={save.busy} />
    </form>
  );
}
