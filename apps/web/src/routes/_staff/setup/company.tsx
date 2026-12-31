import { useAtomSet } from "@effect/atom-react";
import {
  type CompanySettings,
  MAX_BOARD_OVERAGE_PCT,
  MAX_YIELD_TOLERANCE_PCT,
} from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { NeedsRole } from "@/components/app/needs-role";
import { useAppForm } from "@/components/form";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { SavedFormGuard, useSavedValues } from "@/components/saved-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { changedFields } from "@/lib/changed-fields";
import { describeExit } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import { companyKey, companySettingsAtom, updateCompanySettingsMutation } from "@/rpc/invoices";

/**
 * RL Packaging's own details: the name, address and contact details printed under the logo
 * of every invoice and credit note (and as "Shipped from" on despatch notes), the tax
 * registration numbers in their footer, and how customers pay, under "Remit to".
 */
export const Route = createFileRoute("/_staff/setup/company")({ component: CompanyPage });

function CompanyPage() {
  return (
    <Page
      title="Company"
      history="company"
      description="RL Packaging's name, address, contact details, tax registrations and payment details, as printed on invoices, credit notes and BOLs, and the overage stock board is issued with."
    >
      <QueryView atom={companySettingsAtom}>
        {(settings) => <CompanyForm settings={settings} />}
      </QueryView>
    </Page>
  );
}

interface CompanyValues {
  name: string;
  addressLines: Array<string>;
  city: string;
  region: string;
  postcode: string;
  country: string;
  phone: string;
  email: string;
  taxRegistrations: Array<{ name: string; number: string }>;
  paymentInstructions: string;
  usInvoiceOrigin: string;
  usInvoiceMaker: string;
  revenueTarget: string;
  overagePct: string;
  yieldTolerancePct: string;
  inkCountDays: string;
  prepayOrdersDefault: string;
}

const ADDRESS_LINES = 4;

const valuesOf = (settings: CompanySettings): CompanyValues => ({
  name: settings.name,
  addressLines: Array.from({ length: ADDRESS_LINES }, (_, i) => settings.addressLines[i] ?? ""),
  city: settings.city,
  region: settings.region,
  postcode: settings.postcode,
  country: settings.country,
  phone: settings.phone,
  email: settings.email,
  taxRegistrations: settings.taxRegistrations.map((r) => ({ ...r })),
  paymentInstructions: settings.paymentInstructions,
  usInvoiceOrigin: settings.usInvoiceOrigin,
  usInvoiceMaker: settings.usInvoiceMaker,
  revenueTarget:
    settings.revenuePerLabourHourTarget === null ? "" : String(settings.revenuePerLabourHourTarget),
  overagePct: String(settings.stockBoardOveragePct),
  yieldTolerancePct: String(settings.yieldTolerancePct),
  inkCountDays: String(settings.inkCountDays),
  prepayOrdersDefault: String(settings.prepayOrdersDefault),
});

/** What the form saves, or a sentence saying what is wrong with it. */
const companyFields = (value: CompanyValues, showTarget: boolean) => {
  if (value.name.trim() === "") {
    return { error: "The company needs a name." };
  }
  const registrations = value.taxRegistrations
    .map((r) => ({ name: r.name.trim(), number: r.number.trim() }))
    .filter((r) => r.name !== "" || r.number !== "");
  if (registrations.some((r) => r.name === "" || r.number === "")) {
    return { error: "Each tax registration needs a name (such as GST) and a number." };
  }
  const targetText = value.revenueTarget.trim().replace(/^\$/, "").replaceAll(",", "");
  const target = targetText === "" ? null : Number(targetText);
  if (target !== null && !(Number.isFinite(target) && target >= 1 && target <= 100_000)) {
    return { error: "The revenue target is an amount per labour hour, such as 150." };
  }
  const overageText = value.overagePct.trim().replace(/%$/, "").trim();
  const overagePct = overageText === "" ? 0 : Number(overageText);
  if (!(Number.isFinite(overagePct) && overagePct >= 0 && overagePct <= MAX_BOARD_OVERAGE_PCT)) {
    return {
      error: `The stock board overage is a percentage from 0 to ${MAX_BOARD_OVERAGE_PCT}, such as 5.`,
    };
  }
  const toleranceText = value.yieldTolerancePct.trim().replace(/%$/, "").trim();
  const yieldTolerancePct = toleranceText === "" ? 0 : Number(toleranceText);
  if (
    !(
      Number.isFinite(yieldTolerancePct) &&
      yieldTolerancePct >= 0 &&
      yieldTolerancePct <= MAX_YIELD_TOLERANCE_PCT
    )
  ) {
    return {
      error: `The yield tolerance is a percentage from 0 to ${MAX_YIELD_TOLERANCE_PCT}, such as 5.`,
    };
  }
  const inkCountDays = Number(value.inkCountDays.trim());
  if (!(Number.isInteger(inkCountDays) && inkCountDays >= 1 && inkCountDays <= 365)) {
    return { error: "Count ink every is a number of days from 1 to 365, such as 30." };
  }
  const prepayOrdersDefault = Number(value.prepayOrdersDefault.trim());
  if (
    !(
      Number.isInteger(prepayOrdersDefault) &&
      prepayOrdersDefault >= 1 &&
      prepayOrdersDefault <= 99
    )
  ) {
    return { error: "First orders paid for before shipping is a number from 1 to 99, such as 2." };
  }
  return {
    fields: {
      name: value.name.trim(),
      addressLines: value.addressLines.map((l) => l.trim()).filter((l) => l !== ""),
      city: value.city,
      region: value.region,
      postcode: value.postcode,
      country: value.country,
      phone: value.phone,
      email: value.email,
      taxRegistrations: registrations as CompanySettings["taxRegistrations"],
      paymentInstructions: value.paymentInstructions.trim(),
      usInvoiceOrigin: value.usInvoiceOrigin.trim(),
      usInvoiceMaker: value.usInvoiceMaker.trim(),
      ...(showTarget ? { revenuePerLabourHourTarget: target } : {}),
      stockBoardOveragePct: overagePct,
      yieldTolerancePct,
      inkCountDays,
      prepayOrdersDefault,
    },
  };
};

