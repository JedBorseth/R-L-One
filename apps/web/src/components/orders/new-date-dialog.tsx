import { useState } from "react";
import { toast } from "sonner";
import { useSavingDialog } from "@/components/confirm";
import { DialogButtons, DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { isDate } from "@/components/orders/order-figures";
import { ClosedDayHint, PastDueWarning } from "@/components/orders/po-warnings";
import { LabelledInput } from "@/components/purchasing/labelled-input";
import { describeExit } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { rescheduleDeliveriesAtom } from "@/rpc/despatch";
import { type DatedLine, MOVED_KEYS, MoveReasonFields, NO_ANSWER, WhyNotSaved } from "./new-date";

/** Gives an order line, and its job with it, a new due date. Closed while `line` is null. */
export function NewDateDialog({
  line,
  onClose,
}: {
  readonly line: DatedLine | null;
  readonly onClose: () => void;
}) {
  return (
    <DialogFor on={line} onClose={onClose} className="sm:max-w-md">
      {(on) => <NewDateForm key={on.lineId} line={on} onDone={onClose} />}
    </DialogFor>
  );
}

function NewDateForm({ line, onDone }: { readonly line: DatedLine; readonly onDone: () => void }) {
  const [dueOn, setDueOn] = useState(line.dueOn);
  const [answer, setAnswer] = useState(NO_ANSWER);
  const [note, setNote] = useState("");
  const reschedule = useSave(rescheduleDeliveriesAtom, MOVED_KEYS, (exit) => {
    toast.error("Couldn't save the new date", { description: describeExit(exit) });
    return null;
  });
  useSavingDialog(reschedule.busy);
  const { reason } = answer;
  const missing =
    !isDate(dueOn) || dueOn === line.dueOn
      ? "Pick the new date."
      : reason === null
        ? "Pick “Why it moves” to save."
        : null;

  const save = async () => {
    if (missing !== null || reason === null || !isDate(dueOn)) return;
    const moved = await reschedule.run({
      targets: [{ salesOrderLineId: line.lineId }],
      dueOn,
      reason,
      customerTold: answer.told,
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    if (!moved) return;
    toast.success(`${line.name} is now due ${formatDate(dueOn)}`);
    onDone();
  };

  return (
    <form noValidate className="grid gap-5" onSubmit={submits(save)}>
      <DialogHead title="New due date">
        {line.name}, due {formatDate(line.dueOn)}. The order line and its job move. Unless the
        customer asked or the date was wrong, on-time shipping still counts from the day first
        promised.
      </DialogHead>
      <LabelledInput
        tight={false}
        label="New due date"
        type="date"
        inputClass="w-44"
        value={dueOn}
        onValue={setDueOn}
      >
        {dueOn !== line.dueOn && <PastDueWarning dueOn={dueOn} what="The new date" />}
        {dueOn !== line.dueOn && <ClosedDayHint dueOn={dueOn} />}
      </LabelledInput>
      <MoveReasonFields value={answer} onChange={setAnswer} />
      <LabelledInput
        tight={false}
        label="Note"
        value={note}
        maxLength={200}
        placeholder="Optional: what happened"
        onValue={setNote}
      />
      <WhyNotSaved missing={missing} />
      <DialogButtons
        onCancel={onDone}
        locked={reschedule.busy}
        save={reschedule.busy ? "Saving…" : "Save new date"}
        disabled={missing !== null || reschedule.busy}
      />
    </form>
  );
}
