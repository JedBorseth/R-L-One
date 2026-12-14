import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { CustomerCode, IsoDate, ReferenceCode } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useAppForm } from "@/components/form";
import { CustomerPicker } from "@/components/quotes/quote-header";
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
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatMoney, formatNumber, formatPlace, todayIso } from "@/lib/format";
import { deliveryAddressesAtom } from "@/rpc/customers";
import {
  createManualInvoiceMutation,
  invoiceCustomerAtom,
  invoicesKey,
  invoiceTaxCodesAtom,
  priceUnitsAtom,
} from "@/rpc/invoices";

/** Select values for "no override": the account address, the default tax code. */
const ACCOUNT_ADDRESS = "account";
const DEFAULT_TAX = "default";

interface LineValues {
  description: string;
  quantity: number | undefined;
  price: number | undefined;
  priceUnitCode: string;
  taxCode: string;
}

interface ManualInvoiceValues {
  customerCode: string;
  deliveryAddressId: string;
  invoiceDate: string;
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
});

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Quantity one price covers (THO = 1000); 0 is a lot price for the whole line. */
const perValue = (units: ReadonlyArray<ReferenceCode>, code: string) => {
  const per = units.find((u) => u.code === code)?.attributes.perValue;
  return typeof per === "number" ? per : 1;
};

/** A line's goods value, priced the way the server prices it. */
const lineGoods = (units: ReadonlyArray<ReferenceCode>, line: LineValues) => {
  if (line.price === undefined || Number.isNaN(line.price)) return 0;
  const per = perValue(units, line.priceUnitCode);
  if (per === 0) return round2(line.price);
  return round2(((line.quantity ?? 0) / per) * line.price);
};

const taxRate = (taxCodes: ReadonlyArray<ReferenceCode>, code: string | null) => {
  const rate = taxCodes.find((t) => t.code === code)?.attributes.ratePct;
  return typeof rate === "number" ? rate : 0;
};

/** What stops the invoice being raised, checked when it is submitted. */
const checkInvoice = (value: ManualInvoiceValues): string | null => {
  if (value.customerCode === "") return "Choose the customer to invoice.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value.invoiceDate)) return "Pick the invoice date.";
  if (value.lines.length === 0) return "Add at least one line.";
  for (const [i, line] of value.lines.entries()) {
    if (line.description.trim() === "") return `Line ${i + 1} needs a description.`;
    if (line.quantity === undefined || Number.isNaN(line.quantity) || line.quantity <= 0)
      return `Line ${i + 1} needs a quantity above 0.`;
    if (line.price === undefined || Number.isNaN(line.price) || line.price < 0)
      return `Line ${i + 1} needs a price (0 or more).`;
  }
  return null;
};

/**
 * Raises an invoice that no despatch made: tooling, a one-off charge, a price
 * correction. It joins the register as pending, for accounting to issue like any other.
 */
export function ManualInvoiceDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreated: (invoiceNo: number) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-[900px]">
        {open && <ManualInvoiceBody onCancel={() => onOpenChange(false)} onCreated={onCreated} />}
      </DialogContent>
    </Dialog>
  );
}

function useManualInvoiceForm(onSubmit: (value: ManualInvoiceValues) => Promise<void>) {
  return useAppForm({
    defaultValues: {
      customerCode: "",
      deliveryAddressId: ACCOUNT_ADDRESS,
      invoiceDate: todayIso(),
      customerPo: "",
      narrative: "",
      lines: [blankLine()],
    } as ManualInvoiceValues,
    onSubmit: ({ value }) => onSubmit(value),
  });
}

type ManualInvoiceForm = ReturnType<typeof useManualInvoiceForm>;

