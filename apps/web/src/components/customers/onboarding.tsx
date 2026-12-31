import { useAtomSet } from "@effect/atom-react";
import {
  ConvertProspectInput,
  type Customer,
  type OnboardingCheck,
  RecordOnboardingCheckInput,
} from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { CircleCheckIcon, CircleDashedIcon, TriangleAlertIcon, UserCheckIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Panel, StatusBadge } from "@/components/app/page";
import { useAppForm } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useAccess } from "@/lib/access";
import { formatDate, todayIso } from "@/lib/format";
import { endOn } from "@/lib/sentence";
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
import { describeCustomerError, failureOf, onboardingCheckLabels } from "./customer-meta";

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

/** Shown for prospects, and for customers once a check or a conversion is on record. */
export const showOnboarding = (customer: Customer) =>
  customer.accountType === "prospect" ||
  customer.onboarding.convertedAt !== null ||
  missingChecks(customer).length < checks.length;

const localDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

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
              Converted to a customer {formatDate(localDate(onboarding.convertedAt))}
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
  const record = useAtomSet(recordOnboardingCheckMutation, { mode: "promiseExit" });
  const label = onboardingCheckLabels[check];
  const canRecord = useAccess().canCall("recordOnboardingCheck");
  const clear = async () => {
    const exit = await record({
      payload: { code: customer.code, check, receivedOn: null },
      reactivityKeys: [customerKeys(customer.code).record],
    });
    if (exit._tag === "Failure") toast.error(describeCustomerError(failureOf(exit)));
  };
  return (
    <li className="flex items-start gap-2.5 py-2.5" aria-label={label}>
      {receipt ? (
        <CircleCheckIcon className="text-success-ink mt-0.5 size-4 shrink-0" aria-hidden />
      ) : (
        <CircleDashedIcon className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
      )}
      <div className="min-w-0 flex-1">
        <div className="text-foreground font-medium">{label}</div>
        <div className="text-muted-foreground text-xs">
          {receipt
            ? `Received ${formatDate(receipt.receivedOn)}${receipt.recordedBy ? ` · ${receipt.recordedBy}` : ""}`
            : "Not received"}
        </div>
      </div>
      {!canRecord ? null : receipt ? (
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={clear}>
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

const decodeCheck = Schema.decodeUnknownSync(RecordOnboardingCheckInput);

function RecordCheckDialog({
  customer,
  check,
}: {
  readonly customer: Customer;
  readonly check: OnboardingCheck;
}) {
  const [open, setOpen] = useState(false);
  const label = onboardingCheckLabels[check];
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-7 px-2 text-xs">
          Mark received
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{label} received</DialogTitle>
          <DialogDescription>
            From {endOn(customer.name)} Your name is recorded with it.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <RecordCheckFields customer={customer} check={check} onDone={() => setOpen(false)} />
        )}
      </DialogContent>
    </Dialog>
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
  const record = useAtomSet(recordOnboardingCheckMutation, { mode: "promiseExit" });
  const [formError, setFormError] = useState<string | null>(null);
  const form = useAppForm({
    defaultValues: { receivedOn: todayIso() },
    validators: { onChange: Schema.toStandardSchemaV1(CheckForm) },
    onSubmit: async ({ value }) => {
      setFormError(null);
      const exit = await record({
        payload: decodeCheck({ code: customer.code, check, receivedOn: value.receivedOn }),
        reactivityKeys: [customerKeys(customer.code).record],
      });
      if (exit._tag === "Success") {
        toast.success(`${onboardingCheckLabels[check]} recorded`);
        onDone();
        return;
      }
      setFormError(describeCustomerError(failureOf(exit)));
    },
  });
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <form.AppField name="receivedOn">
        {(f) => <f.TextField label="Received on" type="date" max={todayIso()} />}
      </form.AppField>
      {formError && (
        <p role="alert" className="text-destructive text-sm">
          {formError}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Record</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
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
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" className="h-8">
          <UserCheckIcon />
          Convert to customer
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Convert to customer</DialogTitle>
          <DialogDescription>
            When {customer.name}'s first purchase order arrives. Contacts, items, quotes and
            settings stay with the account.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <ConvertFields
            customer={customer}
            onDone={() => setOpen(false)}
            onConverted={onConverted}
          />
        )}
      </DialogContent>
    </Dialog>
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
  const convert = useAtomSet(convertProspectMutation, { mode: "promiseExit" });
  const navigate = useNavigate();
  const missing = missingChecks(customer);
  const [formError, setFormError] = useState<string | null>(null);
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
      setFormError(null);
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
      const exit = await convert({
        payload,
        reactivityKeys: [customerKeys(customer.code).record, customersListKey],
      });
      if (exit._tag === "Success") {
        toast.success(`${exit.value.name} is now a customer`);
        onDone();
        if (onConverted) onConverted(exit.value);
        else if (exit.value.code !== customer.code) {
          await navigate({ to: "/customers/$code", params: { code: exit.value.code } });
        }
        return;
      }
      setFormError(describeCustomerError(failureOf(exit)));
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

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        // The dialog can sit inside another form (converting a quote, entering an order).
        e.stopPropagation();
        form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <ul className="grid gap-2 text-sm">
        {checks.map((check) => {
          const receipt = receiptOf(customer, check);
          return (
            <li key={check} className="flex items-center gap-2">
              {receipt ? (
                <CircleCheckIcon className="text-success-ink size-4" aria-hidden />
              ) : (
                <CircleDashedIcon className="text-muted-foreground size-4" aria-hidden />
              )}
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
              The {missing.map((check) => onboardingCheckLabels[check].toLowerCase()).join(" and ")}{" "}
              {missing.length === 1 ? "isn't" : "aren't"} recorded yet. Usually both come in before
              the first order.
            </span>
          </p>
          <form.AppField name="override">
            {(f) => <f.CheckboxField label="Convert without them" />}
          </form.AppField>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <form.AppField
          name="taxCode"
          validators={{
            onChange: ({ value }) => taxCodeError(value),
            onSubmit: ({ value }) => taxCodeError(value),
          }}
        >
          {(f) => (
            <f.SelectField
              label="Tax code"
              placeholder="Choose…"
              options={taxCodes.options}
              description={
                taxSuggestionHint(suggestTax(customer), f.state.value) ??
                taxCodeHint(taxCodes.options, f.state.value)
              }
            />
          )}
        </form.AppField>
        <form.AppField name="currencyCode">
          {(f) => (
            <f.SelectField
              label="Currency"
              options={currencies}
              description={usCurrencyHint(customer.country, f.state.value)}
            />
          )}
        </form.AppField>
      </div>
      <form.AppField name="newCode">
        {(f) => (
          <f.TextField
            label="New account code (optional)"
            autoComplete="off"
            maxLength={10}
            placeholder={customer.code}
            transform={(v) => v.toUpperCase()}
            description={`Leave empty to keep ${customer.code}.`}
          />
        )}
      </form.AppField>
      {formError && (
        <p role="alert" className="text-destructive text-sm">
          {formError}
        </p>
      )}
      <form.Subscribe
        selector={(s) => ({ override: s.values.override, taxCode: s.values.taxCode })}
      >
        {({ override, taxCode }) => {
          const first = [
            missing.length > 0 && !override
              ? `record the ${missing.map((check) => onboardingCheckLabels[check].toLowerCase()).join(" and ")}, or tick Convert without them`
              : null,
            taxCodeError(taxCode) === undefined ? null : "pick the tax code",
          ].filter((reason) => reason !== null);
          return first.length === 0 ? null : (
            <p role="status" className="text-muted-foreground text-sm">
              To convert, {first.join(", and ")}.
            </p>
          );
        }}
      </form.Subscribe>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.Subscribe selector={(s) => s.values.override}>
          {(override) => (
            <form.AppForm>
              <form.SubmitButton {...(missing.length > 0 && !override ? { disabled: true } : {})}>
                Convert
              </form.SubmitButton>
            </form.AppForm>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  );
}
