import {
  ConvertProspectInput,
  type Customer,
  type OnboardingCheck,
  RecordOnboardingCheckInput,
} from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { CircleCheckIcon, CircleDashedIcon, TriangleAlertIcon, UserCheckIcon } from "lucide-react";
import { useEffect } from "react";
import { toast } from "sonner";
import { Panel, StatusBadge } from "@/components/app/page";
import { useAppForm } from "@/components/form";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatDate, todayIso } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import { useSave } from "@/lib/use-save";
import { cn } from "@/lib/utils";
import {
  convertProspectMutation,
  customerKeys,
  customersListKey,
  recordOnboardingCheckMutation,
} from "@/rpc/customers";
import {
  taxCodeHint,
  taxSuggestionHint,
  usCurrencyHint,
  useCurrencyOptions,
  useTaxCodeOptions,
  useTaxSuggestion,
} from "./code-choices";
import { onboardingCheckLabels, sayCustomerError } from "./customer-meta";
import { FormDialog, useChange } from "./record-dialogs";
import { boxesFor, DialogForm, upperCase } from "./record-form";

/**
 * The paperwork before a prospect's first order (go-live questionnaire S3, 2026-12-14): staff
 * record when the new customer form and credit application came in, then convert the
 * prospect when its first purchase order arrives.
 */
const checks: ReadonlyArray<OnboardingCheck> = ["new_customer_form", "credit_application"];

const receiptOf = (customer: Customer, check: OnboardingCheck) =>
  check === "new_customer_form"
    ? customer.onboarding.newCustomerForm
    : customer.onboarding.creditApplication;

const missingChecks = (customer: Customer) => checks.filter((c) => !receiptOf(customer, c));

const ReceiptIcon = ({ received, className }: { received: boolean; className?: string }) => {
  const Icon = received ? CircleCheckIcon : CircleDashedIcon;
  const tone = received ? "text-success-ink" : "text-muted-foreground";
  return <Icon className={cn(tone, className)} aria-hidden />;
};

/** Shown for prospects, and for customers once a check or a conversion is on record. */
export const showOnboarding = (customer: Customer) =>
  customer.accountType === "prospect" ||
  customer.onboarding.convertedAt !== null ||
  missingChecks(customer).length < checks.length;

/** On the Details tab: each check, received or not, and how the account was converted. */
export function OnboardingPanel({ customer }: { readonly customer: Customer }) {
  const { onboarding } = customer;
  return (
    <Panel
      title="Account opening"
      description={
        customer.accountType === "prospect"
          ? "Record these before the first purchase order."
          : undefined
      }
    >
      <ul className="divide-border/70 -my-1 divide-y text-[13px]">
        {checks.map((check) => (
          <CheckRow key={check} customer={customer} check={check} />
        ))}
        {onboarding.convertedAt && (
          <li className="py-2.5">
            <div className="text-foreground">
              Converted to a customer {formatDate(onboarding.convertedAt)}
              {onboarding.convertedBy && (
                <span className="text-muted-foreground"> · {onboarding.convertedBy}</span>
              )}
            </div>
            {onboarding.convertedWithoutChecks && (
              <div className="mt-1">
                <StatusBadge tone="warning">Converted without all checks</StatusBadge>
              </div>
            )}
          </li>
        )}
      </ul>
    </Panel>
  );
}

function CheckRow({
  customer,
  check,
}: {
  readonly customer: Customer;
  readonly check: OnboardingCheck;
}) {
  const receipt = receiptOf(customer, check);
  const record = useChange(
    recordOnboardingCheckMutation,
    [customerKeys(customer.code).record],
    sayCustomerError,
  );
  const label = onboardingCheckLabels[check];
  const canRecord = useAccess().canCall("recordOnboardingCheck");
  return (
    <li className="flex items-start gap-2.5 py-2.5" aria-label={label}>
      <ReceiptIcon received={!!receipt} className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="text-foreground font-medium">{label}</div>
        <div className="text-muted-foreground text-xs">
          {receipt
            ? `Received ${formatDate(receipt.receivedOn)}${receipt.recordedBy ? ` · ${receipt.recordedBy}` : ""}`
            : "Not received"}
        </div>
      </div>
      {!canRecord ? null : receipt ? (
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs"
          onClick={() => void record({ code: customer.code, check, receivedOn: null })}
        >
          Clear
        </Button>
      ) : (
        <RecordCheckDialog customer={customer} check={check} />
      )}
    </li>
  );
}

