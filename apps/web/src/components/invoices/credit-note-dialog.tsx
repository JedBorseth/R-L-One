import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { InvoiceDetail, InvoiceLine, IsoDate } from "@rl-one/domain";
import { roundLinePrice } from "@rl-one/domain";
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
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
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
import { formatMoney, formatNumber, linePrice, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import { createCreditNoteMutation, creditedQuantitiesAtom, invoicesKey } from "@/rpc/invoices";
import { stockKey } from "@/rpc/stock";
import { typeMeta } from "./invoice-meta";

/** Quantities and money are kept to two decimals, as the server does. */
const cents = (value: number) => Math.round(value * 100);
const round2 = (value: number) => Math.round(value * 100) / 100;

/** What credit notes have already taken from a line. */
interface Credited {
  readonly quantity: number;
  readonly goods: number;
  readonly tax: number;
}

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
  const goodsLeft = cents(line.goodsValue ?? 0) - cents(credited?.goods ?? 0);
  const taxLeft = cents(line.taxValue ?? 0) - cents(credited?.tax ?? 0);
  if (price !== undefined && !Number.isNaN(price)) {
    // To 3 decimals, as the server saves it; the line's own price stays as billed.
    const at = price === line.price ? price : roundLinePrice(price);
    const goods = round2(per === 0 ? at : (quantity / per) * at);
    return { goods, tax: Math.min(round2((goods * line.taxRatePct) / 100), taxLeft / 100) };
  }
  const whole = cents(quantity) === cents(line.quantity) - cents(credited?.quantity ?? 0);
  const share = (value: number, left: number) =>
    whole
      ? left / 100
      : Math.min(Math.round((cents(value) * quantity) / line.quantity), left) / 100;
  return { goods: share(line.goodsValue ?? 0, goodsLeft), tax: share(line.taxValue ?? 0, taxLeft) };
};

interface CreditValues {
  quantities: Array<number | undefined>;
  /** Blank = the invoiced price; a price makes the line a price credit. */
  prices: Array<number | undefined>;
  narrative: string;
  creditDate: string;
  returnGoods: boolean;
  creditRef: string;
  customerPo: string;
}

/** What stops the credit note being raised, checked when it is submitted. */
const checkCredit = (value: CreditValues) =>
  value.quantities.some((q) => q !== undefined && (Number.isNaN(q) || q < 0))
    ? "Quantities to credit must be 0 or more."
    : value.prices.some((p) => p !== undefined && (Number.isNaN(p) || p < 0))
      ? "Prices must be 0 or more."
      : value.quantities.every((q) => q === undefined || q === 0)
        ? "Enter a quantity to credit on at least one line."
        : value.narrative.trim() === ""
          ? "Say why the customer is being credited."
          : !/^\d{4}-\d{2}-\d{2}$/.test(value.creditDate)
            ? "Pick the credit date."
            : null;

/**
 * Raises a credit note against an issued or posted invoice: how much of each line to
 * credit, at the invoiced price or a price of its own (an overcharge), the reason printed on
 * it, its own reference and PO, and whether the goods come back.
 */
