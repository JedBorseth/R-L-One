import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type DeliveryPostCode,
  FREIGHT_METHOD_LABELS,
  type FreightMethod,
  type FreightSettings,
  type PostCodeColour,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { useAppForm, useFormDirty } from "@/components/form";
import { SavedFormGuard, useSavedValues } from "@/components/saved-form";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { changedFields } from "@/lib/changed-fields";
import { describeExit } from "@/lib/errors";
import {
  freightKey,
  saveDeliveryPostCodeMutation,
  unitCodesAtom,
  updateFreightSettingsMutation,
  zoneCodesAtom,
} from "@/rpc/freight";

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

function ErrorLine({ message }: { readonly message: string | null }) {
  return message ? (
    <p role="alert" className="text-destructive text-sm">
      {message}
    </p>
  ) : null;
}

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
    <form
      noValidate
      className="grid max-w-2xl gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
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
      <ErrorLine message={error} />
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

const NONE = "__none";

/** Add a post code, or change one (PCKm020). */
export function PostCodeDialog({
  target,
  prices,
  onOpenChange,
}: {
  /** `new`, or the post code to change; null when closed. */
  readonly target:
    | { readonly kind: "new" }
    | { readonly kind: "edit"; readonly row: DeliveryPostCode }
    | null;
  readonly prices: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {target?.kind === "edit" ? `Post code ${target.row.postcode}` : "New post code"}
          </DialogTitle>
          <DialogDescription>
            Which zone a post code (or every post code starting with it) is in.
          </DialogDescription>
        </DialogHeader>
        {target && (
          <PostCodeForm
            row={target.kind === "edit" ? target.row : null}
            prices={prices}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PostCodeForm({
  row,
  prices,
  onDone,
}: {
  readonly row: DeliveryPostCode | null;
  readonly prices: boolean;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(saveDeliveryPostCodeMutation, { mode: "promiseExit" });
  const zones = AsyncResult.getOrElse(useAtomValue(zoneCodesAtom), () => []);
  const units = AsyncResult.getOrElse(useAtomValue(unitCodesAtom), () => []);
  const [error, setError] = useState<string | null>(null);
  const form = useAppForm({
    defaultValues: {
      postcode: row?.postcode ?? "",
      allCodes: row?.allCodes ?? true,
      zoneCode: row?.zoneCode ?? "",
      price: row?.price ?? undefined,
      priceUnit: row?.priceUnit ?? NONE,
      colour: (row?.colour ?? NONE) as string,
    },
    onSubmit: async ({ value }) => {
      setError(null);
      if (value.postcode.trim() === "") return setError("Enter the post code");
      if (value.zoneCode === "") return setError("Pick the zone");
      const hasPrice = value.price !== undefined && !Number.isNaN(value.price);
      if (prices && hasPrice !== (value.priceUnit !== NONE)) {
        return setError("Give the price with the unit it is per, or neither");
      }
      const fields = {
        allCodes: value.allCodes,
        zoneCode: value.zoneCode,
        ...(prices
          ? {
              price: hasPrice ? value.price! : null,
              priceUnit: value.priceUnit === NONE ? null : value.priceUnit,
            }
          : {}),
        colour: value.colour === NONE ? null : (value.colour as PostCodeColour),
      };
      const exit = await save({
        payload: {
          postcode: value.postcode.trim(),
          ...(row === null ? { create: true, ...fields } : changedFields(fields, row)),
        },
        reactivityKeys: [freightKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Post code ${exit.value.postcode} saved`);
        onDone();
      } else setError(describeExit(exit));
    },
  });
  useDirtyDialog(useFormDirty(form));
  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.AppField name="postcode">
        {(f) => (
          <f.TextField label="Post code" placeholder="V5A or V5A 1A1" disabled={row !== null} />
        )}
      </form.AppField>
      <form.AppField name="allCodes">
        {(f) => (
          <f.CheckboxField
            label="Every post code starting with it"
            description="Leave unticked to cover this one post code only."
          />
        )}
      </form.AppField>
      <form.AppField name="zoneCode">
        {(f) => (
          <f.SelectField
            label="Zone"
            placeholder="Pick a zone"
            options={zones
              .filter((z) => z.active || z.code === row?.zoneCode)
              .map((z) => ({ value: z.code, label: `${z.code} · ${z.description}` }))}
          />
        )}
      </form.AppField>
      {prices && (
        <div className="grid gap-4 sm:grid-cols-2">
          <form.AppField name="price">
            {(f) => (
              <f.NumberField label="Own price" placeholder="The zone's" min={0} step="0.01" />
            )}
          </form.AppField>
          <form.AppField name="priceUnit">
            {(f) => (
              <f.SelectField
                label="Per"
                options={[
                  { value: NONE, label: "—" },
                  ...units
                    .filter((u) => u.active || u.code === row?.priceUnit)
                    .map((u) => ({ value: u.code, label: `${u.code} · ${u.description}` })),
                ]}
              />
            )}
          </form.AppField>
        </div>
      )}
      <form.AppField name="colour">
        {(f) => (
          <f.SelectField
            label="Colour on the schedules"
            options={[
              { value: NONE, label: "None" },
              ...(Object.keys(POST_CODE_COLOURS) as Array<PostCodeColour>).map((c) => ({
                value: c,
                label: POST_CODE_COLOURS[c],
              })),
            ]}
          />
        )}
      </form.AppField>
      <ErrorLine message={error} />
      <DialogFooter>
        <form.AppForm>
          <form.SubmitButton>Save post code</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