const CheckForm = Schema.Struct({
  receivedOn: Schema.String.check(
    Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { message: "Enter the date it came in" }),
  ),
});

const { Text: CheckText } = boxesFor<typeof CheckForm.Type>();

const decodeCheck = Schema.decodeUnknownSync(RecordOnboardingCheckInput);

function RecordCheckDialog({
  customer,
  check,
}: {
  readonly customer: Customer;
  readonly check: OnboardingCheck;
}) {
  return (
    <FormDialog
      trigger={
        <Button variant="outline" size="sm" className="h-7 px-2 text-xs">
          Mark received
        </Button>
      }
      className="sm:max-w-sm"
      title={`${onboardingCheckLabels[check]} received`}
      hint={<>From {endOn(customer.name)} Your name is recorded with it.</>}
    >
      {(close) => <RecordCheckFields customer={customer} check={check} onDone={close} />}
    </FormDialog>
  );
}

function RecordCheckFields({
  customer,
  check,
  onDone,
}: {
  readonly customer: Customer;
  readonly check: OnboardingCheck;
  readonly onDone: () => void;
}) {
  const record = useSave(
    recordOnboardingCheckMutation,
    [customerKeys(customer.code).record],
    sayCustomerError,
  );
  const form = useAppForm({
    defaultValues: { receivedOn: todayIso() },
    validators: { onChange: Schema.toStandardSchemaV1(CheckForm) },
    onSubmit: async ({ value }) => {
      if (!(await record.run(decodeCheck({ code: customer.code, check, ...value })))) return;
      toast.success(`${onboardingCheckLabels[check]} recorded`);
      onDone();
    },
  });
  return (
    <DialogForm form={form} error={record.error} onCancel={onDone} save="Record">
      <CheckText name="receivedOn" label="Received on" type="date" max={todayIso()} />
    </DialogForm>
  );
}

const ConvertForm = Schema.Struct({
  newCode: Schema.String.check(
    Schema.isPattern(/^([A-Z0-9]{1,10})?$/, { message: "Use 1–10 letters or digits" }),
  ),
  override: Schema.Boolean,
  taxCode: Schema.String,
  currencyCode: Schema.String,
});

const { Text, Select, Tick } = boxesFor<typeof ConvertForm.Type>();

const decodeConvert = Schema.decodeUnknownSync(ConvertProspectInput);

/** "Convert to customer" on a prospect's record, for when its first purchase order arrives. */
export function ConvertProspectDialog({
  customer,
  onConverted,
}: {
  readonly customer: Customer;
  /** Called with the customer instead of opening its record when its code changed. */
  readonly onConverted?: ((customer: Customer) => void) | undefined;
}) {
  return (
    <FormDialog
      trigger={
        <Button size="sm" className="h-8">
          <UserCheckIcon />
          Convert to customer
        </Button>
      }
      className="sm:max-w-md"
      title="Convert to customer"
      hint={`When ${customer.name}'s first purchase order arrives. Contacts, items, quotes and settings stay with the account.`}
    >
      {(close) => <ConvertFields customer={customer} onDone={close} onConverted={onConverted} />}
    </FormDialog>
  );
}

