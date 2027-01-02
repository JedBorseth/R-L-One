import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type DeliveryPostCode, type PostCodeColour, unitChoice, unitsOnce } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { DialogHead, submits } from "@/components/dialog-parts";
import { useAppForm, useFormDirty } from "@/components/form";
import { Refusal } from "@/components/refusal";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { changedFields } from "@/lib/changed-fields";
import { describeExit } from "@/lib/errors";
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
              ...(Object.keys(POST_CODE_COLOURS) as Array<PostCodeColour>).map((c) => ({
                value: c,
                label: POST_CODE_COLOURS[c],
              })),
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
