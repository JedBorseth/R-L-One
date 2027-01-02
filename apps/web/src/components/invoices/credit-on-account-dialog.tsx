import { useAtomValue } from "@effect/atom-react";
import {
  type CustomerCode,
  type IsoDate,
  isPieceUnit,
  type PriceCurrency,
  priceUnitOf,
  type ReferenceCode,
  roundLinePrice,
  roundMoney,
  unitChoice,
  unitsOnce,
} from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { TriangleAlertIcon } from "lucide-react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { useDirtyDialog } from "@/components/confirm";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { useAppForm, useFormDirty } from "@/components/form";
import { moneyIn } from "@/components/money-in";
import { Refusal } from "@/components/refusal";
import { stockErrors } from "@/components/stock/rpc-errors";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useCadRates } from "@/lib/cad-rates";
import { formatMoneyIn, todayIso } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import { useSave } from "@/lib/use-save";
import { createCreditOnAccountMutation, invoiceCustomerAtom, invoicesKey } from "@/rpc/invoices";
import {
  Caution,
  CustomerField,
  chooseCustomerFirst,
  chosenTax,
  DayField,
  DEFAULT_TAX,
  DescriptionCell,
  filledIn,
  isDay,
  NumberCell,
  TaxCell,
  Totals,
  TypedLines,
  usePriceUnits,
  useTaxCodes,
  withEach,
} from "./document-form";
import { documentTotals } from "./document-totals";
import { defaultAccountOf, IncomeAccountSelect, useIncomeAccounts } from "./income-account";
import { taxCodeRate } from "./tax-codes";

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
  if (!isDay(value.creditDate)) return "Pick the credit date.";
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
  const save = useSave(createCreditOnAccountMutation, [invoicesKey], stockErrors);
  const form = useCreditForm(async (value) => {
    const problem = checkCredit(value);
    if (problem) return save.refuse(problem);
    const { oldInvoiceNo, creditRef, customerPo } = value;
    const saved = await save.run({
      customerCode: value.customerCode as CustomerCode,
      creditDate: value.creditDate as IsoDate,
      narrative: value.narrative.trim(),
      ...filledIn({ oldInvoiceNo, creditRef, customerPo }),
      lines: value.lines.map((line) => ({
        description: line.description.trim(),
        quantity: line.quantity ?? 0,
        price: line.price ?? 0,
        priceUnitCode: line.priceUnitCode,
        ...(line.taxCode === DEFAULT_TAX ? {} : { taxCode: line.taxCode }),
        ...(line.incomeAccount === "" ? {} : { incomeAccount: line.incomeAccount }),
      })),
    });
    if (!saved) return;
    const credit = saved.value;
    toast.success(`Credit note ${credit.invoiceNo} raised`, {
      description: `${formatMoneyIn(credit.total, credit)} on account for ${endOn(credit.customerName)} It waits for accounting to issue.`,
    });
    onCreated(credit.invoiceNo);
  });
  const optional = (
    name: "oldInvoiceNo" | "creditRef" | "customerPo",
    label: string,
    maxLength: number,
  ) => (
    <form.AppField name={name}>
      {(f) => (
        <f.TextField
          label={label}
          placeholder="Optional"
          autoComplete="off"
          maxLength={maxLength}
        />
      )}
    </form.AppField>
  );

  useDirtyDialog(useFormDirty(form));
  return (
    <form onChange={() => save.refuse(null)} onSubmit={submits(() => form.handleSubmit())}>
      <DialogHead framed title="New credit on account">
        Credits a customer without an invoice in RL One, such as for an invoice from the old system
        or a goodwill credit. It waits for accounting to issue, like any credit note.
      </DialogHead>

      <div className="relative grid max-h-[70vh] gap-5 overflow-y-auto px-6 py-5">
        <Caution icon={TriangleAlertIcon}>
          Not checked against an invoice: nothing stops it crediting more than was billed. If the
          invoice is in RL One, open it and use Raise credit note instead.
        </Caution>
        <div className="grid gap-5 sm:grid-cols-[2fr_1fr_1fr]">
          <form.Field name="customerCode">
            {(field) => (
              <CustomerField
                id="credit-account-customer"
                field={field}
                onPicked={() => save.refuse(null)}
              />
            )}
          </form.Field>
          <form.AppField name="creditDate">
            {(f) => <DayField field={f} label="Credit date" />}
          </form.AppField>
          {optional("oldInvoiceNo", "Old invoice no.", 40)}
        </div>

        <form.Subscribe selector={(s) => s.values.customerCode}>
          {(code) =>
            code === "" ? chooseCustomerFirst : <Lines key={code} code={code} form={form} />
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
          {optional("creditRef", "Credit reference", 60)}
          {optional("customerPo", "Customer PO", 60)}
        </div>

        <Refusal message={save.error} />
      </div>

      <DialogButtons framed onCancel={onCancel}>
        <form.AppForm>
          <form.SubmitButton>Raise credit note</form.SubmitButton>
        </form.AppForm>
      </DialogButtons>
    </form>
  );
}

