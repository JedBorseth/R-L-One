import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type CustomerCode,
  type IsoDate,
  isPieceUnit,
  priceUnitOf,
  type ReferenceCode,
  roundLinePrice,
  roundMoney,
  unitChoice,
  unitsOnce,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PlusIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { CountedInput } from "@/components/counted-input";
import { condensedTable } from "@/components/data-table/condensed";
import { ClosedDateNote, NoPeriodNote } from "@/components/finance/closed-date";
import { useAppForm, useFormDirty } from "@/components/form";
import { documentTotals } from "@/components/invoices/document-totals";
import {
  defaultAccountOf,
  IncomeAccountSelect,
  useIncomeAccounts,
} from "@/components/invoices/income-account";
import { taxCodeLabel, taxCodeRate } from "@/components/invoices/tax-codes";
import { PriceInput } from "@/components/price-input";
import { CustomerPicker } from "@/components/quotes/quote-header";
import { Refusal } from "@/components/refusal";
import { StackedMoney } from "@/components/stacked-money";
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
import { Field, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { afterPress } from "@/lib/after-press";
import { useCadRates } from "@/lib/cad-rates";
import { formatMoneyIn, todayIso } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { endOn } from "@/lib/sentence";
import { cn } from "@/lib/utils";
import {
  createCreditOnAccountMutation,
  invoiceCustomerAtom,
  invoicesKey,
  invoiceTaxCodesAtom,
  priceUnitsAtom,
} from "@/rpc/invoices";

/** Select value for "the customer's tax code". */
const DEFAULT_TAX = "default";

interface LineValues {
  description: string;
  quantity: number | undefined;
  price: number | undefined;
  priceUnitCode: string;
  taxCode: string;
  /** "" = the default income account. */
  incomeAccount: string;
}

interface CreditValues {
  customerCode: string;
  creditDate: string;
  oldInvoiceNo: string;
  creditRef: string;
  customerPo: string;
  narrative: string;
  lines: Array<LineValues>;
}

const blankLine = (): LineValues => ({
  description: "",
  quantity: undefined,
  price: undefined,
  priceUnitCode: "EAC",
  taxCode: DEFAULT_TAX,
  incomeAccount: "",
});

const piecesPer = (units: ReadonlyArray<ReferenceCode>, code: string) => {
  const row = units.find((u) => u.code === code);
  return (row ? priceUnitOf(row).perValue : undefined) ?? 1;
};

/** A line's goods value, priced the way the server prices it. */
const lineGoods = (units: ReadonlyArray<ReferenceCode>, line: LineValues) => {
  const per = piecesPer(units, line.priceUnitCode);
  return roundMoney(roundLinePrice(line.price ?? 0) * (per === 0 ? 1 : (line.quantity ?? 0) / per));
};

/** What stops the credit note being raised, checked when it is submitted. */
const checkCredit = (value: CreditValues): string | null => {
  if (value.customerCode === "") return "Choose the customer to credit.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value.creditDate)) return "Pick the credit date.";
  if (value.narrative.trim() === "") return "Say why the customer is being credited.";
  for (const [i, line] of value.lines.entries()) {
    if (line.description.trim() === "") return `Line ${i + 1} needs a description.`;
    if (!(line.quantity !== undefined && line.quantity > 0))
      return `Line ${i + 1} needs a quantity above 0.`;
    if (!(line.price !== undefined && line.price > 0))
      return `Line ${i + 1} needs a price above 0.`;
  }
  return null;
};

/**
 * Raises a credit note for a customer rather than against an invoice in RL One: for an invoice of
 * the old system, or a goodwill credit. Its lines are typed and nothing checks them against what
 * was billed, which the form says. Accounting issues and posts it like any other.
 */
export function CreditOnAccountDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreated: (creditNoteNo: number) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-[1000px]">
        {open && <CreditBody onCancel={() => onOpenChange(false)} onCreated={onCreated} />}
      </DialogContent>
    </Dialog>
  );
}

