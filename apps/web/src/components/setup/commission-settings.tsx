import type { CommissionSettings } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useId, useState } from "react";
import { submits } from "@/components/dialog-parts";
import { useAccess } from "@/lib/access";
import {
  commissionSettingsAtom,
  commissionSettingsKey,
  setCommissionSettingsMutation,
} from "@/rpc/finance";
import { Setting, SettingButton, useSettingSave } from "./setting-parts";
import { LabelledInput } from "./setup-parts";

/** The words that leave a charge out of the commission base on Sales by rep. */
export const CommissionSettingsForm = () => (
  <Setting atom={commissionSettingsAtom} failed="The words couldn't be loaded.">
    {(settings) => <Form settings={settings} />}
  </Setting>
);

const wordsOf = (text: string) =>
  text
    .split(",")
    .map((word) => word.trim())
    .filter((word) => word !== "");

function Form({ settings }: { readonly settings: CommissionSettings }) {
  const id = useId();
  const canEdit = useAccess().canCall("setCommissionSettings");
  const save = useSettingSave(setCommissionSettingsMutation, [commissionSettingsKey], {
    done: "Commission words saved",
    failed: "Couldn't save the words",
  });
  const saved = settings.excludedWords.join(", ");
  const [text, setText] = useState(saved);
  const submit = async () => {
    const exit = await save.run({ excludedWords: wordsOf(text) });
    if (Exit.isSuccess(exit)) setText(exit.value.excludedWords.join(", "));
  };
  return (
    <form
      aria-label="Commission"
      className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end"
      onSubmit={submits(submit)}
    >
      <LabelledInput
        tight
        id={id}
        label="Charges that earn no commission"
        disabled={!canEdit}
        value={text}
        onValue={setText}
      />
      {canEdit && (
        <div>
          <SettingButton busy={save.busy} disabled={text === saved}>
            Save words
          </SettingButton>
        </div>
      )}
    </form>
  );
}
