import type { Tooling } from "@rl-one/domain";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogHead, dialogAbout, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { Textarea } from "@/components/ui/textarea";
import { type Save, useSave } from "@/lib/use-save";
import { flagToolingRepairAtom, markToolingRepairedAtom, toolingKey } from "@/rpc/tooling";
import { type RepairTarget, toolName } from "./tooling-repair";

/** `onSave` is given the note trimmed. */
export function NoteForm({
  title,
  about,
  id,
  label,
  placeholder,
  maxLength,
  start = "",
  button,
  destructive = false,
  save,
  onSave,
  onCancel,
}: {
  readonly title: ReactNode;
  readonly about: ReactNode;
  readonly id: string;
  readonly label: string;
  readonly placeholder: string;
  readonly maxLength?: number;
  readonly start?: string | undefined;
  readonly button: ReactNode;
  readonly destructive?: boolean;
  readonly save: Pick<Save<never, unknown>, "busy" | "error">;
  readonly onSave: (note: string) => unknown;
  readonly onCancel: () => void;
}) {
  const [note, setNote] = useState(start);
  return (
    <form onSubmit={submits(() => onSave(note.trim()))} className="grid gap-5">
      <DialogHead title={title}>{about}</DialogHead>
      <Labelled id={id} label={label}>
        <Textarea
          id={id}
          rows={2}
          maxLength={maxLength}
          value={note}
          placeholder={placeholder}
          onChange={(e) => setNote(e.target.value)}
        />
      </Labelled>
      <Refusal message={save.error} />
      <DialogButtons
        onCancel={onCancel}
        save={button}
        destructive={destructive}
        disabled={save.busy}
      />
    </form>
  );
}

export const FlagRepairDialog = dialogAbout("tool", "sm:max-w-[440px]", FlagBody);

function FlagBody({ tool, onDone }: { readonly tool: Tooling; readonly onDone: () => void }) {
  const save = useSave(flagToolingRepairAtom, [toolingKey]);
  const flag = async (note: string) => {
    if (note === "") return save.refuse("Say what needs repairing.");
    if (!(await save.run({ id: tool.id, note }))) return;
    toast.success(`${tool.number} flagged as needing repair`, {
      description: "Orders and jobs that use it now warn about it.",
    });
    onDone();
  };
  return (
    <NoteForm
      title={`${toolName(tool)} needs repair`}
      about="Every open order and job whose item uses it shows a warning, and it goes on Tooling to order and the dashboard, until it is marked repaired."
      id="repair-note"
      label="What needs repairing"
      placeholder="e.g. Rule broken on the back panel"
      maxLength={500}
      start={tool.repair?.note}
      button={tool.repair ? "Save" : "Flag for repair"}
      save={save}
      onSave={flag}
      onCancel={onDone}
    />
  );
}

export const RepairedDialog = dialogAbout("tool", "sm:max-w-[440px]", RepairedBody);

function RepairedBody({
  tool,
  onDone,
}: {
  readonly tool: RepairTarget;
  readonly onDone: () => void;
}) {
  const save = useSave(markToolingRepairedAtom, [toolingKey]);
  const clear = async (note: string) => {
    if (!(await save.run({ id: tool.id, ...(note && { note }) }))) return;
    toast.success(`${tool.number} repaired`);
    onDone();
  };
  return (
    <NoteForm
      title={`${toolName(tool)} repaired?`}
      about={`${tool.repair?.note ? `It was flagged for: ${tool.repair.note}. ` : ""}Orders and jobs stop warning about it. The flag stays in its repair history.`}
      id="repaired-note"
      label="What was done"
      placeholder="e.g. Rule replaced in-house"
      maxLength={500}
      button="Repaired"
      save={save}
      onSave={clear}
      onCancel={onDone}
    />
  );
}