function useCreditForm(onSubmit: (value: CreditValues) => Promise<void>) {
  return useAppForm({
    defaultValues: {
      customerCode: "",
      creditDate: todayIso(),
      oldInvoiceNo: "",
      creditRef: "",
      customerPo: "",
      narrative: "",
      lines: [blankLine()],
    } as CreditValues,
    onSubmit: ({ value }) => onSubmit(value),
  });
}

type CreditForm = ReturnType<typeof useCreditForm>;

function CreditBody({
  onCancel,
  onCreated,
}: {
  readonly onCancel: () => void;
  readonly onCreated: (creditNoteNo: number) => void;
}) {
  const create = useAtomSet(createCreditOnAccountMutation, { mode: "promiseExit" });
  const [error, setError] = useState<string | null>(null);
  const form = useCreditForm(async (value) => {
    const problem = checkCredit(value);
    setError(problem);
    if (problem) return;
    const oldInvoiceNo = value.oldInvoiceNo.trim();
    const creditRef = value.creditRef.trim();
    const customerPo = value.customerPo.trim();
    const exit = await create({
      payload: {
        customerCode: value.customerCode as CustomerCode,
        creditDate: value.creditDate as IsoDate,
        narrative: value.narrative.trim(),
        ...(oldInvoiceNo ? { oldInvoiceNo } : {}),
        ...(creditRef ? { creditRef } : {}),
        ...(customerPo ? { customerPo } : {}),
        lines: value.lines.map((line) => ({
          description: line.description.trim(),
          quantity: line.quantity ?? 0,
          price: line.price ?? 0,
          priceUnitCode: line.priceUnitCode,
          ...(line.taxCode === DEFAULT_TAX ? {} : { taxCode: line.taxCode }),
          ...(line.incomeAccount === "" ? {} : { incomeAccount: line.incomeAccount }),
        })),
      },
      reactivityKeys: [invoicesKey],
    });
    if (Exit.isSuccess(exit)) {
      toast.success(`Credit note ${exit.value.invoiceNo} raised`, {
        description: `${formatMoneyIn(exit.value.total, exit.value)} on account for ${endOn(exit.value.customerName)} It waits for accounting to issue.`,
      });
      onCreated(exit.value.invoiceNo);
    } else {
      setError(mutationErrorMessage(exit.cause));
    }
  });

  useDirtyDialog(useFormDirty(form));
  return (
    <form
      onChange={() => setError(null)}
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>New credit on account</DialogTitle>
        <DialogDescription>
          Credits a customer without an invoice in RL One, such as for an invoice from the old
          system or a goodwill credit. It waits for accounting to issue, like any credit note.
        </DialogDescription>
      </DialogHeader>

      <div className="relative grid max-h-[70vh] gap-5 overflow-y-auto px-6 py-5">
        <div className="bg-warning-soft text-warning-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm">
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          Not checked against an invoice: nothing stops it crediting more than was billed. If the
          invoice is in RL One, open it and use Raise credit note instead.
        </div>
        <div className="grid gap-5 sm:grid-cols-[2fr_1fr_1fr]">
          <form.Field name="customerCode">
            {(field) => (
              <Field>
                <FieldLabel htmlFor="credit-account-customer">Customer</FieldLabel>
                <CustomerPicker
                  id="credit-account-customer"
                  value={field.state.value || null}
                  allowNone={false}
                  placeholder="Choose a customer"
                  customersOnly
                  buyersOnly
                  onChange={(code) => {
                    field.handleChange(code ?? "");
                    setError(null);
                  }}
                />
              </Field>
            )}
          </form.Field>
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
          <form.AppField name="oldInvoiceNo">
            {(f) => (
              <f.TextField
                label="Old invoice no."
                placeholder="Optional"
                autoComplete="off"
                maxLength={40}
              />
            )}
          </form.AppField>
        </div>

        <form.Subscribe selector={(s) => s.values.customerCode}>
          {(code) =>
            code === "" ? (
              <p className="text-muted-foreground rounded-lg border border-dashed px-4 py-8 text-center text-sm">
                Choose a customer to add lines. Their tax code and currency apply.
              </p>
            ) : (
              <Lines key={code} code={code} form={form} />
            )
          }
        </form.Subscribe>

        <form.AppField name="narrative">
          {(f) => (
            <f.TextareaField
              label="Reason"
              description="Printed on the credit note."
              placeholder="e.g. 200 cartons short on the old system's invoice"
              rows={2}
            />
          )}
        </form.AppField>
        <div className="grid gap-5 sm:grid-cols-2">
          <form.AppField name="creditRef">
            {(f) => (
              <f.TextField
                label="Credit reference"
                placeholder="Optional"
                autoComplete="off"
                maxLength={60}
              />
            )}
          </form.AppField>
          <form.AppField name="customerPo">
            {(f) => (
              <f.TextField
                label="Customer PO"
                placeholder="Optional"
                autoComplete="off"
                maxLength={60}
              />
            )}
          </form.AppField>
        </div>

        <Refusal message={error} />
      </div>

      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Raise credit note</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

/** The typed lines and their totals, in the customer's currency. */
function Lines({ code, form }: { readonly code: string; readonly form: CreditForm }) {
  const customer = AsyncResult.getOrElse(useAtomValue(invoiceCustomerAtom(code)), () => null);
  const units = AsyncResult.getOrElse(useAtomValue(priceUnitsAtom), () => []);
  const taxCodes = AsyncResult.getOrElse(useAtomValue(invoiceTaxCodesAtom), () => []);
  const accounts = useIncomeAccounts();
  const defaultAccount = defaultAccountOf(accounts);
  const defaultTax = customer?.taxCode ?? null;
  const currency = useCadRates().selling(customer);
  // Nothing here has a size or weight, so a price is per a number of pieces, or a lot.
  const pieceUnits = unitsOnce(units).filter((u) => isPieceUnit(priceUnitOf(u)));
  const unitOptions = pieceUnits.some((u) => u.code === "EAC")
    ? pieceUnits.map((u) => ({ code: u.code, description: u.description }))
    : [
        { code: "EAC", description: "Each" },
        ...pieceUnits.map((u) => ({ code: u.code, description: u.description })),
      ];
  const taxOptions = [
    { value: DEFAULT_TAX, label: defaultTax ? taxCodeLabel(taxCodes, defaultTax) : "No tax" },
    ...taxCodes
      .filter((t) => t.active && t.code !== defaultTax)
      .map((t) => ({ value: t.code, label: taxCodeLabel(taxCodes, t.code) })),
  ];
  const totalsOf = (lines: ReadonlyArray<LineValues>) =>
    documentTotals(
      taxCodes,
      lines.map((line) => {
        const taxCode = line.taxCode === DEFAULT_TAX ? defaultTax : line.taxCode;
        return {
          goods: lineGoods(units, line),
          taxCode,
          ratePct: taxCodeRate(taxCodes, taxCode) ?? 0,
        };
      }),
    );

  return (
    <>
      <form.Field name="lines" mode="array">
        {(linesField) => (
          <div>
            <div className="mb-2 text-sm font-medium">Lines</div>
            <div className="overflow-x-auto rounded-lg border">
              <table className={cn("w-full text-sm", condensedTable)}>
                <thead className="bg-muted/40 text-muted-foreground text-xs">
                  <tr className="[&>th]:h-8 [&>th]:px-2 [&>th]:font-medium">
                    <th className="min-w-44 pl-3 text-left">Description</th>
                    <th className="w-24 min-w-20 text-right">Quantity</th>
                    <th className="w-32 min-w-28 text-right">Price</th>
                    <th className="w-28 text-left">Per</th>
                    <th className="w-40 text-left">Tax</th>
                    {accounts.length > 0 && <th className="w-44 text-left">Account</th>}
                    <th className="w-32 min-w-24 text-right">Amount</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {linesField.state.value.map((_, i) => {
                    const n = i + 1;
                    return (
                      <tr key={i} className="border-t align-top [&>td]:px-2 [&>td]:py-1.5">
                        <td className="min-w-48">
                          <form.Field name={`lines[${i}].description`}>
                            {(field) => (
                              <CountedInput
                                aria-label={`Description, line ${n}`}
                                className="h-8"
                                placeholder="What is credited"
                                maxLength={200}
                                value={field.state.value}
                                onBlur={() => afterPress(field.handleBlur)}
                                onChange={(e) => field.handleChange(e.target.value)}
                              />
                            )}
                          </form.Field>
                        </td>
                        {(["quantity", "price"] as const).map((name) => (
                          <td key={name}>
                            <form.Field name={`lines[${i}].${name}`}>
                              {(field) => (
                                <PriceInput
                                  twin={name === "price" ? cadTwin(currency) : null}
                                  stacked
                                  type="number"
                                  inputMode="decimal"
                                  aria-label={`${name === "quantity" ? "Quantity" : "Price"}, line ${n}`}
                                  className="h-8 text-right tabular"
                                  min={0}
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
                        ))}
                        <td>
                          <form.Field name={`lines[${i}].priceUnitCode`}>
                            {(field) => (
                              <Select value={field.state.value} onValueChange={field.handleChange}>
                                <SelectTrigger
                                  size="sm"
                                  className="w-full"
                                  aria-label={`Price per, line ${n}`}
                                >
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {unitOptions.map((u) => (
                                    <SelectItem key={u.code} value={u.code}>
                                      {unitChoice(u)}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            )}
                          </form.Field>
                        </td>
                        <td>
                          <form.Field name={`lines[${i}].taxCode`}>
                            {(field) => (
                              <Select value={field.state.value} onValueChange={field.handleChange}>
                                <SelectTrigger
                                  size="sm"
                                  className="w-full"
                                  aria-label={`Tax code, line ${n}`}
                                >
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {taxOptions.map((t) => (
                                    <SelectItem key={t.value} value={t.value}>
                                      {t.label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            )}
                          </form.Field>
                        </td>
                        {accounts.length > 0 && (
                          <td>
                            <form.Field name={`lines[${i}].incomeAccount`}>
                              {(field) => (
                                <IncomeAccountSelect
                                  label={`Income account, line ${n}`}
                                  accounts={accounts}
                                  value={field.state.value || defaultAccount}
                                  onChange={field.handleChange}
                                />
                              )}
                            </form.Field>
                          </td>
                        )}
                        <td className="pt-3 text-right tabular">
                          <form.Subscribe selector={(s) => s.values.lines[i]}>
                            {(line) =>
                              line ? (
                                <StackedMoney value={lineGoods(units, line)} currency={currency} />
                              ) : (
                                "—"
                              )
                            }
                          </form.Subscribe>
                        </td>
                        <td>
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Remove line ${n}`}
                            disabled={linesField.state.value.length === 1}
                            onClick={() => linesField.removeValue(i)}
                          >
                            <Trash2Icon />
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="mt-2"
              onClick={() => linesField.pushValue(blankLine())}
            >
              <PlusIcon />
              Add line
            </Button>
          </div>
        )}
      </form.Field>
      <form.Subscribe selector={(s) => s.values.lines}>
        {(lines) => {
          const { goods, tax } = totalsOf(lines);
          return (
            <dl className="bg-muted/40 ml-auto grid w-full max-w-64 gap-1.5 rounded-lg border px-4 py-3 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Goods</dt>
                <dd className="tabular">{formatMoneyIn(goods, currency)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Tax</dt>
                <dd className="tabular">{formatMoneyIn(tax, currency)}</dd>
              </div>
              <div className="flex justify-between border-t pt-1.5 font-medium">
                <dt>Credit total</dt>
                <dd className="tabular" data-testid="credit-on-account-total">
                  {formatMoneyIn(goods + tax, currency)}
                </dd>
              </div>
            </dl>
          );
        }}
      </form.Subscribe>
    </>
  );
}