/** The typed lines and their totals, in the customer's currency. */
function Lines({ code, form }: { readonly code: string; readonly form: CreditForm }) {
  const customer = AsyncResult.getOrElse(useAtomValue(invoiceCustomerAtom(code)), () => null);
  const units = usePriceUnits();
  const taxCodes = useTaxCodes();
  const accounts = useIncomeAccounts();
  const defaultTax = customer?.taxCode ?? null;
  const currency = useCadRates().selling(customer);

  return (
    <>
      <form.Field name="lines" mode="array">
        {(field) => (
          <TypedLines
            field={field}
            blank={blankLine}
            head={
              <>
                <th className="min-w-44 pl-3 text-left">Description</th>
                <th className="w-24 min-w-20 text-right">Quantity</th>
                <th className="w-32 min-w-28 text-right">Price</th>
                <th className="w-28 text-left">Per</th>
                <th className="w-40 text-left">Tax</th>
                {accounts.length > 0 && <th className="w-44 text-left">Account</th>}
              </>
            }
          >
            {(i) => (
              <LineCells
                form={form}
                i={i}
                units={units}
                accounts={accounts}
                defaultTax={defaultTax}
                currency={currency}
              />
            )}
          </TypedLines>
        )}
      </form.Field>
      <form.Subscribe selector={(s) => s.values.lines}>
        {(lines) => (
          <Totals
            currency={currency}
            testId="credit-on-account-total"
            {...documentTotals(
              taxCodes,
              lines.map((line) => {
                const taxCode = chosenTax(line, defaultTax);
                return {
                  goods: lineGoods(units, line),
                  taxCode,
                  ratePct: taxCodeRate(taxCodes, taxCode) ?? 0,
                };
              }),
            )}
          />
        )}
      </form.Subscribe>
    </>
  );
}

function LineCells({
  form,
  i,
  units,
  accounts,
  defaultTax,
  currency,
}: {
  readonly form: CreditForm;
  readonly i: number;
  readonly units: ReadonlyArray<ReferenceCode>;
  readonly accounts: ReadonlyArray<ReferenceCode>;
  readonly defaultTax: string | null;
  readonly currency: PriceCurrency;
}) {
  const line = useStore(form.store, (s) => s.values.lines[i]);
  const n = i + 1;
  // Nothing here has a size or weight, so a price is per a number of pieces, or a lot.
  const pieceUnits = withEach(unitsOnce(units).filter((u) => isPieceUnit(priceUnitOf(u))));
  return (
    <>
      <td className="min-w-48">
        <form.Field name={`lines[${i}].description`}>
          {(field) => <DescriptionCell field={field} n={n} placeholder="What is credited" />}
        </form.Field>
      </td>
      <td>
        <form.Field name={`lines[${i}].quantity`}>
          {(field) => <NumberCell field={field} label={`Quantity, line ${n}`} />}
        </form.Field>
      </td>
      <td>
        <form.Field name={`lines[${i}].price`}>
          {(field) => <NumberCell field={field} label={`Price, line ${n}`} currency={currency} />}
        </form.Field>
      </td>
      <td>
        <form.Field name={`lines[${i}].priceUnitCode`}>
          {(field) => (
            <Choice
              value={field.state.value}
              onChange={field.handleChange}
              options={pieceUnits.map((u) => [u.code, unitChoice(u)])}
              size="sm"
              className="w-full"
              aria-label={`Price per, line ${n}`}
            />
          )}
        </form.Field>
      </td>
      <td>
        <form.Field name={`lines[${i}].taxCode`}>
          {(field) => <TaxCell field={field} n={n} defaultTax={defaultTax} />}
        </form.Field>
      </td>
      {accounts.length > 0 && (
        <td>
          <form.Field name={`lines[${i}].incomeAccount`}>
            {(field) => (
              <IncomeAccountSelect
                label={`Income account, line ${n}`}
                accounts={accounts}
                value={field.state.value || defaultAccountOf(accounts)}
                onChange={field.handleChange}
              />
            )}
          </form.Field>
        </td>
      )}
      <td className="pt-3 text-right tabular">
        {line ? moneyIn(lineGoods(units, line), currency) : "—"}
      </td>
    </>
  );
}
