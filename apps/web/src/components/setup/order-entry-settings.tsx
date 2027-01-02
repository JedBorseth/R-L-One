import { useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import {
  orderEntrySettingsAtom,
  orderEntrySettingsKey,
  setOrderEntrySettingsMutation,
} from "@/rpc/setup";
import { Setting, useSettingSave } from "./setting-parts";

/** How a new order is filled in. It saves as it is ticked. */
export const OrderEntrySettingsForm = () => (
  <Setting
    atom={orderEntrySettingsAtom}
    failed="The setting couldn't be loaded."
    className="h-6 w-full"
  >
    {(settings) => <Form sendForBoardDecision={settings.sendForBoardDecision} />}
  </Setting>
);

function Form({ sendForBoardDecision }: { readonly sendForBoardDecision: boolean }) {
  const id = useId();
  const canEdit = useAccess().canCall("setOrderEntrySettings");
  const save = useSettingSave(setOrderEntrySettingsMutation, [orderEntrySettingsKey], {
    done: "Order entry setting saved",
    failed: "Couldn't save the setting",
  });
  return (
    <div className="flex items-center gap-2">
      <Checkbox
        id={id}
        checked={sendForBoardDecision}
        disabled={!canEdit || save.busy}
        onCheckedChange={(checked) => save.run({ sendForBoardDecision: checked === true })}
      />
      <Label htmlFor={id} className="font-normal">
        Send new jobs for a board decision
      </Label>
    </div>
  );
}