function ManualInvoiceBody({
  onCancel,
  onCreated,
}: {
  readonly onCancel: () => void;
  readonly onCreated: (invoiceNo: number) => void;
}) {
  const create = useAtomSet(createManualInvoiceMutation, { mode: "promiseExit" });
  const [error, setError] = useState<string | null>(null);

  const form = useManualInvoiceForm(async (value) => {
    setError(null);
    const problem = checkInvoice(value);
    if (problem) {
      setError(problem);
      return;
    }
    const exit = await create({
      payload: {
        customerCode: value.customerCode as CustomerCode,
        invoiceDate: value.invoiceDate as IsoDate,
        ...(value.customerPo.trim() ? { customerPo: value.customerPo.trim() } : {}),
        ...(value.narrative.trim() ? { narrative: value.narrative.trim() } : {}),
        ...(value.deliveryAddressId !== ACCOUNT_ADDRESS
          ? { deliveryAddressId: Number(value.deliveryAddressId) }
          : {}),
        lines: value.lines.map((line) => ({
          description: line.description.trim(),
          quantity: line.quantity ?? 0,
          price: line.price ?? 0,
          priceUnitCode: line.priceUnitCode,
          ...(line.taxCode !== DEFAULT_TAX ? { taxCode: line.taxCode } : {}),
        })),
      },
      reactivityKeys: [invoicesKey],
    });
    if (Exit.isSuccess(exit)) {
      toast.success(`Manual invoice ${exit.value.invoiceNo} raised`, {
        description: `${formatMoney(exit.value.total)} for ${exit.value.customerName}. It waits for accounting to issue.`,
      });
      onCreated(exit.value.invoiceNo);
    } else {
      setError(mutationErrorMessage(exit.cause));
    }
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>New manual invoice</DialogTitle>
        <DialogDescription>
          For anything not invoiced by a despatch, such as tooling or a one-off charge. It waits for
          accounting to issue, like any other invoice.
        </DialogDescription>
      </DialogHeader>

      <div className="grid max-h-[70vh] gap-5 overflow-y-auto px-6 py-5">
        <div className="grid gap-5 sm:grid-cols-[2fr_1fr_1fr]">
          <form.Field name="customerCode">
            {(field) => (
              <Field>
                <FieldLabel htmlFor="manual-invoice-customer">Customer</FieldLabel>
                <CustomerPicker
                  id="manual-invoice-customer"
                  value={field.state.value || null}
                  allowNone={false}
                  placeholder="Choose a customer"
                  customersOnly
                  onChange={(code) => {
                    field.handleChange(code ?? "");
                    form.setFieldValue("deliveryAddressId", ACCOUNT_ADDRESS);
                    setError(null);
                  }}
                />
              </Field>
            )}
          </form.Field>
          <form.AppField name="invoiceDate">
            {(f) => <f.TextField label="Invoice date" type="date" />}
          </form.AppField>
          <form.AppField name="customerPo">
            {(f) => <f.TextField label="Customer PO" placeholder="Optional" autoComplete="off" />}
          </form.AppField>
        </div>

        <form.Subscribe selector={(s) => s.values.customerCode}>
          {(code) =>
            code === "" ? (
              <p className="text-muted-foreground rounded-lg border border-dashed px-4 py-8 text-center text-sm">
                Choose a customer to add lines. Their tax code and currency apply.
              </p>
            ) : (
              <CustomerSection key={code} code={code as CustomerCode} form={form} />
            )
          }
        </form.Subscribe>

        <form.AppField name="narrative">
          {(f) => (
            <f.TextareaField
              label="Notes"
              description="Printed on the invoice."
              placeholder="Optional"
              rows={2}
            />
          )}
        </form.AppField>

        {error && (
          <div
            role="alert"
            className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
          >
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
            {error}
          </div>
        )}
      </div>

      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Raise invoice</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

/** Delivery address, lines and totals: everything that depends on the customer. */
function CustomerSection({
  code,
  form,
}: {
  readonly code: CustomerCode;
  readonly form: ManualInvoiceForm;
}) {
  const customer = AsyncResult.getOrElse(useAtomValue(invoiceCustomerAtom(code)), () => null);
  const addresses = AsyncResult.getOrElse(useAtomValue(deliveryAddressesAtom(code)), () => []);
  const units = AsyncResult.getOrElse(useAtomValue(priceUnitsAtom), () => []);
  const taxCodes = AsyncResult.getOrElse(useAtomValue(invoiceTaxCodesAtom), () => []);
  const shipTo = addresses.filter((a) => a.active && a.number !== 0);
  const unitOptions: ReadonlyArray<UnitOption> = units.some((u) => u.code === "EAC")
    ? units
    : [{ code: "EAC", description: "Each" }, ...units];

  return (
    <>
      {shipTo.length > 0 && (
        <form.AppField name="deliveryAddressId">
          {(f) => (
            <f.SelectField
              label="Delivered to"
              description="Tax follows the delivery address when it has its own tax code."
              options={[
                { value: ACCOUNT_ADDRESS, label: "Account address" },
                ...shipTo.map((a) => ({
                  value: String(a.id),
                  label: [a.name || `Address ${a.number}`, ...formatPlace(a)].join(" · "),
                })),
              ]}
            />
          )}
        </form.AppField>
      )}

      <form.Subscribe selector={(s) => s.values.deliveryAddressId}>
        {(addressId) => {
          const address = shipTo.find((a) => String(a.id) === addressId);
          const defaultTax = address?.taxCode ?? customer?.taxCode ?? null;
          return (
            <>
              <Lines
                form={form}
                units={units}
                unitOptions={unitOptions}
                taxCodes={taxCodes}
                defaultTax={defaultTax}
              />
              <form.Subscribe selector={(s) => s.values.lines}>
                {(lines) => {
                  let goods = 0;
                  let tax = 0;
                  for (const line of lines) {
                    const value = lineGoods(units, line);
                    const code = line.taxCode === DEFAULT_TAX ? defaultTax : line.taxCode;
                    goods += value;
                    tax += round2((value * taxRate(taxCodes, code)) / 100);
                  }
                  return (
                    <dl className="bg-muted/40 ml-auto grid w-full max-w-64 gap-1.5 rounded-lg border px-4 py-3 text-sm">
                      <div className="flex justify-between">
                        <dt className="text-muted-foreground">Goods</dt>
                        <dd className="tabular">{formatMoney(goods)}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-muted-foreground">Tax</dt>
                        <dd className="tabular">{formatMoney(tax)}</dd>
                      </div>
                      <div className="flex justify-between border-t pt-1.5 font-medium">
                        <dt>Total</dt>
                        <dd className="tabular" data-testid="manual-invoice-total">
                          {formatMoney(goods + tax)}
                          {customer && (
                            <span className="text-muted-foreground ml-1 text-xs font-normal">
                              {customer.currencyCode}
                            </span>
                          )}
                        </dd>
                      </div>
                    </dl>
                  );
                }}
              </form.Subscribe>
            </>
          );
        }}
      </form.Subscribe>
    </>
  );
}

interface UnitOption {
  readonly code: string;
  readonly description: string;
}

function Lines({
  form,
  units,
  unitOptions,
  taxCodes,
  defaultTax,
}: {
  readonly form: ManualInvoiceForm;
  readonly units: ReadonlyArray<ReferenceCode>;
  readonly unitOptions: ReadonlyArray<UnitOption>;
  readonly taxCodes: ReadonlyArray<ReferenceCode>;
  readonly defaultTax: string | null;
}) {
  const taxOptions = [
    {
      value: DEFAULT_TAX,
      label: defaultTax
        ? `${defaultTax} (${formatNumber(taxRate(taxCodes, defaultTax))}%)`
        : "No tax",
    },
    ...taxCodes
      .filter((t) => t.code !== defaultTax)
      .map((t) => ({
        value: t.code,
        label: `${t.code} (${formatNumber(taxRate(taxCodes, t.code))}%)`,
      })),
  ];
  return (
    <form.Field name="lines" mode="array">
      {(linesField) => (
        <div>
          <div className="mb-2 text-sm font-medium">Lines</div>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-muted-foreground text-xs">
                <tr className="[&>th]:h-8 [&>th]:px-2 [&>th]:font-medium">
                  <th className="pl-3 text-left">Description</th>
                  <th className="w-24 text-right">Quantity</th>
                  <th className="w-28 text-right">Price</th>
                  <th className="w-28 text-left">Per</th>
                  <th className="w-36 text-left">Tax</th>
                  <th className="w-24 text-right">Amount</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {linesField.state.value.map((_, i) => {
                  const n = i + 1;
                  return (
                    <tr key={i} className="border-t [&>td]:px-2 [&>td]:py-1.5">
                      <td className="pl-3">
                        <form.Field name={`lines[${i}].description`}>
                          {(field) => (
                            <Input
                              aria-label={`Description, line ${n}`}
                              className="h-8"
                              placeholder="e.g. Cutting die"
                              value={field.state.value}
                              onBlur={field.handleBlur}
                              onChange={(e) => field.handleChange(e.target.value)}
                            />
                          )}
                        </form.Field>
                      </td>
                      <td>
                        <NumberCell
                          form={form}
                          name={`lines[${i}].quantity`}
                          label={`Quantity, line ${n}`}
                        />
                      </td>
                      <td>
                        <NumberCell
                          form={form}
                          name={`lines[${i}].price`}
                          label={`Price, line ${n}`}
                        />
                      </td>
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
                                    {u.description || u.code}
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
                      <td className="text-right whitespace-nowrap tabular">
                        <form.Subscribe selector={(s) => s.values.lines[i]}>
                          {(line) => (line ? formatMoney(lineGoods(units, line)) : "—")}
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
  );
}

function NumberCell({
  form,
  name,
  label,
}: {
  readonly form: ManualInvoiceForm;
  readonly name: `lines[${number}].quantity` | `lines[${number}].price`;
  readonly label: string;
}) {
  return (
    <form.Field name={name}>
      {(field) => (
        <Input
          type="number"
          inputMode="decimal"
          aria-label={label}
          className="h-8 text-right tabular"
          min={0}
          step="any"
          placeholder="0"
          value={field.state.value ?? ""}
          onBlur={field.handleBlur}
          onChange={(e) =>
            field.handleChange(e.target.value === "" ? undefined : e.target.valueAsNumber)
          }
        />
      )}
    </form.Field>
  );
}
