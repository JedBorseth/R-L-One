import { useAtomSet } from "@effect/atom-react";
import type { Tooling } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { describeExit } from "@/lib/errors";
import { flagToolingRepairAtom, markToolingRepairedAtom, toolingKey } from "@/rpc/tooling";
import { type RepairTarget, toolName } from "./tooling-repair";

/** Flag a die or plate set as needing repair, or change what the flag says is wrong. */
export function FlagRepairDialog({
  tool,
  onOpenChange,
}: {
  /** `null` closes the dialog. */
  readonly tool: Tooling | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={tool !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        {tool && <FlagBody tool={tool} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function FlagBody({ tool, onDone }: { readonly tool: Tooling; readonly onDone: () => void }) {
  const flag = useAtomSet(flagToolingRepairAtom, { mode: "promiseExit" });
  const [note, setNote] = useState(tool.repair?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const submit = async () => {
    if (note.trim() === "") return setServerError("Say what needs repairing.");
    setBusy(true);
    setServerError(null);
    const exit = await flag({
      payload: { id: tool.id, note: note.trim() },
      reactivityKeys: [toolingKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`${tool.number} flagged as needing repair`, {
        description: "Orders and jobs that use it now warn about it.",
      });
      onDone();
    } else {
      setServerError(describeExit(exit));
    }
  };
  return (
    <form onSubmit={submits(submit)} className="grid gap-5">
      <DialogHead title={<>{toolName(tool)} needs repair</>}>
        Every open order and job whose item uses it shows a warning, and it goes on Tooling to order
        and the dashboard, until it is marked repaired.
      </DialogHead>
      <Labelled id="repair-note" label="What needs repairing">
        <Textarea
          id="repair-note"
          rows={2}
          maxLength={500}
          value={note}
          placeholder="e.g. Rule broken on the back panel"
          onChange={(e) => setNote(e.target.value)}
        />
      </Labelled>
      <Refusal message={serverError} />
      <DialogButtons
        onCancel={onDone}
        save={tool.repair ? "Save" : "Flag for repair"}
        disabled={busy}
      />
    </form>
  );
}

/** Clear a tool's repair flag: it is fixed. */
export function RepairedDialog({
  tool,
  onOpenChange,
}: {
  /** `null` closes the dialog. */
  readonly tool: RepairTarget | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={tool !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        {tool && <RepairedBody tool={tool} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function RepairedBody({
  tool,
  onDone,
}: {
  readonly tool: RepairTarget;
  readonly onDone: () => void;
}) {
  const repaired = useAtomSet(markToolingRepairedAtom, { mode: "promiseExit" });
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setServerError(null);
    const exit = await repaired({
      payload: { id: tool.id, ...(note.trim() ? { note: note.trim() } : {}) },
      reactivityKeys: [toolingKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`${tool.number} repaired`);
      onDone();
    } else {
      setServerError(describeExit(exit));
    }
  };
  return (
    <form onSubmit={submits(submit)} className="grid gap-5">
      <DialogHead title={<>{toolName(tool)} repaired?</>}>
        {tool.repair?.note ? `It was flagged for: ${tool.repair.note}. ` : ""}Orders and jobs stop
        warning about it. The flag stays in its repair history.
      </DialogHead>
      <Labelled id="repaired-note" label="What was done">
        <Textarea
          id="repaired-note"
          rows={2}
          maxLength={500}
          value={note}
          placeholder="e.g. Rule replaced in-house"
          onChange={(e) => setNote(e.target.value)}
        />
      </Labelled>
      <Refusal message={serverError} />
      <DialogButtons onCancel={onDone} save="Repaired" disabled={busy} />
    </form>
  );
}
