import type { KitProgress } from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogHead, dialogWhen, submits } from "@/components/dialog-parts";
import { useAppForm } from "@/components/form";
import { JobCounts } from "@/components/production/job-dialog";
import { PalletQuantities, usePalletSplit } from "@/components/production/pallet-quantities";
import { describeFailure } from "@/components/production/status";
import { Refusal } from "@/components/refusal";
import { formatInteger } from "@/lib/format";
import { useLoaded } from "@/lib/use-loaded";
import { useSave } from "@/lib/use-save";
import { assembleKitsAtom, kitsKey } from "@/rpc/kits";
import { operatorsAtom, productionKey } from "@/rpc/production";

const AssembleForm = Schema.Struct({
  quantity: Schema.Number.annotate({ message: "Enter the kits assembled" }).check(
    Schema.isGreaterThan(0, { message: "Enter a quantity above 0" }),
  ),
  crewLeadCode: Schema.String.check(Schema.isMinLength(1, { message: "Choose the crew lead" })),
  crewSize: Schema.Number.annotate({ message: "Enter the people on the crew" }).check(
    Schema.isInt({ message: "Whole people only" }),
    Schema.isBetween({ minimum: 1, maximum: 100 }, { message: "Between 1 and 100 people" }),
  ),
  notes: Schema.String,
});

/**
 * "Assemble kits": the crew's kits done. Issues the components held for the kit, books the
 * assembly steps as a crew under its lead (no hours per operator) and puts the kits into stock.
 */
export const AssembleKitsDialog = dialogWhen("sm:max-w-[480px]", AssembleFields);

function AssembleFields({
  kit,
  onDone,
}: {
  readonly kit: KitProgress;
  readonly onDone: () => void;
}) {
  const save = useSave(assembleKitsAtom, [productionKey, kitsKey], describeFailure);
  const operators = useLoaded(operatorsAtom) ?? [];
  // One key per dialog: a double submit or a retry after a timeout assembles once.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const form = useAppForm({
    defaultValues: {
      quantity: kit.readyQty > 0 ? kit.readyQty : undefined,
      crewLeadCode: "",
      crewSize: undefined as number | undefined,
      notes: "",
    },
    validators: { onChange: Schema.toStandardSchemaV1(AssembleForm) },
    onSubmit: async ({ value }) => {
      const quantity = value.quantity ?? 0;
      if (!split.valid) {
        return save.refuse(split.problem ?? "Enter what is on each pallet.");
      }
      const pallets = split.quantities.map((q) => ({
        quantity: q,
        ...(kit.palletTypeCode ? { palletTypeCode: kit.palletTypeCode } : {}),
      }));
      const saved = await save.run({
        woNo: kit.woNo,
        quantity,
        crewLeadCode: value.crewLeadCode,
        crewSize: value.crewSize ?? 1,
        pallets,
        idempotencyKey,
        ...(value.notes.trim() ? { notes: value.notes.trim() } : {}),
      });
      if (!saved) return;
      toast.success(`Assembled ${formatInteger(quantity)} kits`, {
        description: `Job ${kit.woNo} · ${pallets.length} ${pallets.length === 1 ? "pallet" : "pallets"} into stock for the order`,
      });
      onDone();
    },
  });
  // Full pallets and a part one for the rest, until someone types their own.
  const quantity = useStore(form.store, (state) => state.values.quantity) ?? 0;
  const split = usePalletSplit(quantity, kit.palletQty);

  return (
    <form onSubmit={submits(() => form.handleSubmit())} className="grid gap-5">
      <DialogHead title="Assemble kits">
        Job {kit.woNo} · {kit.partNo}. The components go into the kits and the kits into stock.
      </DialogHead>

      <JobCounts
        counts={[
          [kit.readyQty, "ready from components on hand"],
          [kit.assembledQty, `of ${formatInteger(kit.quantity)} assembled`],
          ...(kit.palletQty > 0 ? [[kit.palletQty, "a pallet"] as const] : []),
        ]}
      />

      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-4">
          <form.AppField name="quantity">
            {(f) => <f.NumberField label="Kits" min={1} step="1" autoFocus />}
          </form.AppField>
          <form.AppField name="crewSize">
            {(f) => <f.NumberField label="Crew" min={1} step="1" description="With the lead." />}
          </form.AppField>
        </div>
        {quantity > 0 && <PalletQuantities split={split} />}
        <form.AppField name="crewLeadCode">
          {(f) => (
            <f.SelectField
              label="Crew lead"
              placeholder="Who led the crew"
              options={operators.map((o) => ({ value: o.code, label: o.description || o.code }))}
            />
          )}
        </form.AppField>
        <form.AppField name="notes">
          {(f) => <f.TextareaField label="Notes" rows={2} placeholder="Optional" />}
        </form.AppField>
      </div>

      <Refusal message={save.error} />

      <DialogButtons onCancel={onDone}>
        <form.AppForm>
          <form.SubmitButton>Assemble</form.SubmitButton>
        </form.AppForm>
      </DialogButtons>
    </form>
  );
}