function CompanyForm({ settings }: { readonly settings: CompanySettings }) {
  const save = useAtomSet(updateCompanySettingsMutation, { mode: "promiseExit" });
  const { can, canCall } = useAccess();
  // Accounts changes the tax registrations alone; everything else is an admin's.
  const canEditTax = canCall("updateCompanySettings");
  const canEdit = can("users.manage");
  // The target is a money figure; staff without `prices.view` neither see nor send it.
  const showTarget = can("prices.view");
  const [error, setError] = useState<string | null>(null);
  const values = useSavedValues(valuesOf(settings));
  const form = useAppForm({
    defaultValues: values.opened,
    onSubmit: async ({ value }) => {
      setError(null);
      const checked = companyFields(value, showTarget);
      if ("error" in checked) return setError(checked.error);
      const before = companyFields(values.opened, showTarget);
      const exit = await save({
        payload: changedFields(checked.fields, "error" in before ? {} : before.fields),
        reactivityKeys: [companyKey],
      });
      if (Exit.isSuccess(exit)) {
        values.accept(form, valuesOf(exit.value));
        toast.success("Company details saved");
      } else setError(describeExit(exit) ?? "The company details couldn't be saved.");
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <SavedFormGuard form={form} values={values} what="The company details have" />
      {/* Read-only for staff who can't change them (`updateCompanySettings`). */}
      {!canEdit && (
        <NeedsRole
          what={
            canEditTax
              ? "You can change the tax registrations below. Changing anything else"
              : "Changing company details"
          }
          permission="users.manage"
        />
      )}
      <fieldset disabled={!canEdit} className="space-y-6">
        <Section title="Name and address" description="Printed under the logo.">
          <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <form.AppField name="name">
                {(f) => <f.TextField label="Company name" />}
              </form.AppField>
            </div>
            {Array.from({ length: ADDRESS_LINES }, (_, i) => (
              <div key={i} className="sm:col-span-2">
                <form.AppField name={`addressLines[${i}]`}>
                  {(f) => <f.TextField label={`Address line ${i + 1}`} autoComplete="off" />}
                </form.AppField>
              </div>
            ))}
            <form.AppField name="city">{(f) => <f.TextField label="City" />}</form.AppField>
            <form.AppField name="region">
              {(f) => <f.TextField label="Province or state" />}
            </form.AppField>
            <form.AppField name="postcode">
              {(f) => <f.TextField label="Postal code" />}
            </form.AppField>
            <form.AppField name="country">{(f) => <f.TextField label="Country" />}</form.AppField>
            <form.AppField name="phone">{(f) => <f.TextField label="Phone" />}</form.AppField>
            <form.AppField name="email">
              {(f) => <f.TextField label="Email" type="email" />}
            </form.AppField>
          </div>
        </Section>
      </fieldset>
      <fieldset disabled={!canEditTax} className="mt-6">
        <Section
          title="Tax registrations"
          description="Printed in the footer of invoices and credit notes. A tax code's own registration number wins for that tax."
        >
          <form.Field name="taxRegistrations" mode="array">
            {(field) => (
              <div className="max-w-2xl space-y-2">
                {field.state.value.map((_, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <form.Field name={`taxRegistrations[${i}].name`}>
                      {(f) => (
                        <Input
                          aria-label={`Tax, registration ${i + 1}`}
                          placeholder="GST"
                          className="w-32"
                          value={f.state.value}
                          onChange={(e) => f.handleChange(e.target.value)}
                        />
                      )}
                    </form.Field>
                    <form.Field name={`taxRegistrations[${i}].number`}>
                      {(f) => (
                        <Input
                          aria-label={`Number, registration ${i + 1}`}
                          placeholder="Registration number"
                          value={f.state.value}
                          onChange={(e) => f.handleChange(e.target.value)}
                        />
                      )}
                    </form.Field>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Remove registration ${i + 1}`}
                      onClick={() => field.removeValue(i)}
                    >
                      <Trash2Icon />
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={field.state.value.length >= 6}
                  onClick={() => field.pushValue({ name: "", number: "" })}
                >
                  <PlusIcon />
                  Add registration
                </Button>
              </div>
            )}
          </form.Field>
        </Section>
      </fieldset>
      <fieldset disabled={!canEdit} className="mt-6 space-y-6">
        <Section
          title="Payment details"
          description="Printed on invoices under Remit to, after the address above, with the due date from the customer's terms."
        >
          <div className="max-w-2xl">
            <form.AppField name="paymentInstructions">
              {(f) => (
                <f.TextareaField
                  label="How to pay"
                  placeholder="e.g. Cheques payable to RL Packaging, or EFT to account …"
                  rows={3}
                />
              )}
            </form.AppField>
          </div>
        </Section>

        <Section
          title="Invoices to the United States"
          description="Printed on every invoice whose goods ship to a United States address, with the weight per pallet. The origin is for goods of Canadian origin; goods from elsewhere say their own country. The maker is for goods made here. Left empty, that line isn't printed."
        >
          <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
            <form.AppField name="usInvoiceOrigin">
              {(f) => (
                <f.TextField label="Origin" placeholder="Product of Canada" autoComplete="off" />
              )}
            </form.AppField>
            <form.AppField name="usInvoiceMaker">
              {(f) => (
                <f.TextField label="Maker" placeholder="Manufactured by …" autoComplete="off" />
              )}
            </form.AppField>
          </div>
        </Section>

        <Section
          title="Issuing stock board"
          description="A job cut from stock sheets is issued this many percent more sheets than it needs, rounded up, unless whoever issues it chooses another percent (0 to 10). Board bought for a job gets none. 0 issues exactly what jobs need."
        >
          <div className="max-w-xs">
            <form.AppField name="overagePct">
              {(f) => (
                <f.TextField
                  label="Stock board overage (%)"
                  inputMode="decimal"
                  autoComplete="off"
                />
              )}
            </form.AppField>
          </div>
        </Section>

        <Section
          title="Checking finished jobs"
          description="Booking a job's last to stock, and reconciling it, asks why when its good and scrap are further than this from what the board issued should give (sheets times the number up)."
        >
          <div className="max-w-xs">
            <form.AppField name="yieldTolerancePct">
              {(f) => (
                <f.TextField label="Yield tolerance (%)" inputMode="decimal" autoComplete="off" />
              )}
            </form.AppField>
          </div>
        </Section>

        <Section
          title="Counting ink"
          description="Ink to order flags an ink whose on hand has not been counted in this many days, so a wrong on hand doesn't give a wrong order."
        >
          <div className="max-w-xs">
            <form.AppField name="inkCountDays">
              {(f) => (
                <f.TextField
                  label="Count ink every (days)"
                  inputMode="numeric"
                  autoComplete="off"
                />
              )}
            </form.AppField>
          </div>
        </Section>

        <Section
          title="New customers paying first"
          description="A customer put on credit status Pro forma pays for this many of its first orders before they ship. Each customer's own number can be changed on its record; changing this one leaves them as they are."
        >
          <div className="max-w-xs">
            <form.AppField name="prepayOrdersDefault">
              {(f) => (
                <f.TextField
                  label="First orders paid for before shipping"
                  inputMode="numeric"
                  autoComplete="off"
                />
              )}
            </form.AppField>
          </div>
        </Section>

        {showTarget && (
          <Section
            title="Morning numbers"
            description="The dashboard compares invoiced goods per labour hour booked, month to date, with this target. Leave it empty for no target."
          >
            <div className="max-w-xs">
              <form.AppField name="revenueTarget">
                {(f) => (
                  <f.TextField
                    label="Revenue per labour hour target ($)"
                    inputMode="decimal"
                    autoComplete="off"
                  />
                )}
              </form.AppField>
            </div>
          </Section>
        )}
      </fieldset>
      <div className="mt-6 space-y-6">
        {error && (
          <p
            role="alert"
            className="bg-critical-soft text-critical-ink rounded-md px-3 py-2 text-sm"
          >
            {error}
          </p>
        )}
        <div className="flex items-center gap-4">
          {canEditTax && (
            <form.AppForm>
              <form.SubmitButton>Save company details</form.SubmitButton>
            </form.AppForm>
          )}
          <span className="text-muted-foreground text-xs">
            Last changed {dateTime(settings.updatedAt)}
          </span>
        </div>
      </div>
    </form>
  );
}
