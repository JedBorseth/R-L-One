import { useAtomValue } from "@effect/atom-react";
import { type DeliveryPostCode, type PostCodeColour, unitChoice, unitsOnce } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { DialogHead, submits } from "@/components/dialog-parts";
import { useAppForm, useFormDirty } from "@/components/form";
import { Refusal } from "@/components/refusal";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { changedFields } from "@/lib/changed-fields";
import { useSave } from "@/lib/use-save";
import {
  freightKey,
  saveDeliveryPostCodeMutation,
  unitCodesAtom,
  zoneCodesAtom,
} from "@/rpc/freight";
import { POST_CODE_COLOURS } from "./freight-setup";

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
        <DialogHead
          title={target?.kind === "edit" ? `Post code ${target.row.postcode}` : "New post code"}
        >
          Which zone a post code (or every post code starting with it) is in.
        </DialogHead>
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
  const { run, error, refuse } = useSave(saveDeliveryPostCodeMutation, [freightKey]);
  const zones = AsyncResult.getOrElse(useAtomValue(zoneCodesAtom), () => []);
  const units = AsyncResult.getOrElse(useAtomValue(unitCodesAtom), () => []);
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
      if (value.postcode.trim() === "") return refuse("Enter the post code");
      if (value.zoneCode === "") return refuse("Pick the zone");
      const hasPrice = value.price !== undefined && !Number.isNaN(value.price);
      if (prices && hasPrice !== (value.priceUnit !== NONE)) {
        return refuse("Give the price with the unit it is per, or neither");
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
      const saved = await run({
        postcode: value.postcode.trim(),
        ...(row === null ? { create: true, ...fields } : changedFields(fields, row)),
      });
      if (!saved) return;
      toast.success(`Post code ${saved.value.postcode} saved`);
      onDone();
    },
  });
  useDirtyDialog(useFormDirty(form));
  return (
    <form noValidate className="grid gap-4" onSubmit={submits(() => form.handleSubmit())}>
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
                  ...unitsOnce(units, row?.priceUnit)
                    .filter((u) => u.active || u.code === row?.priceUnit)
                    .map((u) => ({ value: u.code, label: unitChoice(u) })),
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
              ...Object.entries(POST_CODE_COLOURS).map(([value, label]) => ({ value, label })),
            ]}
          />
        )}
      </form.AppField>
      <Refusal message={error} plain />
      <DialogFooter>
        <form.AppForm>
          <form.SubmitButton>Save post code</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