export function CreditNoteDialog({
  invoice,
  open,
  onOpenChange,
  onCreated,
}: {
  readonly invoice: InvoiceDetail;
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
            onCancel={() => onOpenChange(false)}
            onCreated={onCreated}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function CreditNoteBody({
  invoice,
  onCancel,
  onCreated,
}: {
  readonly invoice: InvoiceDetail;
  readonly onCancel: () => void;
  readonly onCreated: (creditNoteNo: number) => void;
}) {
  const create = useAtomSet(createCreditNoteMutation, { mode: "promiseExit" });
  const creditedResult = useAtomValue(creditedQuantitiesAtom(invoice.invoiceNo));
  const credited = AsyncResult.isSuccess(creditedResult) ? creditedResult.value : undefined;
  const [serverError, setServerError] = useState<string | null>(null);
  const lines = invoice.lines;
  const remaining = (line: InvoiceLine) =>
    Math.max(0, cents(line.quantity) - cents(credited?.get(line.id)?.quantity ?? 0)) / 100;
  const nothingLeft = credited !== undefined && lines.every((l) => remaining(l) === 0);
  const perOf = (line: InvoiceLine) =>
    invoice.priceUnits.find((u) => u.code === line.priceUnitCode)?.perValue ?? 1;

  const form = useAppForm({
    defaultValues: {
      quantities: lines.map(() => undefined),
      prices: lines.map(() => undefined),
      narrative: "",
      creditDate: todayIso(),
      returnGoods: false,
      creditRef: "",
      customerPo: invoice.customerPo,
    } as CreditValues,
    onSubmit: async ({ value }) => {
      setServerError(null);
      const problem = checkCredit(value);
      if (problem) {
        setServerError(problem);
        return;
      }
      // A price credit may cover up to the quantity invoiced; a quantity credit what is left.
      const over = lines.find((l, i) =>
        value.prices[i] === undefined
          ? cents(value.quantities[i] ?? 0) > cents(remaining(l))
          : cents(value.quantities[i] ?? 0) > cents(l.quantity),
      );
      if (over) {
        const i = lines.indexOf(over);
        setServerError(
          value.prices[i] === undefined
            ? `Line ${over.lineNo} has only ${formatNumber(remaining(over))} left to credit.`
            : `Line ${over.lineNo} was invoiced for ${formatNumber(over.quantity)}.`,
        );
        return;
      }
      const exit = await create({
        payload: {
          invoiceNo: invoice.invoiceNo,
          narrative: value.narrative.trim(),
          creditDate: value.creditDate as IsoDate,
          returnGoods: value.returnGoods,
          ...(value.creditRef.trim() ? { creditRef: value.creditRef.trim() } : {}),
          customerPo: value.customerPo.trim(),
          lines: lines.flatMap((l, i) => {
            const quantity = value.quantities[i] ?? 0;
            const price = value.prices[i];
            return quantity > 0
              ? [{ invoiceLineId: l.id, quantity, ...(price === undefined ? {} : { price }) }]
              : [];
          }),
        },
        reactivityKeys: value.returnGoods ? [invoicesKey, stockKey] : [invoicesKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Credit note ${exit.value.invoiceNo} raised`, {
          description: `${formatMoney(exit.value.total)} against ${typeMeta[invoice.type].label.toLowerCase()} ${invoice.invoiceNo}. It waits for accounting to issue.`,
        });
        onCreated(exit.value.invoiceNo);
      } else {
        setServerError(mutationErrorMessage(exit.cause));
      }
    },
  });

  const fillAll = () => {
    for (const [i, line] of lines.entries()) {
      const left = remaining(line);
      form.setFieldValue(`quantities[${i}]`, left > 0 ? left : undefined);
    }
  };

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
          is credited at that price (an overcharge) and stays available to credit.
        </DialogDescription>
      </DialogHeader>

      <div className="grid max-h-[65vh] gap-5 overflow-y-auto px-6 py-5">
        <div>
          <div className="mb-2 flex items-center justify-between">
            <Label className="text-sm">Lines to credit</Label>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={fillAll}
              disabled={credited === undefined || nothingLeft}
            >
              Credit everything left
            </Button>
          </div>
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
                        {linePrice(line.price, line.isCharge ? 0 : perOf(line))}/
                        {line.priceUnitCode}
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
                                    (credited !== undefined && cents(value) > cents(cap)));
                                return (
                                  <Input
                                    type="number"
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
                            <Input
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
                              ? formatMoney(
                                  creditValue(line, credited?.get(line.id), q, p, perOf(line))
                                    .goods,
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

        <form.Field name="returnGoods">
          {(field) => (
            <div className="flex items-start gap-3">
              <Checkbox
                id="credit-return-goods"
                checked={field.state.value}
                onCheckedChange={(checked) => field.handleChange(checked === true)}
                className="mt-0.5"
              />
              <div className="grid gap-0.5">
                <Label htmlFor="credit-return-goods">Goods are coming back</Label>
                <p className="text-muted-foreground text-xs">
                  Each item credited goes back in stock on a new pallet in the warehouse, at its
                  cost. Price credits and charges return nothing. For goods back from a BOL, record
                  a return on the BOL instead: it can scrap them or reopen the order line, and
                  raises this credit note for you.
                </p>
              </div>
            </div>
          )}
        </form.Field>

        <form.Subscribe selector={(s) => [s.values.quantities, s.values.prices] as const}>
          {([quantities, prices]) => {
            const totals = lines.reduce(
              (sum, line, i) => {
                const v = creditValue(
                  line,
                  credited?.get(line.id),
                  quantities[i] ?? 0,
                  prices[i],
                  perOf(line),
                );
                return { goods: sum.goods + v.goods, tax: sum.tax + v.tax };
              },
              { goods: 0, tax: 0 },
            );
            return (
              <dl className="bg-muted/40 ml-auto grid w-full max-w-64 gap-1.5 rounded-lg border px-4 py-3 text-sm">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Goods</dt>
                  <dd className="tabular">{formatMoney(totals.goods)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Tax</dt>
                  <dd className="tabular">{formatMoney(totals.tax)}</dd>
                </div>
                <div className="flex justify-between border-t pt-1.5 font-medium">
                  <dt>Credit total</dt>
                  <dd className="tabular" data-testid="credit-total">
                    {formatMoney(totals.goods + totals.tax)}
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
