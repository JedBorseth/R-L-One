import { useAtomSet } from "@effect/atom-react";
import type { TransportSettings } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { toast } from "sonner";
import {
  LocationField,
  LocationText,
  locationOf,
  locationText,
} from "@/components/delivery/location-field";
import { submits } from "@/components/dialog-parts";
import { useAppForm } from "@/components/form";
import { Refusal } from "@/components/refusal";
import { SavedFormGuard, useSavedValues } from "@/components/saved-form";
import { changedFields } from "@/lib/changed-fields";
import { describeExit } from "@/lib/errors";
import { transportKey, updateTransportSettingsMutation } from "@/rpc/transport";

const range = (min: number, max: number, message: string) =>
  Schema.UndefinedOr(Schema.Number).check(
    Schema.makeFilter((n) => (n !== undefined && n >= min && n <= max ? undefined : message)),
  );

const SettingsForm = Schema.Struct({
  plant: LocationText,
  departAt: Schema.String.check(
    Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/, { message: "A time like 07:30" }),
  ),
  averageKmh: range(5, 120, "Between 5 and 120 km/h"),
  roadFactor: range(1, 3, "Between 1 and 3"),
  stopMinutes: range(0, 240, "0 to 240 minutes"),
  reloadMinutes: range(0, 240, "0 to 240 minutes"),
  dayEndsAt: Schema.String.check(
    Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/, { message: "A time like 17:00" }),
  ),
});

interface SettingsValues {
  plant: string;
  departAt: string;
  averageKmh: number | undefined;
  roadFactor: number | undefined;
  stopMinutes: number | undefined;
  reloadMinutes: number | undefined;
  dayEndsAt: string;
}

const settingsValues = (settings: TransportSettings): SettingsValues => ({
  plant: locationText(settings.plantLocation),
  departAt: settings.departAt,
  averageKmh: settings.averageKmh,
  roadFactor: settings.roadFactor,
  stopMinutes: settings.stopMinutes,
  reloadMinutes: settings.reloadMinutes,
  dayEndsAt: settings.dayEndsAt,
});

const settingsFields = (value: SettingsValues) => ({
  plantLocation: locationOf(value.plant),
  departAt: value.departAt,
  averageKmh: value.averageKmh ?? 50,
  roadFactor: value.roadFactor ?? 1.3,
  stopMinutes: Math.round(value.stopMinutes ?? 20),
  reloadMinutes: Math.round(value.reloadMinutes ?? 20),
  dayEndsAt: value.dayEndsAt,
});

/** Where trips start and how they are timed, edited in place on Setup > Transport. */
export function TransportSettingsForm({
  settings,
  canEdit,
}: {
  readonly settings: TransportSettings;
  readonly canEdit: boolean;
}) {
  const update = useAtomSet(updateTransportSettingsMutation, { mode: "promiseExit" });
  const [error, setError] = useState<string | null>(null);
  const values = useSavedValues(settingsValues(settings));
  const form = useAppForm({
    defaultValues: values.opened,
    validators: { onChange: Schema.toStandardSchemaV1(SettingsForm) },
    onSubmit: async ({ value }) => {
      setError(null);
      const exit = await update({
        payload: changedFields(settingsFields(value), settingsFields(values.opened)),
        reactivityKeys: [transportKey],
      });
      if (Exit.isSuccess(exit)) {
        values.accept(form, settingsValues(exit.value));
        toast.success("Trip settings saved");
      } else setError(describeExit(exit));
    },
  });
  return (
    <form noValidate className="grid max-w-2xl gap-4" onSubmit={submits(() => form.handleSubmit())}>
      <SavedFormGuard form={form} values={values} what="The trip settings have" />
      <fieldset disabled={!canEdit} className="grid gap-4">
        <form.AppField name="plant">
          {() => <LocationField label="The plant on the map" />}
        </form.AppField>
        <div className="grid gap-4 sm:grid-cols-3">
          <form.AppField name="departAt">
            {(f) => <f.TextField label="First trip leaves" type="time" />}
          </form.AppField>
          <form.AppField name="dayEndsAt">
            {(f) => (
              <f.TextField
                label="Trucks back by"
                type="time"
                description="A trip past this is warned of"
              />
            )}
          </form.AppField>
          <form.AppField name="stopMinutes">
            {(f) => <f.NumberField label="Minutes at each stop" min={0} step="1" />}
          </form.AppField>
          <form.AppField name="reloadMinutes">
            {(f) => <f.NumberField label="Minutes to reload" min={0} step="1" />}
          </form.AppField>
          <form.AppField name="averageKmh">
            {(f) => <f.NumberField label="Average speed (km/h)" min={5} step="1" />}
          </form.AppField>
          <form.AppField name="roadFactor">
            {(f) => (
              <f.NumberField
                label="Road factor"
                min={1}
                step="0.05"
                description="Road km per straight-line km"
              />
            )}
          </form.AppField>
        </div>
      </fieldset>
      <p className="text-muted-foreground text-sm">
        Drive times are estimates from straight-line distance. Google Maps gives the driver the real
        route and traffic.
      </p>
      <Refusal message={error} plain />
      {canEdit && (
        <div>
          <form.AppForm>
            <form.SubmitButton>Save trip settings</form.SubmitButton>
          </form.AppForm>
        </div>
      )}
    </form>
  );
}
