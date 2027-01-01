import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { InvoiceDetail, InvoiceLine } from "@rl-one/domain";
import {
  invoiceDeliveryWarning,
  notDeliveredText,
  roundLinePrice,
  roundMoney,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon, Loader2Icon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { condensedTable } from "@/components/data-table/condensed";
import { IncomeAccountSelect, useIncomeAccounts } from "@/components/invoices/income-account";
import { taxCodeLabel, taxCodeRate } from "@/components/invoices/tax-codes";
import { fillColumn, OneLine } from "@/components/one-line";
import { PriceInput } from "@/components/price-input";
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
import { formatMoneyIn, formatNumber, formatRate } from "@/lib/format";
import { orderText } from "@/lib/order-ref";
import { cadTwin } from "@/lib/price-twin";
import { cn } from "@/lib/utils";
import { customerReturnsKey } from "@/rpc/customer-returns";
import { despatchKey } from "@/rpc/despatch";
import {
  chargeItemsAtom,
  invoiceKey,
  invoicesKey,
  invoiceTaxCodesAtom,
  updatePendingInvoiceMutation,
} from "@/rpc/invoices";
import { deliveryCount, fewestBilled } from "./billed-quantity";
import { DepositRow } from "./deposit-row";
import { billedGoods, documentTotals, known } from "./document-totals";

/**
 * A pending despatch or manual invoice can be corrected before accounting issues it: the
 * customer's PO and notes, each line's price, tax code and PO, a charge's quantity (how many
 * pallets), how many of a BOL's goods are billed when fewer arrived or some came back, and the
 * blank gap printed above a line (layout only, it changes no value). A charge that was forgotten
 * can be added, and one added here taken off again. An issued invoice is amended
 * (`amend-invoice-dialog.tsx`) or credited, and a credit note is voided and raised again.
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
const NO_TAX = "__none__";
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
        <DialogHeader>
          <DialogTitle>Edit invoice {invoice.invoiceNo}</DialogTitle>
          <DialogDescription>
            Not issued yet, so it can still be corrected. When fewer arrived than were shipped, or
            some came back, lower the quantity and say why. Goods, tax and the total are worked out
            again when you save. Add a charge that was forgotten with Add charge. Once issued it is
            amended with a reason until it is posted, and after that corrected by a credit note.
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
  const recorded =
    invoiceDeliveryWarning(invoice) ??
    (invoice.notDelivered?.kind === "supplier_part" ? notDeliveredText(invoice.notDelivered) : "");
  const { noneArrived, arrived } = deliveryCount(invoice);
  const fewest = (line: InvoiceLine) => fewestBilled(line, invoice);
  const canChangeQuantity = (line: InvoiceLine) => line.isCharge || fewest(line) !== null;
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
    (line) => fewest(line) !== null && Number(lines[line.id]!.quantity) !== line.quantity,
  );
  const charges = AsyncResult.getOrElse(useAtomValue(chargeItemsAtom), () => []);
  const [added, setAdded] = useState<ReadonlyArray<NewLine>>([]);
  /** Lines added here before and now taken off. */
  const [removed, setRemoved] = useState<ReadonlySet<number>>(new Set());
  const kept = invoice.lines.filter((line) => !removed.has(line.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
    if (draft.price.trim() === "" || !Number.isFinite(price)) return null;
    if (draft.quantity.trim() === "" || !Number.isFinite(quantity)) return null;
    const goods =
      repriced || line.goodsValue === null
        ? billedGoods(line, quantity, price, per.get(line.priceUnitCode) ?? 1)
        : line.goodsValue;
    return { goods, ratePct };
  };
  const newLineValue = (line: NewLine) => {
    const quantity = Number(line.quantity);
    const price = roundLinePrice(Number(line.price));
    if (line.quantity.trim() === "" || line.price.trim() === "") return null;
    if (!Number.isFinite(quantity) || !Number.isFinite(price)) return null;
    const goods = roundMoney(roundMoney(quantity) * price);
    const ratePct = line.taxCode === NO_TAX ? 0 : (taxCodeRate(taxCodes, line.taxCode) ?? 0);
    return { goods, ratePct };
  };
  const codeOf = (code: string) => (code === NO_TAX ? null : code);
  const totals = documentTotals(taxCodes, [
    ...kept.map((line) => ({
      ...(lineValue(line, lines[line.id]!) ?? UNREAD),
      taxCode: codeOf(lines[line.id]!.taxCode),
      fixedTax: line.depositInvoiceNo === null ? undefined : (line.taxValue ?? 0),
    })),
    // One with no price yet bills nothing yet.
    ...added
      .filter((line) => line.price.trim() !== "" && line.quantity.trim() !== "")
      .map((line) => ({ ...(newLineValue(line) ?? UNREAD), taxCode: codeOf(line.taxCode) })),
  ]);

  const setLine = (id: number, change: Partial<LineDraft>) =>
    setLines((current) => ({ ...current, [id]: { ...current[id]!, ...change } }));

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
    if (!charge) {
      setNew(key, { chargeType: "" });
      return;
    }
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

  useDirtyDialog(
    added.length > 0 ||
      removed.size > 0 ||
      customerPo !== invoice.customerPo ||
      narrative !== invoice.narrative ||
      JSON.stringify(lines) !== JSON.stringify(opened),
  );

  const submit = async () => {
    setError(null);
    const changes = [];
    for (const line of kept) {
      // Worked out again from what the other lines come to once they are saved.
      if (line.depositInvoiceNo !== null) continue;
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
      const least = fewest(line);
      if (least !== null && quantity !== line.quantity) {
        if (quantity > line.raisedQuantity) {
          setError(
            `Line ${line.lineNo} can bill no more than the ${formatNumber(line.raisedQuantity)} that shipped.`,
          );
          return;
        }
        if (quantity < least) {
          setError(
            `Line ${line.lineNo} can bill no fewer than ${formatNumber(least)}, which is what the customer kept.`,
          );
          return;
        }
      }
      const change = {
        invoiceLineId: line.id,
        ...(canChangeQuantity(line) && quantity !== line.quantity ? { quantity } : {}),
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
    if (requantified && quantityReason.trim() === "") {
      setError("Say why the quantity billed changed.");
      return;
    }
    const addLines = [];
    for (const [index, line] of added.entries()) {
      const name = `New line ${index + 1}`;
      const quantity = Number(line.quantity);
      const price = Number(line.price);
      if (line.description.trim() === "") {
        setError(`${name} needs a description.`);
        return;
      }
      if (line.quantity.trim() === "" || !Number.isFinite(quantity) || quantity <= 0) {
        setError(`${name} needs a quantity over 0.`);
        return;
      }
      if (line.price.trim() === "" || !Number.isFinite(price) || price < 0) {
        setError(`${name} needs a price of 0 or more.`);
        return;
      }
      addLines.push({
        ...(line.chargeType === "" ? {} : { chargeType: line.chargeType }),
        description: line.description.trim(),
        quantity,
        price,
        ...(line.taxCode === NO_TAX ? {} : { taxCode: line.taxCode }),
        ...(line.incomeAccount === "" ? {} : { incomeAccount: line.incomeAccount }),
      });
    }
    setBusy(true);
    const exit = await update({
      payload: {
        invoiceNo: invoice.invoiceNo,
        ...(customerPo.trim() !== invoice.customerPo ? { customerPo: customerPo.trim() } : {}),
        ...(narrative.trim() !== invoice.narrative ? { narrative: narrative.trim() } : {}),
        lines: changes,
        ...(requantified ? { quantityReason: quantityReason.trim() } : {}),
        ...(addLines.length > 0 ? { addLines } : {}),
        ...(removed.size > 0 ? { removeLineIds: [...removed] } : {}),
      },
      // Goods taken off settle their return, and the delivery problem with it.
      reactivityKeys: [invoicesKey, invoiceKey(invoice.invoiceNo), customerReturnsKey, despatchKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Invoice ${invoice.invoiceNo} saved`, {
        description: `Total ${formatMoneyIn(exit.value.total, exit.value)}`,
      });
      onDone();
    } else {
      setError(describeExit(exit));
    }
  };

  const someOrders = invoice.lines.some((line) => line.orderNo !== null);
  const someGaps = invoice.lines.length > 1;
  // Only a line added by hand can come off: the others bill what was despatched.
  const someTakeOff = added.length > 0 || kept.some((line) => line.addedByHand);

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

      {billedShort.length > 0 && (
        <div className="bg-warning-soft text-warning-ink flex flex-wrap items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-sm">
          <p>
            {recorded}.{" "}
            {noneArrived
              ? "Its goods are still billed; check its charges too."
              : `${invoice.deliveryProblem === null ? "The supplier has delivered" : "Counted at the door"}: ${billedShort
                  .map(
                    ({ line, count }) =>
                      `line ${line.lineNo}, ${formatNumber(count)} of ${formatNumber(line.quantity)}`,
                  )
                  .join("; ")}.`}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              for (const { line, count } of billedShort)
                setLine(line.id, { quantity: String(count) });
            }}
          >
            {noneArrived ? "Bill none of the goods" : "Bill what arrived"}
          </Button>
        </div>
      )}

      {cameBack.length > 0 && (
        <div className="bg-warning-soft text-warning-ink flex flex-wrap items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-sm">
          <p>
            {returned}, and this invoice still bills them:{" "}
            {cameBack
              .map(
                ({ line, count }) =>
                  `line ${line.lineNo}, ${formatNumber(roundMoney(line.quantity - count))} of ${formatNumber(line.quantity)}`,
              )
              .join("; ")}
            . Taking them off settles the return.
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              for (const { line, count } of cameBack) setLine(line.id, { quantity: String(count) });
            }}
          >
            Take off what came back
          </Button>
        </div>
      )}

      <div className="max-h-[45vh] overflow-auto rounded-lg border">
        <table className={cn("w-full min-w-[68rem] text-sm", condensedTable)}>
          <thead className="bg-muted/40 text-muted-foreground text-xs">
            <tr className="sm:[&>th]:whitespace-nowrap [&>th]:h-8 [&>th]:px-2 [&>th]:font-medium">
              <th className="text-right">Line</th>
              <th className="text-left">Item</th>
              <th className={cn(fillColumn, "text-left")}>Description</th>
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
            </tr>
          </thead>
          <tbody>
            {kept.map((line, index) => {
              const draft = lines[line.id]!;
              const value = lineValue(line, draft);
              if (line.depositInvoiceNo !== null) {
                return (
                  <DepositRow
                    currency={invoice}
                    key={line.id}
                    line={line}
                    columns={10 + (someOrders ? 1 : 0) + (invoice.lines.length > 1 ? 1 : 0)}
                    amount={line.goodsValue}
                  />
                );
              }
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
                    {/* Goods bill what shipped, or fewer when they did not all arrive or some came
                        back; a charge (the pallets) can be recounted. */}
                    {canChangeQuantity(line) ? (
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
                    {value === null ? "—" : formatMoneyIn(value.goods, invoice)}
                  </td>
                  {someTakeOff && (
                    <td>
                      {line.addedByHand && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          aria-label={`Take off line ${line.lineNo}`}
                          onClick={() => setRemoved((current) => new Set([...current, line.id]))}
                        >
                          <XIcon />
                        </Button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
            {added.map((line, index) => {
              const value = newLineValue(line);
              const name = `new line ${index + 1}`;
              return (
                <tr key={`new-${line.key}`} className="border-t [&>td]:px-2 [&>td]:py-1.5">
                  <td />
                  <td>
                    {charges.length > 0 && (
                      <Select
                        value={line.chargeType || TYPED}
                        onValueChange={(code) => pickCharge(line.key, code)}
                      >
                        <SelectTrigger
                          aria-label={`Charge item, ${name}`}
                          size="sm"
                          className="w-40"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={TYPED}>Typed</SelectItem>
                          {charges.map((c) => (
                            <SelectItem key={c.code} value={c.code}>
                              {c.description ? `${c.code} · ${c.description}` : c.code}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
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
                  <td>
                    <IncomeAccountSelect
                      className="h-8 w-44 text-xs"
                      label={`Income account, ${name}`}
                      accounts={accounts}
                      value={line.incomeAccount}
                      onChange={(incomeAccount) => setNew(line.key, { incomeAccount })}
                    />
                  </td>
                  <td>
                    <Input
                      aria-label={`Quantity, ${name}`}
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      className="ml-auto h-8 w-20 text-right tabular"
                      value={line.quantity}
                      onChange={(e) => setNew(line.key, { quantity: e.target.value })}
                    />
                  </td>
                  <td>
                    <PriceInput
                      twin={cadTwin(invoice)}
                      stacked
                      aria-label={`Price, ${name}`}
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      className="h-8 w-24 text-right tabular"
                      value={line.price}
                      onChange={(e) => setNew(line.key, { price: e.target.value })}
                    />
                  </td>
                  <td />
                  <td>
                    <Select
                      value={line.taxCode}
                      onValueChange={(taxCode) => setNew(line.key, { taxCode })}
                    >
                      <SelectTrigger aria-label={`Tax code, ${name}`} size="sm" className="w-36">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {line.taxCode === NO_TAX && (
                          <SelectItem value={NO_TAX}>The customer's</SelectItem>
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
                  <td />
                  <td className="text-right tabular">
                    {value === null ? "—" : formatMoneyIn(value.goods, invoice)}
                  </td>
                  <td>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      aria-label={`Take off ${name}`}
                      onClick={() =>
                        setAdded((current) => current.filter((l) => l.key !== line.key))
                      }
                    >
                      <XIcon />
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {/* All of a deposit's invoice comes off later ones, so it bills nothing else. */}
      {invoice.depositOrderNo === null && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="justify-self-start"
          onClick={addLine}
        >
          <PlusIcon />
          Add charge
        </Button>
      )}

      <dl className="ml-auto grid min-w-64 gap-1 text-sm">
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Goods</dt>
          <dd className="tabular">{formatMoneyIn(known(totals.goods), invoice)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Tax</dt>
          <dd className="tabular">{formatMoneyIn(known(totals.tax), invoice)}</dd>
        </div>
        <div className="flex justify-between font-medium">
          <dt>Total</dt>
          <dd className="tabular" data-testid="edit-invoice-total">
            {formatMoneyIn(known(totals.goods + totals.tax), invoice)}
          </dd>
        </div>
      </dl>

      {requantified && (
        <div className="grid gap-2">
          <Label htmlFor="invoice-quantity-reason">Why the quantity billed changed</Label>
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
        </div>
      )}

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
