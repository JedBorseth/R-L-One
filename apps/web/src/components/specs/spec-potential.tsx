import type { SpecDetail } from "@rl-one/domain";
import { useId, useState } from "react";
import { toast } from "sonner";
import { submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Input } from "@/components/ui/input";
import { formatMoney } from "@/lib/format";
import { startHere } from "@/lib/long-form";
import { inToast } from "@/lib/toast-refusal";
import { useSave } from "@/lib/use-save";
import { crmTasksKey, customerKeys } from "@/rpc/customers";
import { setSpecPotentialValueMutation, specsKey } from "@/rpc/specs";
import { OwnPanel, OwnPanelButtons } from "./spec-own-panel";

/** What the item's business is estimated to be worth a year (go-live questionnaire S4). */
export function SpecPotentialValue({
  spec,
  canEdit,
}: {
  readonly spec: SpecDetail;
  readonly canEdit: boolean;
}) {
  const { run, busy } = useSave(
    setSpecPotentialValueMutation,
    [specsKey, customerKeys(spec.customerCode).record, crmTasksKey],
    inToast("Couldn't save the potential value"),
  );
  /** As typed; null while it is not being changed. */
  const [value, setValue] = useState<string | null>(null);
  const inputId = useId();

  const submit = async (typed: string) => {
    const trimmed = typed.replace(/[$,\s]/g, "");
    const potentialValue = trimmed === "" ? null : Number(trimmed);
    if (potentialValue !== null && (!Number.isFinite(potentialValue) || potentialValue < 0)) {
      return toast.error("Enter a value of 0 or more, or leave it empty");
    }
    if (!(await run({ specNo: spec.specNo, potentialValue }))) return;
    toast.success(`Potential value saved for item ${spec.specNo}`);
    setValue(null);
  };

  return (
    <OwnPanel
      title="Potential value"
      description="Estimated value of this item's business a year"
      edit="Edit potential value"
      onEdit={canEdit && (() => setValue(String(spec.potentialValue ?? "")))}
      form={
        value !== null && (
          <form ref={startHere} className="grid gap-3" onSubmit={submits(() => submit(value))}>
            <Labelled tight id={inputId} label="Potential value a year (CAD)">
              <Input
                id={inputId}
                inputMode="decimal"
                autoFocus
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder="Leave empty if unknown"
              />
            </Labelled>
            <OwnPanelButtons busy={busy} onCancel={() => setValue(null)} />
          </form>
        )
      }
    >
      <p className="text-2xl font-semibold tabular" data-testid="spec-potential-value">
        {spec.potentialValue === null ? (
          <span className="text-muted-foreground text-sm font-normal">Not estimated</span>
        ) : (
          formatMoney(spec.potentialValue)
        )}
      </p>
    </OwnPanel>
  );
}
