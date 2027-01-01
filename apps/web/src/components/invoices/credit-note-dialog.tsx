import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type CreateCreditNotePayload,
  type GoodsBack,
  type InvoiceDetail,
  type InvoiceLine,
  type IsoDate,
  invoiceDeliveryWarning,
  LIMITS,
  roundCents,
  roundLinePrice,
  roundMoney,
  toCents,
  unitPer,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Fragment, useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { useDirtyDialog } from "@/components/confirm";
import { condensedTable } from "@/components/data-table/condensed";
import { ClosedDateNote, NoPeriodNote } from "@/components/finance/closed-date";
import { useAppForm, useFormDirty } from "@/components/form";
import { CustomerReturnLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { PriceInput } from "@/components/price-input";
import { Refusal } from "@/components/refusal";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
import { Button } from "@/components/ui/button";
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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { afterPress } from "@/lib/after-press";
import { formatDate, formatMoneyIn, formatNumber, linePrice, todayIso } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { cn } from "@/lib/utils";
import { despatchKey } from "@/rpc/despatch";
import {
  createCreditNoteMutation,
  creditedQuantitiesAtom,
  invoicesKey,
  invoiceTaxCodesAtom,
} from "@/rpc/invoices";
import { stockKey } from "@/rpc/stock";
import { documentTotals, known } from "./document-totals";
import { goodsBackLabel, typeMeta } from "./invoice-meta";

/** What credit notes have already taken from a line. */
interface Credited {
  readonly quantity: number;
  readonly goods: number;
  readonly tax: number;
  readonly taxes: Readonly<Record<string, number>>;
  /** One took tax alone, so what is left is not the tax code's share of the goods. */
  readonly taxAlone: boolean;
}

/** The totals while a box can't be used. */
const UNKNOWN = { goods: Number.NaN, tax: Number.NaN };

/** "All of it" in the tax picker: the line's tax as a whole, not GST or PST alone. */
const ALL_TAX = "all";

/** What is left to credit of a line's tax: of one by name, or of all of it. */
const taxLeft = (line: InvoiceLine, credited: Credited | undefined, name: string) => {
  const whole = toCents(line.taxValue ?? 0) - toCents(credited?.tax ?? 0);
  if (name === ALL_TAX) return Math.max(0, whole) / 100;
  const part = line.taxParts.find((p) => p.name === name)?.taxValue ?? 0;
  return Math.max(0, Math.min(whole, toCents(part) - toCents(credited?.taxes[name] ?? 0))) / 100;
};

/** What a credit takes off one line, in dollars. */
interface LineCredit {
  readonly goods: number;
  /** Set when it is not the tax code's share of the goods; the credit note's total works it out. */
  readonly tax?: number;
  /** A credit took tax alone before, so this line's tax is no part of the total's. */
  readonly byItself?: boolean;
}

const goodsLeftOf = (line: InvoiceLine, credited: Credited | undefined) =>
  toCents(line.goodsValue ?? 0) - toCents(credited?.goods ?? 0);
const taxLeftOf = (line: InvoiceLine, credited: Credited | undefined) =>
  toCents(line.taxValue ?? 0) - toCents(credited?.tax ?? 0);

/**
 * `goods` cents of a line credited: the last of them take the last of its tax, and once a credit
 * took tax alone a part of them takes its share of what is left of it.
 */
const withTax = (
  line: InvoiceLine,
  credited: Credited | undefined,
  goodsCents: number,
): LineCredit => {
  const goods = goodsCents / 100;
  const goodsLeft = goodsLeftOf(line, credited);
  const left = taxLeftOf(line, credited);
  const byItself = credited?.taxAlone ?? false;
  if (goodsCents === goodsLeft) return { goods, tax: left / 100, byItself };
  return byItself
    ? { goods, tax: roundCents((left * goodsCents) / goodsLeft) / 100, byItself }
    : { goods };
};

/**
 * What a credit of `quantity` takes, as the server works it out: pro rata, never more than earlier
 * credits left, and the last of a line's quantity takes all that is left. With its own `price` (a
 * price credit, per the line's unit of `per`), the quantity at that price.
 */
const creditValue = (
  line: InvoiceLine,
  credited: Credited | undefined,
  quantity: number,
  price?: number,
  per = 1,
): LineCredit => {
  if (quantity === 0) return { goods: 0 };
  if (price !== undefined) {
    // To 3 decimals, as the server saves it; the line's own price stays as billed.
    const at = price === line.price ? price : roundLinePrice(price);
    return withTax(line, credited, toCents(roundMoney(per === 0 ? at : (quantity / per) * at)));
  }
  const goodsLeft = goodsLeftOf(line, credited);
  const whole = toCents(quantity) === toCents(line.quantity) - toCents(credited?.quantity ?? 0);
  const share = roundCents((toCents(line.goodsValue ?? 0) * quantity) / line.quantity);
  return withTax(line, credited, whole ? goodsLeft : Math.min(share, goodsLeft));
};

/** What a credit of a percentage of the line takes, up to what is left of it. */
const percentValue = (
  line: InvoiceLine,
  credited: Credited | undefined,
  percent: number,
): LineCredit => {
  const share = roundCents((toCents(line.goodsValue ?? 0) * percent) / 100);
  const goods = Math.min(share, goodsLeftOf(line, credited));
  return goods > 0 ? withTax(line, credited, goods) : { goods: 0 };
};

/** Quantities, a percentage of what was billed, or tax alone (tax charged by mistake). */
type CreditMode = "goods" | "percent" | "tax";

type GoodsBackAnswer = Exclude<GoodsBack, "on_return">;
const goodsBackOptions: ReadonlyArray<{ value: GoodsBackAnswer; hint: string }> = [
  { value: "not_returned", hint: "The customer has them, or they were lost on the way." },
  {
    value: "restocked",
    hint: "Each item credited goes on a new pallet in the warehouse, at what it cost when it shipped.",
  },
  { value: "scrapped", hint: "They came back and were scrapped. No stock is added." },
];

/** A credit of goods that shipped: did they come back? Not asked of goods billed ahead. */
const creditsParts = (line: InvoiceLine, quantity: number | undefined, price: number | undefined) =>
  (quantity ?? 0) > 0 &&
  price === undefined &&
  line.partId !== null &&
  !line.isCharge &&
  !line.billsAhead;

interface CreditValues {
  mode: CreditMode;
  /** The percentage of each line to credit, when a percentage is. */
  percents: Array<number | undefined>;
  /** Which tax, by name, or `ALL_TAX`. */
  taxName: string;
  /** The tax to credit on each line, when only tax is. */
  taxes: Array<number | undefined>;
  quantities: Array<number | undefined>;
  /** Blank = the invoiced price; a price makes the line a price credit. */
  prices: Array<number | undefined>;
  narrative: string;
  creditDate: string;
  goodsBack: GoodsBackAnswer | null;
  creditRef: string;
  customerPo: string;
}

/** A box that can't be read or used: until it can, the form shows no total and says this. */
const checkNumbers = (
  value: Pick<CreditValues, "mode" | "percents" | "taxes" | "quantities" | "prices">,
) => {
  const wrong = (n: number | undefined) => n !== undefined && (Number.isNaN(n) || n < 0);
  if (value.mode === "percent")
    return value.percents.some((n) => wrong(n) || (n ?? 0) > 100)
      ? "Percentages to credit must be from 0 to 100."
      : null;
  if (value.mode === "tax")
    return value.taxes.some(wrong) ? "Tax to credit must be 0 or more." : null;
  if (value.quantities.some(wrong)) return "Quantities to credit must be 0 or more.";
  if (value.prices.some(wrong)) return "Prices must be 0 or more.";
  return value.prices.some((n) => (n ?? 0) > LIMITS.price)
    ? `A price to take off can be at most ${formatNumber(LIMITS.price)}.`
    : null;
};

/** Under a box that holds more than it can. */
function AtMost({ most }: { readonly most: string }) {
  return (
    <span className="text-destructive block text-xs whitespace-nowrap tabular">At most {most}</span>
  );
}

/** What stops the credit note being raised, checked when it is submitted. */
const checkCredit = (value: CreditValues, lines: ReadonlyArray<InvoiceLine>) => {
  const none = (n: number | undefined) => n === undefined || n === 0;
  const unusable = checkNumbers(value);
  if (unusable !== null) return unusable;
  if (value.mode === "percent") {
    if (value.percents.every(none)) return "Enter a percentage to credit on at least one line.";
  } else if (value.mode === "tax") {
    if (value.taxes.every(none)) return "Enter the tax to credit on at least one line.";
  } else {
    if (value.quantities.every(none)) return "Enter a quantity to credit on at least one line.";
    if (
      value.goodsBack === null &&
      lines.some((l, i) => creditsParts(l, value.quantities[i], value.prices[i]))
    )
      return "Say whether the goods came back.";
  }
  if (value.narrative.trim() === "") return "Say why the customer is being credited.";
  return /^\d{4}-\d{2}-\d{2}$/.test(value.creditDate) ? null : "Pick the credit date.";
};

/**
 * Raises a credit note against an issued or posted invoice: how much of each line to
 * credit, at the invoiced price or a price of its own (an overcharge), a percentage of it (an
 * allowance), or tax alone (charged by mistake), the reason printed on it, its own reference and
 * PO, and what became of the goods. `start` fills one line in, to credit goods billed that never
 * shipped. Otherwise a delivery problem still open fills in what it recorded: the reason, and how
 * many of each line were counted short at the door.
 */
export function CreditNoteDialog({
  invoice,
  start,
  open,
  onOpenChange,
  onCreated,
}: {
  readonly invoice: InvoiceDetail;
  readonly start?: CreditStart;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreated: (creditNoteNo: number) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-5xl">
        {open && (
          <CreditNoteBody
            invoice={invoice}
            start={start}
            onCancel={() => onOpenChange(false)}
            onCreated={onCreated}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export interface CreditStart {
  readonly invoiceLineId: number;
  readonly quantity: number;
  readonly narrative: string;
}

function CreditNoteBody({
  invoice,
  start,
  onCancel,
  onCreated,
}: {
  readonly invoice: InvoiceDetail;
  readonly start: CreditStart | undefined;
  readonly onCancel: () => void;
  readonly onCreated: (creditNoteNo: number) => void;
}) {
  const create = useAtomSet(createCreditNoteMutation, { mode: "promiseExit" });
  const creditedResult = useAtomValue(creditedQuantitiesAtom(invoice.invoiceNo));
  const credited = AsyncResult.isSuccess(creditedResult) ? creditedResult.value : undefined;
  const [serverError, setServerError] = useState<string | null>(null);
  const taxCodes = AsyncResult.getOrElse(useAtomValue(invoiceTaxCodesAtom), () => []);
  // A deposit taken off is not credited: the goods are, and the deposit on its own invoice.
  const lines = invoice.lines.filter((l) => l.depositInvoiceNo === null);
  const usedUp = (line: InvoiceLine) =>
    invoice.deposit !== null &&
    toCents(line.goodsValue ?? 0) <= toCents(credited?.get(line.id)?.goods ?? 0);
  const remaining = (line: InvoiceLine) =>
    usedUp(line)
      ? 0
      : Math.max(0, toCents(line.quantity) - toCents(credited?.get(line.id)?.quantity ?? 0)) / 100;
  const nothingLeft = credited !== undefined && lines.every((l) => remaining(l) === 0);
  const delivered = new Map(
    (invoice.deliveryProblem?.shortLines ?? []).map((l) => [l.despatchLineId, l.delivered]),
  );
  /** How many of the line to start at, undefined for none. */
  const startAt = (line: InvoiceLine) => {
    if (start !== undefined) return line.id === start.invoiceLineId ? start.quantity : undefined;
    const count = line.despatchLineId === null ? undefined : delivered.get(line.despatchLineId);
    return line.isCharge || count === undefined || count >= line.quantity
      ? undefined
      : (toCents(line.quantity) - toCents(count)) / 100;
  };
  /** Returns on its BOL still to credit: the goods they took back are credited from there. */
  const waitingReturns = invoice.returnsToCredit.filter((r) => !r.billedAgain);
  const perOf = (line: InvoiceLine) =>
    invoice.priceUnits.find((u) => u.code === line.priceUnitCode)?.perValue ?? 1;

  /** The taxes on the invoice, to credit one of several alone. */
  const taxNames = [...new Set(lines.flatMap((l) => l.taxParts.map((part) => part.name)))];
  const taxed = (invoice.taxTotal ?? 0) > 0;
  const inCurrency = (value: number | null) => formatMoneyIn(value, invoice);

  /** A line credited for more than is left of it, in words. */
  const overCredit = (
    value: Pick<CreditValues, "mode" | "taxName" | "taxes" | "quantities" | "prices">,
  ): string | null => {
    if (credited === undefined || value.mode === "percent") return null;
    for (const [i, line] of lines.entries()) {
      const taken = credited.get(line.id);
      if (value.mode === "tax") {
        const left = taxLeft(line, taken, value.taxName);
        if (toCents(value.taxes[i] ?? 0) > toCents(left))
          return `Line ${line.lineNo} has only ${inCurrency(left)} of ${value.taxName === ALL_TAX ? "tax" : value.taxName} left to credit.`;
        continue;
      }
      // A price credit may cover up to the quantity invoiced; a quantity credit what is left.
      const quantity = value.quantities[i] ?? 0;
      const price = value.prices[i];
      if (price === undefined) {
        if (toCents(quantity) > toCents(remaining(line)))
          return `Line ${line.lineNo} has only ${formatNumber(remaining(line))} left to credit.`;
        continue;
      }
      if (toCents(quantity) > toCents(line.quantity))
        return `Line ${line.lineNo} was invoiced for ${formatNumber(line.quantity)}.`;
      const { goods } = creditValue(line, taken, quantity, price, perOf(line));
      const left = goodsLeftOf(line, taken);
      if (toCents(goods) > left)
        return `Line ${line.lineNo}: a credit of ${inCurrency(goods)} is more than the ${inCurrency(left / 100)} left to credit.`;
    }
    return null;
  };

  const form = useAppForm({
    defaultValues: {
      mode: "goods",
      percents: lines.map(() => undefined),
      taxName: ALL_TAX,
      taxes: lines.map(() => undefined),
      quantities: lines.map(startAt),
      prices: lines.map(() => undefined),
      narrative: start?.narrative ?? invoiceDeliveryWarning(invoice) ?? "",
      // Never before the invoice, which may be dated ahead.
      creditDate: [todayIso(), invoice.invoiceDate].toSorted().at(-1),
      goodsBack: null,
      creditRef: "",
      customerPo: invoice.customerPo,
    } as CreditValues,
    onSubmit: async ({ value }) => {
      setServerError(null);
      const problem = checkCredit(value, lines);
      if (problem) {
        setServerError(problem);
        return;
      }
      const over = overCredit(value);
      if (over !== null) {
        setServerError(over);
        return;
      }
      if (value.creditDate < invoice.invoiceDate) {
        setServerError(
          `Invoice ${invoice.invoiceNo} is dated ${formatDate(invoice.invoiceDate)}: date the credit then or later, so it doesn't count in an earlier tax period than the sale.`,
        );
        return;
      }
      const taxOnly = value.mode === "tax";
      const goodsBack =
        value.mode === "goods" &&
        lines.some((l, i) => creditsParts(l, value.quantities[i], value.prices[i]))
          ? value.goodsBack
          : null;
      const exit = await create({
        payload: {
          invoiceNo: invoice.invoiceNo,
          narrative: value.narrative.trim(),
          creditDate: value.creditDate as IsoDate,
          ...(goodsBack === null ? {} : { goodsBack }),
          ...(value.creditRef.trim() ? { creditRef: value.creditRef.trim() } : {}),
          customerPo: value.customerPo.trim(),
          lines: lines.flatMap((l, i): CreateCreditNotePayload["lines"] => {
            if (value.mode === "percent") {
              const percent = value.percents[i] ?? 0;
              return percent > 0 ? [{ invoiceLineId: l.id, percent }] : [];
            }
            if (taxOnly) {
              const taxValue = value.taxes[i] ?? 0;
              const name = value.taxName === ALL_TAX ? {} : { taxName: value.taxName };
              return taxValue > 0 ? [{ invoiceLineId: l.id, taxValue, ...name }] : [];
            }
            const quantity = value.quantities[i] ?? 0;
            const price = value.prices[i];
            return quantity > 0
              ? [{ invoiceLineId: l.id, quantity, ...(price === undefined ? {} : { price }) }]
              : [];
          }),
        },
        // Goods back leave fewer to return on the BOL.
        reactivityKeys:
          goodsBack === "restocked"
            ? [invoicesKey, stockKey, despatchKey]
            : [invoicesKey, despatchKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Credit note ${exit.value.invoiceNo} raised`, {
          description: `${inCurrency(exit.value.total)} against ${typeMeta[invoice.type].label.toLowerCase()} ${invoice.invoiceNo}. It waits for accounting to issue.`,
        });
        onCreated(exit.value.invoiceNo);
      } else {
        setServerError(mutationErrorMessage(exit.cause));
      }
    },
  });

  /** What the credit note comes to: its tax on its total, as the server works it out. */
  const totalsOf = (
    value: Pick<CreditValues, "mode" | "percents" | "taxes" | "quantities" | "prices">,
  ) => {
    if (value.mode === "tax") {
      return {
        goods: 0,
        tax: roundMoney(value.taxes.reduce<number>((sum, t) => sum + (t ?? 0), 0)),
      };
    }
    const credits = lines.map((line, i) => {
      const taken = credited?.get(line.id);
      return value.mode === "percent"
        ? percentValue(line, taken, value.percents[i] ?? 0)
        : creditValue(line, taken, value.quantities[i] ?? 0, value.prices[i], perOf(line));
    });
    const alone = credits.filter((credit) => credit.byItself);
    const rest = documentTotals(
      taxCodes,
      lines.flatMap((line, i) => {
        const credit = credits[i]!;
        if (credit.byItself || credit.goods === 0) return [];
        return [
          {
            goods: credit.goods,
            taxCode: line.taxCode,
            ratePct: line.taxRatePct,
            fixedTax: credit.tax,
            mostTax: taxLeftOf(line, credited?.get(line.id)) / 100,
          },
        ];
      }),
    );
    return {
      goods: roundMoney(alone.reduce((sum, credit) => sum + credit.goods, rest.goods)),
      tax: roundMoney(alone.reduce((sum, credit) => sum + (credit.tax ?? 0), rest.tax)),
    };
  };

  const fillAll = () => {
    setServerError(null);
    if (form.getFieldValue("mode") === "tax") {
      const name = form.getFieldValue("taxName");
      for (const [i, line] of lines.entries()) {
        const left = taxLeft(line, credited?.get(line.id), name);
        form.setFieldValue(`taxes[${i}]`, left > 0 ? left : undefined);
      }
      return;
    }
    for (const [i, line] of lines.entries()) {
      const left = remaining(line);
      form.setFieldValue(`quantities[${i}]`, left > 0 ? left : undefined);
    }
  };

  /** "Credit __ %": the same percentage on every line with something left. */
  const fillPercent = (percent: number | undefined) => {
    for (const [i, line] of lines.entries()) {
      const left = toCents(line.goodsValue ?? 0) > toCents(credited?.get(line.id)?.goods ?? 0);
      form.setFieldValue(`percents[${i}]`, left ? percent : undefined);
    }
  };

  const percentLines = (
    <div className="overflow-x-auto rounded-lg border">
      <table className={cn("w-full text-sm", condensedTable)}>
        <thead className="bg-muted/40 text-muted-foreground text-xs">
          <tr className="sm:[&>th]:whitespace-nowrap [&>th]:h-8 [&>th]:px-3 [&>th]:font-medium">
            <th className="text-right">Line</th>
            <th className={cn(fillColumn, "text-left")}>Description</th>
            <th className="text-right">Billed</th>
            <th className="text-right">Left to credit</th>
            <th className="text-right">Credit %</th>
            <th className="text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, i) => (
            <tr key={line.id} className="border-t [&>td]:px-3 [&>td]:py-2">
              <td className="text-muted-foreground text-right tabular">{line.lineNo}</td>
              <td className="font-medium">
                <OneLine fill>{line.description}</OneLine>
              </td>
              <td className="text-muted-foreground text-right tabular">
                {inCurrency(line.goodsValue)}
              </td>
              <td className="text-muted-foreground text-right tabular">
                {credited === undefined
                  ? "…"
                  : inCurrency(
                      (toCents(line.goodsValue ?? 0) - toCents(credited.get(line.id)?.goods ?? 0)) /
                        100,
                    )}
              </td>
              <td className="text-right">
                <form.Field name={`percents[${i}]`}>
                  {(field) => (
                    <Input
                      type="number"
                      inputMode="decimal"
                      aria-label={`Percentage to credit on line ${line.lineNo}`}
                      className="h-8 w-24 text-right tabular"
                      min={0}
                      max={100}
                      step="any"
                      placeholder="0"
                      value={field.state.value ?? ""}
                      onBlur={() => afterPress(field.handleBlur)}
                      onChange={(e) =>
                        field.handleChange(
                          e.target.value === "" ? undefined : e.target.valueAsNumber,
                        )
                      }
                    />
                  )}
                </form.Field>
              </td>
              <td className="text-right whitespace-nowrap tabular">
                <form.Subscribe selector={(s) => s.values.percents[i]}>
                  {(percent) =>
                    percent && percent > 0 && percent <= 100
                      ? inCurrency(percentValue(line, credited?.get(line.id), percent).goods)
                      : "—"
                  }
                </form.Subscribe>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const goodsLines = (
    <div className="overflow-x-auto rounded-lg border">
      <table className={cn("w-full text-sm", condensedTable)}>
        <thead className="bg-muted/40 text-muted-foreground text-xs">
          <tr className="sm:[&>th]:whitespace-nowrap [&>th]:h-8 [&>th]:px-3 [&>th]:font-medium">
            <th className="text-right">Line</th>
            <th className="text-left">Item</th>
            <th className={cn(fillColumn, "text-left")}>Description</th>
            <th className="text-right">Price</th>
            <th className="text-right">Invoiced</th>
            <th className="text-right">Left to credit</th>
            <th className="text-right">Credit</th>
            <th className="text-right">Price to take off</th>
            <th className="text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, i) => {
            const left = remaining(line);
            return (
              <tr key={line.id} className="border-t [&>td]:px-3 [&>td]:py-2">
                <td className="text-muted-foreground text-right tabular">{line.lineNo}</td>
                <td className="font-mono text-xs">
                  <OneLine className="max-w-40">{line.partNo}</OneLine>
                </td>
                <td className="font-medium">
                  <OneLine fill>{line.description}</OneLine>
                </td>
                <td className="text-muted-foreground text-right whitespace-nowrap tabular">
                  {formatMoneyIn(line.price, invoice, (v) =>
                    linePrice(v, line.isCharge ? 0 : perOf(line)),
                  )}{" "}
                  {unitPer(line.priceUnitCode)}
                </td>
                <td className="text-muted-foreground text-right tabular">
                  {formatNumber(line.quantity)}
                </td>
                <td className="text-muted-foreground text-right tabular">
                  {credited === undefined ? "…" : formatNumber(left)}
                </td>
                <td className="text-right">
                  <form.Subscribe selector={(s) => s.values.prices[i] !== undefined}>
                    {(priced) => (
                      <form.Field name={`quantities[${i}]`}>
                        {(field) => {
                          const value = field.state.value;
                          const cap = priced ? line.quantity : left;
                          const over =
                            value !== undefined &&
                            credited !== undefined &&
                            toCents(value) > toCents(cap);
                          const invalid = over || (value !== undefined && value < 0);
                          return (
                            <>
                              <Input
                                type="number"
                                reads={
                                  !line.isCharge && line.partNo && Number.isInteger(left)
                                    ? "whole"
                                    : "number"
                                }
                                inputMode="decimal"
                                aria-label={`Quantity to credit on line ${line.lineNo}`}
                                className="h-8 w-24 text-right tabular"
                                aria-invalid={invalid || undefined}
                                min={0}
                                step="any"
                                placeholder="0"
                                disabled={credited !== undefined && left === 0 && !priced}
                                value={value ?? ""}
                                onBlur={() => afterPress(field.handleBlur)}
                                onChange={(e) =>
                                  field.handleChange(
                                    e.target.value === "" ? undefined : e.target.valueAsNumber,
                                  )
                                }
                              />
                              {over && <AtMost most={formatNumber(cap)} />}
                            </>
                          );
                        }}
                      </form.Field>
                    )}
                  </form.Subscribe>
                </td>
                <td className="text-right">
                  <form.Field name={`prices[${i}]`}>
                    {(field) => (
                      <>
                        <PriceInput
                          twin={cadTwin(invoice)}
                          stacked
                          type="number"
                          inputMode="decimal"
                          aria-label={`Price to credit at on line ${line.lineNo}`}
                          className="h-8 w-24 text-right tabular"
                          min={0}
                          step="any"
                          placeholder={line.price === null ? "" : String(line.price)}
                          value={field.state.value ?? ""}
                          onBlur={() => afterPress(field.handleBlur)}
                          onChange={(e) =>
                            field.handleChange(
                              e.target.value === "" ? undefined : e.target.valueAsNumber,
                            )
                          }
                        />
                        {(field.state.value ?? 0) > LIMITS.price && (
                          <AtMost most={formatNumber(LIMITS.price)} />
                        )}
                        {/* The whole price typed by mistake for the difference shows as 0 here. */}
                        {field.state.value !== undefined &&
                          line.price !== null &&
                          field.state.value >= 0 &&
                          field.state.value <= line.price && (
                            <span className="text-muted-foreground block text-xs whitespace-nowrap tabular">
                              leaves{" "}
                              {linePrice(
                                line.price - field.state.value,
                                line.isCharge ? 0 : perOf(line),
                              )}{" "}
                              {unitPer(line.priceUnitCode)}
                            </span>
                          )}
                      </>
                    )}
                  </form.Field>
                </td>
                <td className="text-right whitespace-nowrap tabular">
                  <form.Subscribe
                    selector={(s) => [s.values.quantities[i], s.values.prices[i]] as const}
                  >
                    {([q, p]) =>
                      q && q > 0 && !(p !== undefined && !(p >= 0))
                        ? inCurrency(
                            creditValue(line, credited?.get(line.id), q, p, perOf(line)).goods,
                          )
                        : "—"
                    }
                  </form.Subscribe>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  const taxLines = (
    <div className="overflow-x-auto rounded-lg border">
      <table className={cn("w-full text-sm", condensedTable)}>
        <thead className="bg-muted/40 text-muted-foreground text-xs">
          <tr className="sm:[&>th]:whitespace-nowrap [&>th]:h-8 [&>th]:px-3 [&>th]:font-medium">
            <th className="text-right">Line</th>
            <th className={cn(fillColumn, "text-left")}>Description</th>
            <th className="text-left">Tax charged</th>
            <th className="text-right">Left to credit</th>
            <th className="text-right">Credit tax</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, i) => (
            <tr key={line.id} className="border-t [&>td]:px-3 [&>td]:py-2">
              <td className="text-muted-foreground text-right tabular">{line.lineNo}</td>
              <td className="font-medium">
                <OneLine fill>{line.description}</OneLine>
              </td>
              <td className="text-muted-foreground whitespace-nowrap tabular">
                {line.taxParts
                  .map((part) => `${part.name} ${inCurrency(part.taxValue)}`)
                  .join(" · ") || "None"}
              </td>
              <td className="text-muted-foreground text-right tabular">
                <form.Subscribe selector={(s) => s.values.taxName}>
                  {(name) =>
                    credited === undefined
                      ? "…"
                      : inCurrency(taxLeft(line, credited.get(line.id), name))
                  }
                </form.Subscribe>
              </td>
              <td className="text-right">
                <form.Field name={`taxes[${i}]`}>
                  {(field) => (
                    <>
                      <PriceInput
                        twin={cadTwin(invoice)}
                        stacked
                        decimals={2}
                        type="number"
                        inputMode="decimal"
                        aria-label={`Tax to credit on line ${line.lineNo}`}
                        className="h-8 w-24 text-right tabular"
                        min={0}
                        step="any"
                        placeholder="0"
                        disabled={line.taxParts.length === 0}
                        value={field.state.value ?? ""}
                        onBlur={() => afterPress(field.handleBlur)}
                        onChange={(e) =>
                          field.handleChange(
                            e.target.value === "" ? undefined : e.target.valueAsNumber,
                          )
                        }
                      />
                      <form.Subscribe selector={(s) => s.values.taxName}>
                        {(name) => {
                          const left = taxLeft(line, credited?.get(line.id), name);
                          return toCents(field.state.value ?? 0) > toCents(left) ? (
                            <AtMost most={inCurrency(left)} />
                          ) : null;
                        }}
                      </form.Subscribe>
                    </>
                  )}
                </form.Field>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  useDirtyDialog(useFormDirty(form));
  return (
    <form
      onChange={() => setServerError(null)}
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>Raise credit note</DialogTitle>
        <DialogDescription>
          Against {typeMeta[invoice.type].label.toLowerCase()} <Code>{invoice.invoiceNo}</Code> for{" "}
          <span className="text-foreground font-medium">{invoice.customerName}</span>. Lines are
          credited at the price they were invoiced at. For a price mistake, type what to take off
          each price, not the right price (billed at 2.50, should be 2.25: take off 0.25): the
          quantity stays available to credit. Credit a percentage for an allowance, and tax only for
          tax charged by mistake: the goods stay billed.
        </DialogDescription>
      </DialogHeader>

      <div className="relative grid max-h-[65vh] grid-cols-1 gap-5 overflow-y-auto px-6 py-5">
        <div className="flex flex-wrap items-center gap-3">
          <form.Field name="mode">
            {(field) => (
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                aria-label="What to credit"
                value={field.state.value}
                onValueChange={(v) => v && field.handleChange(v as CreditMode)}
              >
                <ToggleGroupItem value="goods" className="px-3 text-xs">
                  Quantities
                </ToggleGroupItem>
                <ToggleGroupItem value="percent" className="px-3 text-xs">
                  Percentage
                </ToggleGroupItem>
                {taxed && (
                  <ToggleGroupItem value="tax" className="px-3 text-xs">
                    Tax only
                  </ToggleGroupItem>
                )}
              </ToggleGroup>
            )}
          </form.Field>
          <form.Subscribe selector={(s) => s.values.mode === "percent"}>
            {(percent) =>
              percent && (
                <div className="flex items-center gap-2 text-sm">
                  <Label htmlFor="credit-percent" className="font-normal">
                    Credit
                  </Label>
                  <Input
                    id="credit-percent"
                    type="number"
                    inputMode="decimal"
                    aria-label="Percentage to credit on every line"
                    className="h-8 w-20 text-right tabular"
                    min={0}
                    max={100}
                    step="any"
                    disabled={credited === undefined}
                    onChange={(e) =>
                      fillPercent(e.target.value === "" ? undefined : e.target.valueAsNumber)
                    }
                  />
                  % of every line
                </div>
              )
            }
          </form.Subscribe>
          <form.Subscribe selector={(s) => s.values.mode === "tax"}>
            {(taxOnly) =>
              taxOnly && taxNames.length > 1 ? (
                <form.Field name="taxName">
                  {(field) => (
                    <Select
                      value={field.state.value}
                      onValueChange={(name) => {
                        field.handleChange(name);
                        // Amounts typed for another tax are not this one's.
                        form.setFieldValue(
                          "taxes",
                          lines.map(() => undefined),
                        );
                      }}
                    >
                      <SelectTrigger size="sm" className="w-44" aria-label="Tax to credit">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL_TAX}>All the tax</SelectItem>
                        {taxNames.map((name) => (
                          <SelectItem key={name} value={name}>
                            {name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </form.Field>
              ) : null
            }
          </form.Subscribe>
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between">
            <Label className="text-sm">Lines to credit</Label>
            <form.Subscribe selector={(s) => s.values.mode !== "percent"}>
              {(shown) =>
                shown && (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={fillAll}
                    disabled={credited === undefined || nothingLeft}
                  >
                    Credit everything left
                  </Button>
                )
              }
            </form.Subscribe>
          </div>
          <form.Subscribe selector={(s) => s.values.mode}>
            {(mode) => (mode === "tax" ? taxLines : mode === "percent" ? percentLines : goodsLines)}
          </form.Subscribe>
          {nothingLeft && (
            <p className="text-muted-foreground mt-2 text-sm">
              Every line of this invoice has been credited in full.
            </p>
          )}
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <form.AppField name="creditRef">
            {(f) => (
              <f.TextField label="Credit reference" placeholder="Optional" autoComplete="off" />
            )}
          </form.AppField>
          <form.AppField name="customerPo">
            {(f) => (
              <f.TextField
                label="Customer PO"
                description="Starts as the invoice's PO."
                autoComplete="off"
              />
            )}
          </form.AppField>
        </div>

        <div className="grid gap-5 sm:grid-cols-[1fr_200px]">
          <form.AppField name="narrative">
            {(f) => (
              <f.TextareaField
                label="Reason"
                description="Printed on the credit note."
                placeholder="e.g. 200 cartons damaged in transit"
                rows={2}
              />
            )}
          </form.AppField>
          <form.AppField name="creditDate">
            {(f) => (
              <div className="grid content-start gap-1.5">
                <f.TextField label="Credit date" type="date" />
                <form.Subscribe selector={(s) => s.values.creditDate}>
                  {(day) => (
                    <>
                      <ClosedDateNote date={day} />
                      <NoPeriodNote dates={[day]} />
                    </>
                  )}
                </form.Subscribe>
              </div>
            )}
          </form.AppField>
        </div>

        <form.Subscribe
          selector={(s) =>
            s.values.mode === "goods" &&
            lines.some((l, i) => creditsParts(l, s.values.quantities[i], s.values.prices[i]))
          }
        >
          {(asked) =>
            asked && (
              <form.Field name="goodsBack">
                {(field) => (
                  <fieldset className="grid gap-2">
                    <legend className="mb-2 text-sm font-medium">Did the goods come back?</legend>
                    {waitingReturns.length > 0 && (
                      <p role="note" className="text-warning-ink text-sm">
                        {waitingReturns.length === 1 ? "Return" : "Returns"}{" "}
                        {waitingReturns.map((r, i) => (
                          <Fragment key={r.returnNo}>
                            {i > 0 && ", "}
                            <CustomerReturnLink returnNo={r.returnNo} />
                          </Fragment>
                        ))}{" "}
                        already took goods back on this BOL and{" "}
                        {waitingReturns.length === 1 ? "waits" : "wait"} for a credit note. Raise it
                        from the return, so they don't come back twice.
                      </p>
                    )}
                    <RadioGroup
                      aria-label="Did the goods come back?"
                      className="gap-2"
                      value={field.state.value ?? ""}
                      onValueChange={(v) => field.handleChange(v as GoodsBackAnswer)}
                    >
                      {goodsBackOptions.map(({ value, hint }) => (
                        <div key={value} className="flex items-start gap-3">
                          <RadioGroupItem
                            id={`credit-goods-${value}`}
                            value={value}
                            className="mt-0.5"
                          />
                          <div className="grid gap-0.5">
                            <Label htmlFor={`credit-goods-${value}`}>{goodsBackLabel[value]}</Label>
                            <p className="text-muted-foreground text-xs">{hint}</p>
                          </div>
                        </div>
                      ))}
                    </RadioGroup>
                    <p className="text-muted-foreground text-xs">
                      For goods back from a BOL, record a return on the BOL instead: it can also
                      reopen the order line, and raises this credit note for you.
                    </p>
                  </fieldset>
                )}
              </form.Field>
            )
          }
        </form.Subscribe>

        <form.Subscribe
          selector={(s) =>
            [
              s.values.quantities,
              s.values.prices,
              s.values.mode,
              s.values.taxes,
              s.values.percents,
              s.values.taxName,
            ] as const
          }
        >
          {([quantities, prices, mode, taxes, percents, taxName]) => {
            const typed = { mode, quantities, prices, taxes, percents, taxName };
            const unusable = checkNumbers(typed) ?? overCredit(typed);
            const totals = unusable === null ? totalsOf(typed) : UNKNOWN;
            return (
              <div className="ml-auto grid w-full max-w-64 gap-2">
                {unusable !== null && unusable !== serverError && (
                  <p className="text-warning-ink text-sm" data-testid="credit-unusable">
                    {unusable}
                  </p>
                )}
                <dl className="bg-muted/40 grid w-full gap-1.5 rounded-lg border px-4 py-3 text-sm">
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Goods</dt>
                    <dd className="tabular">{inCurrency(known(totals.goods))}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Tax</dt>
                    <dd className="tabular">{inCurrency(known(totals.tax))}</dd>
                  </div>
                  <div className="flex justify-between border-t pt-1.5 font-medium">
                    <dt>Credit total</dt>
                    <dd className="tabular" data-testid="credit-total">
                      {inCurrency(known(totals.goods + totals.tax))}
                    </dd>
                  </div>
                </dl>
              </div>
            );
          }}
        </form.Subscribe>

        <Refusal message={serverError} />
      </div>

      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        {!nothingLeft && (
          <form.AppForm>
            <form.Subscribe selector={(s) => s.values}>
              {(values) => (
                // Until what was already credited loads, the over-credit check can't run.
                <form.SubmitButton
                  disabled={
                    credited === undefined || (checkNumbers(values) ?? overCredit(values)) !== null
                  }
                >
                  Raise credit note
                </form.SubmitButton>
              )}
            </form.Subscribe>
          </form.AppForm>
        )}
      </DialogFooter>
    </form>
  );
}