function ConvertFields({
  customer,
  onDone,
  onConverted,
}: {
  readonly customer: Customer;
  readonly onDone: () => void;
  readonly onConverted: ((customer: Customer) => void) | undefined;
}) {
  const convert = useSave(
    convertProspectMutation,
    [customerKeys(customer.code).record, customersListKey],
    sayCustomerError,
  );
  const navigate = useNavigate();
  const missing = missingChecks(customer);
  const missingNames = missing
    .map((check) => onboardingCheckLabels[check].toLowerCase())
    .join(" and ");
  const taxCodes = useTaxCodeOptions(customer.taxCode);
  const suggestTax = useTaxSuggestion(taxCodes.options);
  const currencies = useCurrencyOptions(customer.currencyCode);
  const taxCodeError = (taxCode: string) =>
    taxCode === "" && taxCodes.options.length > 0 ? "Pick the customer's tax code" : undefined;
  const form = useAppForm({
    defaultValues: {
      newCode: "",
      override: false,
      taxCode: customer.taxCode ?? "",
      currencyCode: customer.currencyCode as string,
    },
    validators: { onChange: Schema.toStandardSchemaV1(ConvertForm) },
    onSubmit: async ({ value }) => {
      const newCode = value.newCode.trim();
      const payload = decodeConvert({
        code: customer.code,
        ...(newCode !== "" && newCode !== customer.code ? { newCode } : {}),
        ...(value.override ? { overrideMissingChecks: true } : {}),
        ...(value.taxCode && value.taxCode !== customer.taxCode ? { taxCode: value.taxCode } : {}),
        ...(value.currencyCode !== customer.currencyCode
          ? { currencyCode: value.currencyCode }
          : {}),
      });
      const saved = await convert.run(payload);
      if (!saved) return;
      toast.success(`${saved.value.name} is now a customer`);
      onDone();
      if (onConverted) onConverted(saved.value);
      else if (saved.value.code !== customer.code) {
        await navigate({ to: "/customers/$code", params: { code: saved.value.code } });
      }
    },
  });

  /** The code Setup > Tax by province has for the billing address, as a new customer starts with. */
  const suggestedNow = suggestTax(customer)?.code ?? "";
  // Only where the account has none: a code somebody chose is kept, and the hint says if it differs.
  useEffect(() => {
    if (suggestedNow !== "" && form.getFieldValue("taxCode") === "") {
      form.setFieldValue("taxCode", suggestedNow);
    }
  }, [form, suggestedNow]);

  const { override, taxCode } = useStore(form.store, (s) => s.values);
  const held = missing.length > 0 && !override;
  const first = [
    held && `record the ${missingNames}, or tick Convert without them`,
    taxCodeError(taxCode) && "pick the tax code",
  ].filter(Boolean);

  return (
    <DialogForm
      form={form}
      error={convert.error}
      foot={
        first.length > 0 && (
          <p role="status" className="text-muted-foreground text-sm">
            To convert, {first.join(", and ")}.
          </p>
        )
      }
      onCancel={onDone}
      save="Convert"
      disabled={held}
    >
      <ul className="grid gap-2 text-sm">
        {checks.map((check) => {
          const receipt = receiptOf(customer, check);
          return (
            <li key={check} className="flex items-center gap-2">
              <ReceiptIcon received={!!receipt} className="size-4" />
              <span>{onboardingCheckLabels[check]}</span>
              <span className="text-muted-foreground ml-auto text-xs">
                {receipt ? `Received ${formatDate(receipt.receivedOn)}` : "Not received"}
              </span>
            </li>
          );
        })}
      </ul>
      {missing.length > 0 && (
        <div
          role="note"
          className="grid gap-3 rounded-lg border border-amber-300/70 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-100"
        >
          <p className="flex gap-2">
            <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              The {missingNames} {missing.length === 1 ? "isn't" : "aren't"} recorded yet. Usually
              both come in before the first order.
            </span>
          </p>
          <Tick name="override" label="Convert without them" />
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Select
          name="taxCode"
          validators={{
            onChange: ({ value }) => taxCodeError(value),
            onSubmit: ({ value }) => taxCodeError(value),
          }}
          label="Tax code"
          placeholder="Choose…"
          options={taxCodes.options}
          hint={(chosen) =>
            taxSuggestionHint(suggestTax(customer), chosen) ?? taxCodeHint(taxCodes.options, chosen)
          }
        />
        <Select
          name="currencyCode"
          label="Currency"
          options={currencies}
          hint={(currencyCode) => usCurrencyHint(customer.country, currencyCode)}
        />
      </div>
      <Text
        name="newCode"
        label="New account code (optional)"
        autoComplete="off"
        maxLength={10}
        placeholder={customer.code}
        transform={upperCase}
        description={`Leave empty to keep ${customer.code}.`}
      />
    </DialogForm>
  );
}
