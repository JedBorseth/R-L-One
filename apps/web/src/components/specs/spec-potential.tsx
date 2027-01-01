import { useAtomSet } from "@effect/atom-react";
import type { SpecDetail } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { PencilIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { describeExit } from "@/lib/errors";
import { formatMoney } from "@/lib/format";
import { startHere } from "@/lib/long-form";
import { crmTasksKey, customerKeys } from "@/rpc/customers";
import { setSpecPotentialValueMutation, specsKey } from "@/rpc/specs";

/**
 * The spec's potential value: what its business is estimated to be worth a year (go-live
 * questionnaire S4). It belongs to the spec, so every version shows the same figure.
 */
export function SpecPotentialValue({
  spec,
  canEdit,
}: {
  readonly spec: SpecDetail;
  /** The user may set it (`setSpecPotentialValue`). */
  readonly canEdit: boolean;
}) {
  const save = useAtomSet(setSpecPotentialValueMutation, { mode: "promiseExit" });
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [pending, setPending] = useState(false);
  const inputId = useId();

  const start = () => {
    setValue(spec.potentialValue === null ? "" : String(spec.potentialValue));
    setEditing(true);
  };

  const submit = async () => {
    const trimmed = value.replace(/[$,\s]/g, "");
    const potentialValue = trimmed === "" ? null : Number(trimmed);
    if (potentialValue !== null && (!Number.isFinite(potentialValue) || potentialValue < 0)) {
      toast.error("Enter a value of 0 or more, or leave it empty");
      return;
    }
    setPending(true);
    const exit = await save({
      payload: { specNo: spec.specNo, potentialValue },
      reactivityKeys: [specsKey, customerKeys(spec.customerCode).record, crmTasksKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Potential value saved for item ${spec.specNo}`);
      setEditing(false);
      return;
    }
    toast.error("Couldn't save the potential value", {
      description: describeExit(exit) ?? undefined,
    });
  };

  return (
    <Panel
      title="Potential value"
      description="Estimated value of this item's business a year"
      action={
        canEdit &&
        !editing && (
          <Button size="sm" variant="ghost" onClick={start} aria-label="Edit potential value">
            <PencilIcon />
            Edit
          </Button>
        )
      }
    >
      {editing ? (
        <form
          ref={startHere}
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor={inputId}>Potential value a year (CAD)</Label>
            <Input
              id={inputId}
              inputMode="decimal"
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="Leave empty if unknown"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setEditing(false)}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-2xl font-semibold tabular" data-testid="spec-potential-value">
          {spec.potentialValue === null ? (
            <span className="text-muted-foreground text-sm font-normal">Not estimated</span>
          ) : (
            formatMoney(spec.potentialValue)
          )}
        </p>
      )}
    </Panel>
  );
}
