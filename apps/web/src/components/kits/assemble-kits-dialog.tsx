import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { KitProgress } from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { useAppForm } from "@/components/form";
import { PalletQuantities, usePalletSplit } from "@/components/production/pallet-quantities";
import { describeFailure } from "@/components/production/status";
import { Refusal } from "@/components/refusal";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { formatInteger } from "@/lib/format";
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

interface AssembleValues {
  quantity: number | undefined;
  crewLeadCode: string;
  crewSize: number | undefined;
  notes: string;
}

/**
 * "Assemble kits": the crew's kits done. Issues the components held for the kit, books the
 * assembly steps as a crew under its lead (no hours per operator) and puts the kits into stock.
 */
export function AssembleKitsDialog({
  kit,
  open,
  onOpenChange,
}: {
  readonly kit: KitProgress;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        {open && <AssembleFields kit={kit} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function AssembleFields({
  kit,
  onDone,
}: {
  readonly kit: KitProgress;
  readonly onDone: () => void;
}) {
  const assemble = useAtomSet(assembleKitsAtom, { mode: "promiseExit" });
  const operators = AsyncResult.getOrElse(useAtomValue(operatorsAtom), () => []);
  const [serverError, setServerError] = useState<string | null>(null);
  // One key per dialog: a double submit or a retry after a timeout assembles once.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const defaultValues: AssembleValues = {
    quantity: kit.readyQty > 0 ? kit.readyQty : undefined,
    crewLeadCode: "",
    crewSize: undefined,
    notes: "",
  };
  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(AssembleForm) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const quantity = value.quantity ?? 0;
      if (!split.valid) {
        setServerError(split.problem ?? "Enter what is on each pallet.");
        return;
      }
      const pallets = split.quantities.map((q) => ({
        quantity: q,
        ...(kit.palletTypeCode ? { palletTypeCode: kit.palletTypeCode } : {}),
      }));
      const exit = await assemble({
        payload: {
          woNo: kit.woNo,
          quantity,
          crewLeadCode: value.crewLeadCode,
          crewSize: value.crewSize ?? 1,
          pallets,
          idempotencyKey,
          ...(value.notes.trim() ? { notes: value.notes.trim() } : {}),
        },
        reactivityKeys: [productionKey, kitsKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Assembled ${formatInteger(quantity)} kits`, {
          description: `Job ${kit.woNo} · ${pallets.length} ${pallets.length === 1 ? "pallet" : "pallets"} into stock for the order`,
        });
        onDone();
      } else {
        setServerError(describeFailure(exit));
      }
    },
  });
  // Full pallets of the spec's pallet quantity and a part pallet for the rest, until someone
  // types their own (gap 5.6): 1,000 at 300 a pallet is 300, 300, 300 and 100.
  const quantity = useStore(form.store, (state) => state.values.quantity) ?? 0;
  const split = usePalletSplit(quantity, kit.palletQty);

  return (
    <form onSubmit={submits(() => form.handleSubmit())} className="grid gap-5">
      <DialogHead title="Assemble kits">
        Job {kit.woNo} · {kit.partNo}. The components go into the kits and the kits into stock.
      </DialogHead>

      <div className="bg-muted/60 text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 rounded-lg px-3 py-2 text-xs">
        <span>
          <span className="text-foreground font-medium tabular">{formatInteger(kit.readyQty)}</span>{" "}
          ready from components on hand
        </span>
        <span>
          <span className="text-foreground font-medium tabular">
            {formatInteger(kit.assembledQty)}
          </span>{" "}
          of {formatInteger(kit.quantity)} assembled
        </span>
        {kit.palletQty > 0 && (
          <span>
            <span className="text-foreground font-medium tabular">
              {formatInteger(kit.palletQty)}
            </span>{" "}
            a pallet
          </span>
        )}
      </div>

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

      <Refusal message={serverError} />

      <DialogButtons onCancel={onDone}>
        <form.AppForm>
          <form.SubmitButton>Assemble</form.SubmitButton>
        </form.AppForm>
      </DialogButtons>
    </form>
  );
}
