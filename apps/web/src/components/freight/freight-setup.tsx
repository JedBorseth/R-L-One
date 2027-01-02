import { useAtomSet } from "@effect/atom-react";
import {
  FREIGHT_METHOD_LABELS,
  type FreightMethod,
  type FreightSettings,
  type PostCodeColour,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useState } from "react";
import { toast } from "sonner";
import { submits } from "@/components/dialog-parts";
import { useAppForm } from "@/components/form";
import { Refusal } from "@/components/refusal";
import { SavedFormGuard, useSavedValues } from "@/components/saved-form";
import { changedFields } from "@/lib/changed-fields";
import { describeExit } from "@/lib/errors";
import { freightKey, updateFreightSettingsMutation } from "@/rpc/freight";

export const POST_CODE_COLOURS: Record<PostCodeColour, string> = {
  orange: "Orange",
  pink: "Pink",
  yellow: "Yellow",
  green: "Green",
  purple: "Purple",
  red: "Red",
  blue: "Blue",
};

const METHOD_HINTS: Record<FreightMethod, string> = {
  none: "Nothing is added to any shipment or invoice. Staff can still type a freight line on a shipment.",
  delivery_code:
    "The price of the delivery code on the delivery address (else the account), per the unit it is priced in.",
  zone: "The price of the zone the delivery post code is in (below), else the address's own zone. A post code with its own price uses that.",
  default_cost:
    "The pallets on the shipment times the default delivery cost below: double wall when any item is double or triple wall.",
  rate_card:
    "The rate card below: the zone of the delivery post code, else its city, else the address's own zone, at the standard rate for the pallets on the shipment.",
};

interface SettingsValues {
  method: string;
  singleWallCost: number | undefined;
  doubleWallCost: number | undefined;
  singleWallQty: number | undefined;
  doubleWallQty: number | undefined;
  palletLengthIn: number | undefined;
  palletWidthIn: number | undefined;
  fuelPct: number | undefined;
}

const settingsValues = (settings: FreightSettings): SettingsValues => ({
  method: settings.method,
  singleWallCost: settings.singleWallCost ?? undefined,
  doubleWallCost: settings.doubleWallCost ?? undefined,
  singleWallQty: settings.singleWallQty,
  doubleWallQty: settings.doubleWallQty,
  palletLengthIn: settings.palletLengthIn,
  palletWidthIn: settings.palletWidthIn,
  fuelPct: settings.fuelPct,
});

/** Without `prices` the costs are hidden, and never sent. */
const settingsFields = (value: SettingsValues, prices: boolean) => ({
  method: value.method as FreightMethod,
  ...(prices
    ? {
        singleWallCost: Math.max(0, value.singleWallCost ?? 0),
        doubleWallCost: Math.max(0, value.doubleWallCost ?? 0),
      }
    : {}),
  singleWallQty: Math.max(0, Math.round(value.singleWallQty ?? 0)),
  doubleWallQty: Math.max(0, Math.round(value.doubleWallQty ?? 0)),
  palletLengthIn: Math.max(0, value.palletLengthIn ?? 0),
  palletWidthIn: Math.max(0, value.palletWidthIn ?? 0),
  fuelPct: Math.min(100, Math.max(0, value.fuelPct ?? 0)),
});

/**
 * The freight method (one setting, "No automatic freight" until the owner picks) and the
 * default delivery costs (PCKm019).
 */
export function FreightSettingsForm({
  settings,
  canEdit,
  prices,
}: {
  readonly settings: FreightSettings;
  readonly canEdit: boolean;
  readonly prices: boolean;
}) {
  const update = useAtomSet(updateFreightSettingsMutation, { mode: "promiseExit" });
  const [error, setError] = useState<string | null>(null);
  const values = useSavedValues(settingsValues(settings));
  const form = useAppForm({
    defaultValues: values.opened,
    onSubmit: async ({ value }) => {
      setError(null);
      const exit = await update({
        payload: changedFields(
          settingsFields(value, prices),
          settingsFields(values.opened, prices),
        ),
        reactivityKeys: [freightKey],
      });
      if (Exit.isSuccess(exit)) {
        values.accept(form, settingsValues(exit.value));
        toast.success("Freight settings saved");
      } else setError(describeExit(exit));
    },
  });
  return (
    <form noValidate className="grid max-w-2xl gap-4" onSubmit={submits(() => form.handleSubmit())}>
      <SavedFormGuard form={form} values={values} what="The freight settings have" />
      <fieldset disabled={!canEdit} className="grid gap-4">
        <form.AppField name="method">
          {(f) => (
            <f.SelectField
              label="How freight is worked out"
              options={(Object.keys(FREIGHT_METHOD_LABELS) as Array<FreightMethod>).map((m) => ({
                value: m,
                label: FREIGHT_METHOD_LABELS[m],
              }))}
              description={METHOD_HINTS[f.state.value as FreightMethod]}
            />
          )}
        </form.AppField>
        <p className="text-muted-foreground text-sm">
          Freight is only added for accounts that tick Apply Delivery Charge. The shipper sees it on
          the shipment and can change or remove it until the invoice is issued.
        </p>
        <form.AppField name="fuelPct">
          {(f) => (
            <f.NumberField
              label="Fuel on the rate card (%)"
              className="max-w-xs"
              min={0}
              max={100}
              step="0.1"
              description="Added to every zone rate below, wherever freight is worked out from it."
            />
          )}
        </form.AppField>
        <fieldset className="grid gap-4 rounded-lg border px-4 py-3">
          <legend className="text-muted-foreground px-1 text-xs">Default delivery costs</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            {prices && (
              <>
                <form.AppField name="singleWallCost">
                  {(f) => <f.NumberField label="Single wall pallet cost" min={0} step="0.01" />}
                </form.AppField>
                <form.AppField name="doubleWallCost">
                  {(f) => <f.NumberField label="Double wall pallet cost" min={0} step="0.01" />}
                </form.AppField>
              </>
            )}
            <form.AppField name="singleWallQty">
              {(f) => <f.NumberField label="Single wall pallet quantity" min={0} step="1" />}
            </form.AppField>
            <form.AppField name="doubleWallQty">
              {(f) => <f.NumberField label="Double wall pallet quantity" min={0} step="1" />}
            </form.AppField>
            <form.AppField name="palletLengthIn">
              {(f) => <f.NumberField reads="size" label="Pallet length (in)" min={0} step="1" />}
            </form.AppField>
            <form.AppField name="palletWidthIn">
              {(f) => <f.NumberField reads="size" label="Pallet width (in)" min={0} step="1" />}
            </form.AppField>
          </div>
        </fieldset>
      </fieldset>
      <Refusal message={error} plain />
      {canEdit && (
        <div>
          <form.AppForm>
            <form.SubmitButton>Save freight settings</form.SubmitButton>
          </form.AppForm>
        </div>
      )}
    </form>
  );
}
