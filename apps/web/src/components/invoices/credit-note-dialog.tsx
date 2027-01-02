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
import { Fragment, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { Choice } from "@/components/choice";
import { useDirtyDialog } from "@/components/confirm";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { useAppForm, useFormDirty } from "@/components/form";
import { CustomerReturnLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Refusal } from "@/components/refusal";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatDate, formatMoneyIn, formatNumber, linePrice, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import { despatchKey } from "@/rpc/despatch";
import { createCreditNoteMutation, creditedQuantitiesAtom, invoicesKey } from "@/rpc/invoices";
import { stockKey } from "@/rpc/stock";
import {
  DayField,
  filledIn,
  isDay,
  LineTable,
  NumberBox,
  NumberCell,
  numberIn,
  Totals,
  useTaxCodes,
} from "./document-form";
import { documentTotals } from "./document-totals";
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
  const whole = taxLeftOf(line, credited);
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

/** What is left to credit of a line's goods and of its tax, in cents. */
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
const AtMost = ({ most }: { readonly most: string }) => (
  <span className="text-destructive block text-xs whitespace-nowrap tabular">At most {most}</span>
);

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
  return isDay(value.creditDate) ? null : "Pick the credit date.";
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

/** A column of a table of lines to credit, its heading over what its cells hold. */
type LineColumn = readonly [
  name: string,
  className: string,
  cell: (line: InvoiceLine, index: number) => ReactNode,
];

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
  const [error, setError] = useState<string | null>(null);
  const taxCodes = useTaxCodes();
  // A deposit taken off is not credited: the goods are, and the deposit on its own invoice.
  const lines = invoice.lines.filter((l) => l.depositInvoiceNo === null);
  const takenOf = (line: InvoiceLine) => credited?.get(line.id);
  const remaining = (line: InvoiceLine) =>
    invoice.deposit !== null && goodsLeftOf(line, takenOf(line)) <= 0
      ? 0
      : Math.max(0, toCents(line.quantity) - toCents(takenOf(line)?.quantity ?? 0)) / 100;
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
      const taken = takenOf(line);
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
      const problem =
        checkCredit(value, lines) ??
        overCredit(value) ??
        (value.creditDate < invoice.invoiceDate
          ? `Invoice ${invoice.invoiceNo} is dated ${formatDate(invoice.invoiceDate)}: date the credit then or later, so it doesn't count in an earlier tax period than the sale.`
          : null);
      setError(problem);
      if (problem !== null) return;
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
          ...filledIn({ creditRef: value.creditRef }),
          customerPo: value.customerPo.trim(),
          lines: lines.flatMap((l, i): CreateCreditNotePayload["lines"] => {
            if (value.mode === "percent") {
              const percent = value.percents[i] ?? 0;
              return percent > 0 ? [{ invoiceLineId: l.id, percent }] : [];
            }
            if (value.mode === "tax") {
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
      if (Exit.isFailure(exit)) return setError(mutationErrorMessage(exit.cause));
      toast.success(`Credit note ${exit.value.invoiceNo} raised`, {
        description: `${inCurrency(exit.value.total)} against ${typeMeta[invoice.type].label.toLowerCase()} ${invoice.invoiceNo}. It waits for accounting to issue.`,
      });
      onCreated(exit.value.invoiceNo);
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
      const taken = takenOf(line);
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
            mostTax: taxLeftOf(line, takenOf(line)) / 100,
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
    setError(null);
    const taxOnly = form.getFieldValue("mode") === "tax";
    const name = form.getFieldValue("taxName");
    for (const [i, line] of lines.entries()) {
      const left = taxOnly ? taxLeft(line, takenOf(line), name) : remaining(line);
      form.setFieldValue(taxOnly ? `taxes[${i}]` : `quantities[${i}]`, left > 0 ? left : undefined);
    }
  };

  /** "Credit __ %": the same percentage on every line with something left. */
  const fillPercent = (percent: number | undefined) => {
    for (const [i, line] of lines.entries()) {
      const left = goodsLeftOf(line, takenOf(line)) > 0;
      form.setFieldValue(`percents[${i}]`, left ? percent : undefined);
    }
  };

  const money = "text-muted-foreground text-right tabular";
  /** What is left of a line, once what was credited before is known. */
  const leftText = (text: () => string) => (credited === undefined ? "…" : text());
  const lineNo: LineColumn = ["Line", money, (line) => line.lineNo];
  const description: LineColumn = [
    "Description",
    "font-medium",
    (line) => <OneLine fill>{line.description}</OneLine>,
  ];

  const percentColumns: ReadonlyArray<LineColumn> = [
    lineNo,
    description,
    ["Billed", money, (line) => inCurrency(line.goodsValue)],
    [
      "Left to credit",
      money,
      (line) => leftText(() => inCurrency(goodsLeftOf(line, takenOf(line)) / 100)),
    ],
    [
      "Credit %",
      "text-right",
      (line, i) => (
        <form.Field name={`percents[${i}]`}>
          {(field) => (
            <NumberCell
              field={field}
              label={`Percentage to credit on line ${line.lineNo}`}
              className="w-24"
              max={100}
            />
          )}
        </form.Field>
      ),
    ],
    [
      "Amount",
      "text-right whitespace-nowrap tabular",
      (line, i) => (
        <form.Subscribe selector={(s) => s.values.percents[i]}>
          {(percent) =>
            percent && percent > 0 && percent <= 100
              ? inCurrency(percentValue(line, takenOf(line), percent).goods)
              : "—"
          }
        </form.Subscribe>
      ),
    ],
  ];

  const goodsColumns: ReadonlyArray<LineColumn> = [
    lineNo,
    ["Item", "font-mono text-xs", (line) => <OneLine className="max-w-40">{line.partNo}</OneLine>],
    description,
    [
      "Price",
      "text-muted-foreground text-right whitespace-nowrap tabular",
      (line) => (
        <>
          {formatMoneyIn(line.price, invoice, (v) => linePrice(v, line.isCharge ? 0 : perOf(line)))}{" "}
          {unitPer(line.priceUnitCode)}
        </>
      ),
    ],
    ["Invoiced", money, (line) => formatNumber(line.quantity)],
    ["Left to credit", money, (line) => leftText(() => formatNumber(remaining(line)))],
    [
      "Credit",
      "text-right",
      (line, i) => {
        const left = remaining(line);
        return (
          <form.Subscribe selector={(s) => s.values.prices[i] !== undefined}>
            {(priced) => (
              <form.Field name={`quantities[${i}]`}>
                {(field) => {
                  const value = field.state.value;
                  const cap = priced ? line.quantity : left;
                  const over =
                    value !== undefined && credited !== undefined && toCents(value) > toCents(cap);
                  return (
                    <>
                      <NumberCell
                        field={field}
                        label={`Quantity to credit on line ${line.lineNo}`}
                        className="w-24"
                        reads={
                          !line.isCharge && line.partNo && Number.isInteger(left)
                            ? "whole"
                            : "number"
                        }
                        aria-invalid={over || (value !== undefined && value < 0) || undefined}
                        disabled={credited !== undefined && left === 0 && !priced}
                      />
                      {over && <AtMost most={formatNumber(cap)} />}
                    </>
                  );
                }}
              </form.Field>
            )}
          </form.Subscribe>
        );
      },
    ],
    [
      "Price to take off",
      "text-right",
      (line, i) => (
        <form.Field name={`prices[${i}]`}>
          {(field) => {
            const off = field.state.value;
            return (
              <>
                <NumberCell
                  field={field}
                  label={`Price to credit at on line ${line.lineNo}`}
                  className="w-24"
                  currency={invoice}
                  placeholder={line.price === null ? "" : String(line.price)}
                />
                {(off ?? 0) > LIMITS.price && <AtMost most={formatNumber(LIMITS.price)} />}
                {/* The whole price typed by mistake for the difference shows as 0 here. */}
                {off !== undefined && line.price !== null && off >= 0 && off <= line.price && (
                  <span className="text-muted-foreground block text-xs whitespace-nowrap tabular">
                    leaves {linePrice(line.price - off, line.isCharge ? 0 : perOf(line))}{" "}
                    {unitPer(line.priceUnitCode)}
                  </span>
                )}
              </>
            );
          }}
        </form.Field>
      ),
    ],
    [
      "Amount",
      "text-right whitespace-nowrap tabular",
      (line, i) => (
        <form.Subscribe selector={(s) => [s.values.quantities[i], s.values.prices[i]] as const}>
          {([q, p]) =>
            q && q > 0 && !(p !== undefined && !(p >= 0))
              ? inCurrency(creditValue(line, takenOf(line), q, p, perOf(line)).goods)
              : "—"
          }
        </form.Subscribe>
      ),
    ],
  ];

  const taxColumns: ReadonlyArray<LineColumn> = [
    lineNo,
    description,
    [
      "Tax charged",
      "text-muted-foreground whitespace-nowrap tabular",
      (line) =>
        line.taxParts.map((part) => `${part.name} ${inCurrency(part.taxValue)}`).join(" · ") ||
        "None",
    ],
    [
      "Left to credit",
      money,
      (line) => (
        <form.Subscribe selector={(s) => s.values.taxName}>
          {(name) => leftText(() => inCurrency(taxLeft(line, takenOf(line), name)))}
        </form.Subscribe>
      ),
    ],
    [
      "Credit tax",
      "text-right",
      (line, i) => (
        <form.Field name={`taxes[${i}]`}>
          {(field) => (
            <>
              <NumberCell
                field={field}
                label={`Tax to credit on line ${line.lineNo}`}
                className="w-24"
                currency={invoice}
                decimals={2}
                disabled={line.taxParts.length === 0}
              />
              <form.Subscribe selector={(s) => s.values.taxName}>
                {(name) => {
                  const left = taxLeft(line, takenOf(line), name);
                  return toCents(field.state.value ?? 0) > toCents(left) ? (
                    <AtMost most={inCurrency(left)} />
                  ) : null;
                }}
              </form.Subscribe>
            </>
          )}
        </form.Field>
      ),
    ],
  ];
  const columnsOf = { percent: percentColumns, goods: goodsColumns, tax: taxColumns };

  useDirtyDialog(useFormDirty(form));
  return (
    <form onChange={() => setError(null)} onSubmit={submits(() => form.handleSubmit())}>
      <DialogHead framed title="Raise credit note">
        Against {typeMeta[invoice.type].label.toLowerCase()} <Code>{invoice.invoiceNo}</Code> for{" "}
        <span className="text-foreground font-medium">{invoice.customerName}</span>. Lines are
        credited at the price they were invoiced at. For a price mistake, type what to take off each
        price, not the right price (billed at 2.50, should be 2.25: take off 0.25): the quantity
        stays available to credit. Credit a percentage for an allowance, and tax only for tax
        charged by mistake: the goods stay billed.
      </DialogHead>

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
                {(
                  [
                    ["goods", "Quantities"],
                    ["percent", "Percentage"],
                    ...(taxed ? [["tax", "Tax only"] as const] : []),
                  ] as const
                ).map(([mode, text]) => (
                  <ToggleGroupItem key={mode} value={mode} className="px-3 text-xs">
                    {text}
                  </ToggleGroupItem>
                ))}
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
                  <NumberBox
                    id="credit-percent"
                    aria-label="Percentage to credit on every line"
                    className="w-20"
                    max={100}
                    disabled={credited === undefined}
                    onChange={(e) => fillPercent(numberIn(e))}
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
                    <Choice
                      value={field.state.value}
                      onChange={(name) => {
                        field.handleChange(name);
                        // Amounts typed for another tax are not this one's.
                        form.setFieldValue(
                          "taxes",
                          lines.map(() => undefined),
                        );
                      }}
                      options={[[ALL_TAX, "All the tax"], ...taxNames]}
                      size="sm"
                      className="w-44"
                      aria-label="Tax to credit"
                    />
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
            {(mode) => (
              <LineTable
                key={mode}
                headClass="sm:[&>th]:whitespace-nowrap [&>th]:px-3"
                head={columnsOf[mode].map(([name, className]) => (
                  <th
                    key={name}
                    className={cn(
                      name === "Description" && fillColumn,
                      className.includes("text-right") ? "text-right" : "text-left",
                    )}
                  >
                    {name}
                  </th>
                ))}
              >
                {lines.map((line, i) => (
                  <tr key={line.id} className="border-t [&>td]:px-3 [&>td]:py-2">
                    {columnsOf[mode].map(([name, className, cell]) => (
                      <td key={name} className={className}>
                        {cell(line, i)}
                      </td>
                    ))}
                  </tr>
                ))}
              </LineTable>
            )}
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
            {(f) => <DayField field={f} label="Credit date" />}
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
                {unusable !== null && unusable !== error && (
                  <p className="text-warning-ink text-sm" data-testid="credit-unusable">
                    {unusable}
                  </p>
                )}
                <Totals className="" currency={invoice} testId="credit-total" {...totals} />
              </div>
            );
          }}
        </form.Subscribe>

        <Refusal message={error} />
      </div>

      <DialogButtons framed onCancel={onCancel}>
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
      </DialogButtons>
    </form>
  );
}
