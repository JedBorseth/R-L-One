import { MAX_TOOLING_MONTHS, type ToolingSettings } from "@rl-one/domain";
import { useId, useState } from "react";
import { toast } from "sonner";
import { submits } from "@/components/dialog-parts";
import { useAccess } from "@/lib/access";
import { setToolingSettingsAtom, toolingSettingsAtom, toolingSettingsKey } from "@/rpc/tooling";
import { Setting, SettingButton, useSettingSave } from "./setting-parts";
import { LabelledInput } from "./setup-parts";

/** How long a die or plate is kept after it last ran: what the disposal list lists. */
export const ToolingKeepTimeForm = () => (
  <Setting atom={toolingSettingsAtom} failed="The setting couldn't be loaded.">
    {(settings) => <Form settings={settings} />}
  </Setting>
);

function Form({ settings }: { readonly settings: ToolingSettings }) {
  const id = useId();
  const canEdit = useAccess().canCall("setToolingSettings");
  const save = useSettingSave(setToolingSettingsAtom, [toolingSettingsKey], {
    done: "Keep time saved",
    failed: "Couldn't save the keep time",
  });
  const [typed, setTyped] = useState(String(settings.keepMonths));
  const keepMonths = Number(typed);
  const submit = () =>
    !Number.isInteger(keepMonths) || keepMonths < 1 || keepMonths > MAX_TOOLING_MONTHS
      ? toast.error(`Enter whole months from 1 to ${MAX_TOOLING_MONTHS}`)
      : save.run({ keepMonths });
  return (
    <form
      noValidate
      aria-label="Keeping dies and plates"
      className="flex flex-wrap items-end gap-4"
      onSubmit={submits(submit)}
    >
      <LabelledInput
        tight
        id={id}
        label="Keep after last run (months)"
        className="w-48"
        inputMode="numeric"
        disabled={!canEdit}
        value={typed}
        onValue={setTyped}
      />
      {canEdit && (
        <SettingButton busy={save.busy} disabled={keepMonths === settings.keepMonths}>
          Save keep time
        </SettingButton>
      )}
    </form>
  );
}
