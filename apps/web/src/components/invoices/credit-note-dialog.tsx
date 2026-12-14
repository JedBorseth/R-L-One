import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { InvoiceDetail, InvoiceLine, IsoDate } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { useAppForm } from "@/components/form";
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
import { formatMoney, formatNumber, todayIso } from "@/lib/format";
import { createCreditNoteMutation, creditedQuantitiesAtom, invoicesKey } from "@/rpc/invoices";
import { typeMeta } from "./invoice-meta";

/** Quantities and money are kept to two decimals, as the server does. */
const cents = (value: number) => Math.round(value * 100);
const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * The share of a line's goods and tax a credit of `quantity` takes. The server gives the
 * last credit of a line whatever is left, so this is the figure to within a cent.
 */
const creditValue = (line: InvoiceLine, quantity: number) =>
  line.quantity === 0
    ? { goods: 0, tax: 0 }
    : {
        goods: round2((line.goodsValue * quantity) / line.quantity),
        tax: round2((line.taxValue * quantity) / line.quantity),
      };

interface CreditValues {
  quantities: Array<number | undefined>;
  narrative: string;
  creditDate: string;
  returnGoods: boolean;
}

/** What stops the credit note being raised, checked when it is submitted. */
const checkCredit = (value: CreditValues) =>
  value.quantities.some((q) => q !== undefined && (Number.isNaN(q) || q < 0))
    ? "Quantities to credit must be 0 or more."
    : value.quantities.every((q) => q === undefined || q === 0)
      ? "Enter a quantity to credit on at least one line."
      : value.narrative.trim() === ""
        ? "Say why the customer is being credited."
        : !/^\d{4}-\d{2}-\d{2}$/.test(value.creditDate)
          ? "Pick the credit date."
          : null;

/**
 * Raises a credit note against an issued or posted invoice: how much of each line to
 * credit (at the invoiced price), the reason printed on it, and whether the goods come back.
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
      <DialogContent className="gap-0 p-0 sm:max-w-[760px]">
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
    Math.max(0, cents(line.quantity) - cents(credited?.get(line.id) ?? 0)) / 100;
  const nothingLeft = credited !== undefined && lines.every((l) => remaining(l) === 0);

  const form = useAppForm({
    defaultValues: {
      quantities: lines.map(() => undefined),
      narrative: "",
      creditDate: todayIso(),
      returnGoods: false,
    } as CreditValues,
    onSubmit: async ({ value }) => {
      setServerError(null);
      const problem = checkCredit(value);
      if (problem) {
        setServerError(problem);
        return;
      }
      const over = lines.find((l, i) => cents(value.quantities[i] ?? 0) > cents(remaining(l)));
      if (over) {
        setServerError(
          `Line ${over.lineNo} has only ${formatNumber(remaining(over))} left to credit.`,
        );
        return;
      }
      const exit = await create({
        payload: {
          invoiceNo: invoice.invoiceNo,
          narrative: value.narrative.trim(),
          creditDate: value.creditDate as IsoDate,
          returnGoods: value.returnGoods,
          lines: lines.flatMap((l, i) => {
            const quantity = value.quantities[i] ?? 0;
            return quantity > 0 ? [{ invoiceLineId: l.id, quantity }] : [];
          }),
        },
        reactivityKeys: [invoicesKey],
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
          credited at the price they were invoiced at.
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
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-muted-foreground text-xs">
                <tr className="[&>th]:h-8 [&>th]:px-3 [&>th]:font-medium">
                  <th className="text-left">Item</th>
                  <th className="text-right">Invoiced</th>
                  <th className="text-right">Left to credit</th>
                  <th className="w-32 text-right">Credit</th>
                  <th className="text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line, i) => {
                  const left = remaining(line);
                  return (
                    <tr key={line.id} className="border-t align-top [&>td]:px-3 [&>td]:py-2">
                      <td>
                        <div className="font-medium">{line.description || "—"}</div>
                        <div className="text-muted-foreground flex gap-2 text-xs">
                          <span>Line {line.lineNo}</span>
                          {line.partNo && <span className="font-mono">{line.partNo}</span>}
                          <span>
                            {formatMoney(line.price)}/{line.priceUnitCode}
                          </span>
                        </div>
                      </td>
                      <td className="text-muted-foreground text-right tabular">
                        {formatNumber(line.quantity)}
                      </td>
                      <td className="text-muted-foreground text-right tabular">
                        {credited === undefined ? "…" : formatNumber(left)}
                      </td>
                      <td className="text-right">
                        <form.Field name={`quantities[${i}]`}>
                          {(field) => {
                            const value = field.state.value;
                            const invalid =
                              value !== undefined &&
                              (value < 0 || (credited !== undefined && cents(value) > cents(left)));
                            return (
                              <Input
                                type="number"
                                inputMode="decimal"
                                aria-label={`Quantity to credit on line ${line.lineNo}`}
                                className="h-8 text-right tabular"
                                aria-invalid={invalid || undefined}
                                min={0}
                                step="any"
                                placeholder="0"
                                disabled={credited !== undefined && left === 0}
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
                      </td>
                      <td className="text-right whitespace-nowrap tabular">
                        <form.Subscribe selector={(s) => s.values.quantities[i]}>
                          {(q) => (q ? formatMoney(creditValue(line, q).goods) : "—")}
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
                  Shown on the credit note as goods returned.
                </p>
              </div>
            </div>
          )}
        </form.Field>

        <form.Subscribe selector={(s) => s.values.quantities}>
          {(quantities) => {
            const totals = lines.reduce(
              (sum, line, i) => {
                const v = creditValue(line, quantities[i] ?? 0);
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
            <form.SubmitButton>Raise credit note</form.SubmitButton>
          </form.AppForm>
        )}
      </DialogFooter>
    </form>
  );
}
