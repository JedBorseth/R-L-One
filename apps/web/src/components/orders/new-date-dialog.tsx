import { useAtomSet } from "@effect/atom-react";
import type { IsoDate } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useId, useState } from "react";
import { toast } from "sonner";
import { useSavingDialog } from "@/components/confirm";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { ClosedDayHint, PastDueWarning } from "@/components/orders/po-warnings";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { describeExit } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { rescheduleDeliveriesAtom } from "@/rpc/despatch";
import { type DatedLine, MOVED_KEYS, MoveReasonFields, NO_ANSWER, WhyNotSaved } from "./new-date";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Gives an order line, and its job with it, a new due date. Closed while `line` is null. */
export function NewDateDialog({
  line,
  onClose,
}: {
  readonly line: DatedLine | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={line !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        {line && <NewDateForm key={line.lineId} line={line} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function NewDateForm({ line, onDone }: { readonly line: DatedLine; readonly onDone: () => void }) {
  const id = useId();
  const reschedule = useAtomSet(rescheduleDeliveriesAtom, { mode: "promiseExit" });
  const [dueOn, setDueOn] = useState(line.dueOn);
  const [answer, setAnswer] = useState(NO_ANSWER);
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  useSavingDialog(pending);
  const { reason } = answer;
  const missing =
    !ISO_DATE.test(dueOn) || dueOn === line.dueOn
      ? "Pick the new date."
      : reason === null
        ? "Pick “Why it moves” to save."
        : null;
  const ready = missing === null;

  const save = async () => {
    if (!ready || reason === null) return;
    setPending(true);
    const exit = await reschedule({
      payload: {
        targets: [{ salesOrderLineId: line.lineId }],
        dueOn: dueOn as IsoDate,
        reason,
        customerTold: answer.told,
        ...(note.trim() ? { note: note.trim() } : {}),
      },
      reactivityKeys: MOVED_KEYS,
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`${line.name} is now due ${formatDate(dueOn)}`);
      onDone();
    } else {
      toast.error("Couldn't save the new date", { description: describeExit(exit) });
    }
  };

  return (
    <form noValidate className="grid gap-5" onSubmit={submits(save)}>
      <DialogHead title="New due date">
        {line.name}, due {formatDate(line.dueOn)}. The order line and its job move. Unless the
        customer asked or the date was wrong, on-time shipping still counts from the day first
        promised.
      </DialogHead>
      <Labelled id={`${id}-due`} label="New due date">
        <Input
          id={`${id}-due`}
          type="date"
          className="w-44"
          value={dueOn}
          onChange={(e) => setDueOn(e.target.value)}
        />
        {dueOn !== line.dueOn && <PastDueWarning dueOn={dueOn} what="The new date" />}
        {dueOn !== line.dueOn && <ClosedDayHint dueOn={dueOn} />}
      </Labelled>
      <MoveReasonFields value={answer} onChange={setAnswer} />
      <Labelled id={`${id}-note`} label="Note">
        <Input
          id={`${id}-note`}
          value={note}
          maxLength={200}
          placeholder="Optional: what happened"
          onChange={(e) => setNote(e.target.value)}
        />
      </Labelled>
      <WhyNotSaved missing={missing} />
      <DialogButtons
        onCancel={onDone}
        locked={pending}
        save={pending ? "Saving…" : "Save new date"}
        disabled={!ready || pending}
      />
    </form>
  );
}
