import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  CreateCreditNotePayload,
  GoodsBack,
  InvoiceDetail,
  InvoiceLine,
  IsoDate,
} from "@rl-one/domain";
import {
  invoiceDeliveryWarning,
  roundCents,
  roundLinePrice,
  roundMoney,
  toCents,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { useDirtyDialog } from "@/components/confirm";
import { condensedTable } from "@/components/data-table/condensed";
import { useAppForm, useFormDirty } from "@/components/form";
import { fillColumn, OneLine } from "@/components/one-line";
import { PriceInput } from "@/components/price-input";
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
import { formatMoneyIn, formatNumber, linePrice, todayIso } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { cn } from "@/lib/utils";
import { createCreditNoteMutation, creditedQuantitiesAtom, invoicesKey } from "@/rpc/invoices";
import { stockKey } from "@/rpc/stock";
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

/** "All of it" in the tax picker: the line's tax as a whole, not GST or PST alone. */
const ALL_TAX = "all";

/** What is left to credit of a line's tax: of one by name, or of all of it. */
const taxLeft = (line: InvoiceLine, credited: Credited | undefined, name: string) => {
  const whole = toCents(line.taxValue ?? 0) - toCents(credited?.tax ?? 0);
  if (name === ALL_TAX) return Math.max(0, whole) / 100;
  const part = line.taxParts.find((p) => p.name === name)?.taxValue ?? 0;
  return Math.max(0, Math.min(whole, toCents(part) - toCents(credited?.taxes[name] ?? 0))) / 100;
};

/**
 * The goods and tax a credit of `quantity` takes, as the server works them out: pro rata, never
 * more than earlier credits left, and the last of a line's quantity takes all that is left. With
 * its own `price` (a price credit, per the line's unit of `per`), the quantity at that price.
 */
const creditValue = (
  line: InvoiceLine,
  credited: Credited | undefined,
  quantity: number,
  price?: number,
  per = 1,
) => {
  if (!(quantity > 0)) return { goods: 0, tax: 0 };
  const goodsLeft = toCents(line.goodsValue ?? 0) - toCents(credited?.goods ?? 0);
  const taxLeft = toCents(line.taxValue ?? 0) - toCents(credited?.tax ?? 0);
  // The last of the goods takes the last of the tax, and once a credit took tax alone a part of
  // them takes their share of what is left of it. `usual` is the tax otherwise.
  const taxWith = (goods: number, usual: () => number) =>
    toCents(goods) === goodsLeft
      ? taxLeft / 100
      : credited?.taxAlone
        ? roundCents((taxLeft * toCents(goods)) / goodsLeft) / 100
        : usual();
  if (price !== undefined && !Number.isNaN(price)) {
    // To 3 decimals, as the server saves it; the line's own price stays as billed.
    const at = price === line.price ? price : roundLinePrice(price);
    const goods = roundMoney(per === 0 ? at : (quantity / per) * at);
    return {
      goods,
      tax: taxWith(goods, () =>
        Math.min(roundMoney((goods * line.taxRatePct) / 100), taxLeft / 100),
      ),
    };
  }
  const whole = toCents(quantity) === toCents(line.quantity) - toCents(credited?.quantity ?? 0);
  const share = (value: number, left: number) =>
    whole
      ? left / 100
      : Math.min(roundCents((toCents(value) * quantity) / line.quantity), left) / 100;
  const goods = share(line.goodsValue ?? 0, goodsLeft);
  return {
    goods,
    tax: taxWith(goods, () => share(line.taxValue ?? 0, taxLeft)),
  };
};

/** The goods and tax a credit of a percentage of the line takes, up to what is left of it. */
const percentValue = (line: InvoiceLine, credited: Credited | undefined, percent: number) => {
  const goodsLeft = toCents(line.goodsValue ?? 0) - toCents(credited?.goods ?? 0);
  const left = toCents(line.taxValue ?? 0) - toCents(credited?.tax ?? 0);
  const goods = Math.min(roundCents((toCents(line.goodsValue ?? 0) * percent) / 100), goodsLeft);
  if (!(goods > 0)) return { goods: 0, tax: 0 };
  const tax =
    goods === goodsLeft
      ? left
      : credited?.taxAlone
        ? roundCents((left * goods) / goodsLeft)
        : Math.min(roundCents((goods * line.taxRatePct) / 100), left);
  return { goods: goods / 100, tax: tax / 100 };
};

/** Quantities, a percentage of what was billed, or tax alone (tax charged by mistake). */
type CreditMode = "goods" | "percent" | "tax";

type GoodsBackAnswer = Exclude<GoodsBack, "on_return">;
const goodsBackOptions: ReadonlyArray<{ value: GoodsBackAnswer; hint: string }> = [
  { value: "not_returned", hint: "The customer has them, or they were lost on the way." },
  {
    value: "restocked",
    hint: "Each item credited goes on a new pallet in the warehouse, at its cost.",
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

/** What stops the credit note being raised, checked when it is submitted. */
const checkCredit = (value: CreditValues, lines: ReadonlyArray<InvoiceLine>) => {
  const wrong = (n: number | undefined) => n !== undefined && (Number.isNaN(n) || n < 0);
  const none = (n: number | undefined) => n === undefined || n === 0;
  if (value.mode === "percent") {
    if (value.percents.some((n) => wrong(n) || (n ?? 0) > 100))
      return "Percentages to credit must be from 0 to 100.";
    if (value.percents.every(none)) return "Enter a percentage to credit on at least one line.";
  } else if (value.mode === "tax") {
    if (value.taxes.some(wrong)) return "Tax to credit must be 0 or more.";
    if (value.taxes.every(none)) return "Enter the tax to credit on at least one line.";
  } else {
    if (value.quantities.some(wrong)) return "Quantities to credit must be 0 or more.";
    if (value.prices.some(wrong)) return "Prices must be 0 or more.";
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
  const perOf = (line: InvoiceLine) =>
    invoice.priceUnits.find((u) => u.code === line.priceUnitCode)?.perValue ?? 1;

  /** The taxes on the invoice, to credit one of several alone. */
  const taxNames = [...new Set(lines.flatMap((l) => l.taxParts.map((part) => part.name)))];
  const taxed = (invoice.taxTotal ?? 0) > 0;
  const inCurrency = (value: number | null) => formatMoneyIn(value, invoice);

  const form = useAppForm({
    defaultValues: {
      mode: "goods",
      percents: lines.map(() => undefined),
      taxName: ALL_TAX,
      taxes: lines.map(() => undefined),
      quantities: lines.map(startAt),
      prices: lines.map(() => undefined),
      narrative: start?.narrative ?? invoiceDeliveryWarning(invoice) ?? "",
      creditDate: todayIso(),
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
      const taxOnly = value.mode === "tax";
      const overTax = taxOnly
        ? lines.find(
            (l, i) =>
              toCents(value.taxes[i] ?? 0) >
              toCents(taxLeft(l, credited?.get(l.id), value.taxName)),
          )
        : undefined;
      if (overTax) {
        setServerError(
          `Line ${overTax.lineNo} has only ${inCurrency(taxLeft(overTax, credited?.get(overTax.id), value.taxName))} of ${value.taxName === ALL_TAX ? "tax" : value.taxName} left to credit.`,
        );
        return;
      }
      // A price credit may cover up to the quantity invoiced; a quantity credit what is left.
      const over =
        value.mode === "goods"
          ? lines.find((l, i) =>
              value.prices[i] === undefined
                ? toCents(value.quantities[i] ?? 0) > toCents(remaining(l))
                : toCents(value.quantities[i] ?? 0) > toCents(l.quantity),
            )
          : undefined;
      if (over) {
        const i = lines.indexOf(over);
        setServerError(
          value.prices[i] === undefined
            ? `Line ${over.lineNo} has only ${formatNumber(remaining(over))} left to credit.`
            : `Line ${over.lineNo} was invoiced for ${formatNumber(over.quantity)}.`,
        );
        return;
      }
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
        reactivityKeys: goodsBack === "restocked" ? [invoicesKey, stockKey] : [invoicesKey],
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

  const fillAll = () => {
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
                      onBlur={field.handleBlur}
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
                    percent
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
            <th className="text-right">At price</th>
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
                  )}
                  /{line.priceUnitCode}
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
                          const invalid =
                            value !== undefined &&
                            (value < 0 ||
                              (credited !== undefined && toCents(value) > toCents(cap)));
                          return (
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
                              onBlur={field.handleBlur}
                              onChange={(e) =>
                                field.handleChange(
                                  e.target.value === "" ? undefined : e.target.valueAsNumber,
                                )
                              }
                            />
                          );
                        }}
                      </form.Field>
                    )}
                  </form.Subscribe>
                </td>
                <td className="text-right">
                  <form.Field name={`prices[${i}]`}>
                    {(field) => (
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
                        onBlur={field.handleBlur}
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
                  <form.Subscribe
                    selector={(s) => [s.values.quantities[i], s.values.prices[i]] as const}
                  >
                    {([q, p]) =>
                      q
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
                      onBlur={field.handleBlur}
                      onChange={(e) =>
                        field.handleChange(
                          e.target.value === "" ? undefined : e.target.valueAsNumber,
                        )
                      }
                    />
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
          credited at the price they were invoiced at, unless you give a price: then that quantity
          is credited at that price (an overcharge) and stays available to credit. Credit a
          percentage for an allowance, and tax only for tax charged by mistake: the goods stay
          billed.
        </DialogDescription>
      </DialogHeader>

      <div className="relative grid max-h-[65vh] gap-5 overflow-y-auto px-6 py-5">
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
            {(f) => <f.TextField label="Credit date" type="date" />}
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
            ] as const
          }
        >
          {([quantities, prices, mode, taxes, percents]) => {
            const totals = lines.reduce(
              (sum, line, i) => {
                if (mode === "tax") return { goods: 0, tax: sum.tax + (taxes[i] || 0) };
                const taken = credited?.get(line.id);
                const v =
                  mode === "percent"
                    ? percentValue(line, taken, percents[i] ?? 0)
                    : creditValue(line, taken, quantities[i] ?? 0, prices[i], perOf(line));
                return { goods: sum.goods + v.goods, tax: sum.tax + v.tax };
              },
              { goods: 0, tax: 0 },
            );
            return (
              <dl className="bg-muted/40 ml-auto grid w-full max-w-64 gap-1.5 rounded-lg border px-4 py-3 text-sm">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Goods</dt>
                  <dd className="tabular">{inCurrency(totals.goods)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Tax</dt>
                  <dd className="tabular">{inCurrency(totals.tax)}</dd>
                </div>
                <div className="flex justify-between border-t pt-1.5 font-medium">
                  <dt>Credit total</dt>
                  <dd className="tabular" data-testid="credit-total">
                    {inCurrency(totals.goods + totals.tax)}
                  </dd>
                </div>
              </dl>
            );
          }}
        </form.Subscribe>

        {serverError && (
          <div
            role="alert"
            className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
          >
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
            {serverError}
          </div>
        )}
      </div>

      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        {!nothingLeft && (
          <form.AppForm>
            {/* Until what was already credited loads, the over-credit check can't run. */}
            <form.SubmitButton disabled={credited === undefined}>
              Raise credit note
            </form.SubmitButton>
          </form.AppForm>
        )}
      </DialogFooter>
    </form>
  );
}
