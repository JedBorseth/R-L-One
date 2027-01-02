import {
  type CompanySettings,
  MAX_BOARD_OVERAGE_PCT,
  MAX_YIELD_TOLERANCE_PCT,
} from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { NeedsRole } from "@/components/app/needs-role";
import { submits } from "@/components/dialog-parts";
import { useAppForm } from "@/components/form";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { SavedFormGuard, useSavedValues } from "@/components/saved-form";
import { TextareaBox, TextBox } from "@/components/setup/form-parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { changedFields } from "@/lib/changed-fields";
import { describeExit } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { companyKey, companySettingsAtom, updateCompanySettingsMutation } from "@/rpc/invoices";

/** What every invoice, credit note and despatch note prints about RL Packaging itself. */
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

const ADDRESS_LINES = 4;

const valuesOf = (settings: CompanySettings) => ({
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
  revenueTarget: String(settings.revenuePerLabourHourTarget ?? ""),
  overagePct: String(settings.stockBoardOveragePct),
  yieldTolerancePct: String(settings.yieldTolerancePct),
  inkCountDays: String(settings.inkCountDays),
  prepayOrdersDefault: String(settings.prepayOrdersDefault),
});
type CompanyValues = ReturnType<typeof valuesOf>;

/** "5" or "5%" as a number; 0 when left empty. */
const percent = (typed: string) => Number(typed.trim().replace(/%$/, "").trim());
const within = (n: number, min: number, max: number) => n >= min && n <= max;
const isWhole = (n: number, min: number, max: number) => Number.isInteger(n) && within(n, min, max);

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
  if (target !== null && !within(target, 1, 100_000)) {
    return { error: "The revenue target is an amount per labour hour, such as 150." };
  }
  const overagePct = percent(value.overagePct);
  if (!within(overagePct, 0, MAX_BOARD_OVERAGE_PCT)) {
    return {
      error: `The stock board overage is a percentage from 0 to ${MAX_BOARD_OVERAGE_PCT}, such as 5.`,
    };
  }
  const yieldTolerancePct = percent(value.yieldTolerancePct);
  if (!within(yieldTolerancePct, 0, MAX_YIELD_TOLERANCE_PCT)) {
    return {
      error: `The yield tolerance is a percentage from 0 to ${MAX_YIELD_TOLERANCE_PCT}, such as 5.`,
    };
  }
  const inkCountDays = Number(value.inkCountDays.trim());
  if (!isWhole(inkCountDays, 1, 365)) {
    return { error: "Count ink every is a number of days from 1 to 365, such as 30." };
  }
  const prepayOrdersDefault = Number(value.prepayOrdersDefault.trim());
  if (!isWhole(prepayOrdersDefault, 1, 99)) {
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
  const save = useSave(
    updateCompanySettingsMutation,
    [companyKey],
    (exit) => describeExit(exit) ?? "The company details couldn't be saved.",
  );
  const { can, canCall } = useAccess();
  // Accounts changes the tax registrations alone; everything else is an admin's.
  const canEditTax = canCall("updateCompanySettings");
  const canEdit = can("users.manage");
  // The target is a money figure; staff without `prices.view` neither see nor send it.
  const showTarget = can("prices.view");
  const values = useSavedValues(valuesOf(settings));
  const form = useAppForm({
    defaultValues: values.opened,
    onSubmit: async ({ value }) => {
      const checked = companyFields(value, showTarget);
      if ("error" in checked) return save.refuse(checked.error ?? null);
      const before = companyFields(values.opened, showTarget);
      const done = await save.run(changedFields(checked.fields, before.fields ?? {}));
      if (!done) return;
      values.accept(form, valuesOf(done.value));
      toast.success("Company details saved");
    },
  });
  const numberSection = (
    title: string,
    description: string,
    name:
      | "overagePct"
      | "yieldTolerancePct"
      | "inkCountDays"
      | "prepayOrdersDefault"
      | "revenueTarget",
    label: string,
    inputMode: "decimal" | "numeric",
  ) => (
    <Section title={title} description={description}>
      <div className="max-w-xs">
        <TextBox of={form} name={name} label={label} inputMode={inputMode} autoComplete="off" />
      </div>
    </Section>
  );

  return (
    <form onSubmit={submits(() => form.handleSubmit())}>
      <SavedFormGuard form={form} values={values} what="The company details have" />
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
              <TextBox of={form} name="name" label="Company name" />
            </div>
            {values.opened.addressLines.map((_, i) => (
              <div key={i} className="sm:col-span-2">
                <TextBox
                  of={form}
                  name={`addressLines[${i}]`}
                  label={`Address line ${i + 1}`}
                  autoComplete="off"
                />
              </div>
            ))}
            <TextBox of={form} name="city" label="City" />
            <TextBox of={form} name="region" label="Province or state" />
            <TextBox of={form} name="postcode" label="Postal code" />
            <TextBox of={form} name="country" label="Country" />
            <TextBox of={form} name="phone" label="Phone" />
            <TextBox of={form} name="email" label="Email" type="email" />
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
            <TextareaBox
              of={form}
              name="paymentInstructions"
              label="How to pay"
              placeholder="e.g. Cheques payable to RL Packaging, or EFT to account …"
              rows={3}
            />
          </div>
        </Section>

        <Section
          title="Invoices to the United States"
          description="Printed on every invoice whose goods ship to a United States address, with the weight per pallet. The origin is for goods of Canadian origin; goods from elsewhere say their own country. The maker is for goods made here. Left empty, that line isn't printed."
        >
          <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
            <TextBox
              of={form}
              name="usInvoiceOrigin"
              label="Origin"
              placeholder="Product of Canada"
              autoComplete="off"
            />
            <TextBox
              of={form}
              name="usInvoiceMaker"
              label="Maker"
              placeholder="Manufactured by …"
              autoComplete="off"
            />
          </div>
        </Section>

        {numberSection(
          "Issuing stock board",
          "A job cut from stock sheets is issued this many percent more sheets than it needs, rounded up, unless whoever issues it chooses another percent (0 to 10). Board bought for a job gets none. 0 issues exactly what jobs need.",
          "overagePct",
          "Stock board overage (%)",
          "decimal",
        )}
        {numberSection(
          "Checking finished jobs",
          "Booking a job's last to stock, and reconciling it, asks why when its good and scrap are further than this from what the board issued should give (sheets times the number up).",
          "yieldTolerancePct",
          "Yield tolerance (%)",
          "decimal",
        )}
        {numberSection(
          "Counting ink",
          "Ink to order flags an ink whose on hand has not been counted in this many days, so a wrong on hand doesn't give a wrong order.",
          "inkCountDays",
          "Count ink every (days)",
          "numeric",
        )}
        {numberSection(
          "New customers paying first",
          "A customer put on credit status Pro forma pays for this many of its first orders before they ship. Each customer's own number can be changed on its record; changing this one leaves them as they are.",
          "prepayOrdersDefault",
          "First orders paid for before shipping",
          "numeric",
        )}
        {showTarget &&
          numberSection(
            "Morning numbers",
            "The dashboard compares invoiced goods per labour hour booked, month to date, with this target. Leave it empty for no target.",
            "revenueTarget",
            "Revenue per labour hour target ($)",
            "decimal",
          )}
      </fieldset>
      <div className="mt-6 space-y-6">
        <Refusal message={save.error} />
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
