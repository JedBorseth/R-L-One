import { useAtomSet } from "@effect/atom-react";
import {
  DESIGN_REQUEST_NOTE_MAX,
  DESIGN_REQUEST_STATUS_LABELS,
  type DesignRequest,
  type DesignRequestStatus,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useId, useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { InputField } from "@/components/field-box";
import { AreaField } from "@/components/quote-requests/request-parts";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { describeExit } from "@/lib/errors";
import { designRequestChanged, moveDesignRequestAtom } from "@/rpc/design-requests";

/** A button that moves a request on, and what it asks for first. */
interface Move {
  readonly to: DesignRequestStatus;
  readonly label: string;
  /** What happens, under the dialog's title; without it the button moves it at once. */
  readonly says?: string;
  /** The note's label; it is kept as a comment. */
  readonly note?: string;
  readonly needsNote?: string;
  /** Asks for the drawing's number too. */
  readonly cadNo?: true;
}

const ASK: Move = {
  to: "on_hold",
  label: "Ask a question",
  says: "The request goes on hold until R&L Packaging answers.",
  note: "Your question",
  needsNote: "Say what you need to know.",
};
const SEND: Move = {
  to: "review",
  label: "Send for checking",
  says: "Upload the drawing first, with a PDF of it. R&L Packaging is told it is ready.",
  note: "Note",
  cadNo: true,
};

/** What the designer may do with a request, the usual next step last. */
const DESIGNER_MOVES: Record<DesignRequestStatus, ReadonlyArray<Move>> = {
  new: [ASK, { to: "in_progress", label: "Start" }],
  in_progress: [ASK, SEND],
  on_hold: [{ to: "in_progress", label: "Carry on" }, SEND],
  review: [ASK, { to: "in_progress", label: "Take back" }],
  done: [],
  cancelled: [],
};

const back = (label: string, note: string): Move => ({
  to: "in_progress",
  label,
  says: "The designer is told, and carries on with it.",
  note,
});
const CANCEL: Move = {
  to: "cancelled",
  label: "Cancel request",
  says: "The designer is told to stop. It can be opened again.",
  note: "Why",
};
const HOLD: Move = {
  to: "on_hold",
  label: "Put on hold",
  says: "The designer is told to wait.",
  note: "Why",
};
const DONE: Move = {
  to: "done",
  label: "Mark done",
  says: "It leaves the list, and the designer is told the drawing is accepted.",
  note: "Note",
  cadNo: true,
};
const OPEN_AGAIN = [back("Open again", "What is needed now")];

/** What we may do with one, the usual next step last. */
const STAFF_MOVES: Record<DesignRequestStatus, ReadonlyArray<Move>> = {
  new: [CANCEL, HOLD, DONE],
  in_progress: [CANCEL, HOLD, DONE],
  on_hold: [CANCEL, DONE, back("Answer", "Your answer")],
  review: [CANCEL, back("Send back", "What to change"), DONE],
  done: OPEN_AGAIN,
  cancelled: OPEN_AGAIN,
};

/** The buttons that move a request on: ours, or the designer's. */
export function MoveButtons({
  request,
  as,
}: {
  readonly request: DesignRequest;
  readonly as: "staff" | "designer";
}) {
  const move = useAtomSet(moveDesignRequestAtom, { mode: "promiseExit" });
  const [asking, setAsking] = useState<Move | null>(null);
  const [busy, setBusy] = useState(false);
  const { requestNo, status } = request;
  const moves = (as === "staff" ? STAFF_MOVES : DESIGNER_MOVES)[status];

  /** Moves it; answers what went wrong, or null. */
  const run = async (to: DesignRequestStatus, more: { note?: string; cadNo?: string } = {}) => {
    setBusy(true);
    const exit = await move({
      payload: { requestNo, status: to, ...more },
      reactivityKeys: designRequestChanged,
    });
    setBusy(false);
    if (Exit.isFailure(exit)) return describeExit(exit);
    toast.success(`Design request ${requestNo}: ${DESIGN_REQUEST_STATUS_LABELS[to].toLowerCase()}`);
    return null;
  };
  const press = async (m: Move) => {
    if (m.says !== undefined) return setAsking(m);
    const refused = await run(m.to);
    if (refused !== null) toast.error(refused);
  };

  return (
    <>
      {moves.map((m, i) => (
        <Button
          key={m.label}
          variant={i === moves.length - 1 && m.to !== "cancelled" ? "default" : "outline"}
          disabled={busy}
          onClick={() => void press(m)}
        >
          {m.label}
        </Button>
      ))}
      {asking && (
        <MoveDialog
          key={asking.label}
          request={request}
          move={asking}
          busy={busy}
          onRun={(more) => run(asking.to, more)}
          onClose={() => setAsking(null)}
        />
      )}
    </>
  );
}

function MoveDialog({
  request,
  move,
  busy,
  onRun,
  onClose,
}: {
  readonly request: DesignRequest;
  readonly move: Move;
  readonly busy: boolean;
  readonly onRun: (more: { note?: string; cadNo?: string }) => Promise<string | null>;
  readonly onClose: () => void;
}) {
  const id = useId();
  const [note, setNote] = useState("");
  const [cadNo, setCadNo] = useState(request.cadNo);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    if (move.needsNote !== undefined && note.trim() === "") return setError(move.needsNote);
    const refused = await onRun({
      ...(note.trim() === "" ? {} : { note: note.trim() }),
      ...(move.cadNo && cadNo.trim() !== request.cadNo ? { cadNo: cadNo.trim() } : {}),
    });
    if (refused === null) onClose();
    else setError(refused);
  };
  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="sm:max-w-md" dirty={note.trim() !== ""}>
        <DialogHead title={move.label}>{move.says}</DialogHead>
        {move.cadNo && (
          <InputField
            id={`${id}-cad`}
            label="CAD number"
            value={cadNo}
            maxLength={120}
            placeholder="The number on the drawing"
            onValue={setCadNo}
          />
        )}
        <AreaField
          id={`${id}-note`}
          label={move.note}
          rows={4}
          maxLength={DESIGN_REQUEST_NOTE_MAX}
          value={note}
          placeholder={move.needsNote === undefined ? "Optional" : undefined}
          onValue={setNote}
        />
        <Refusal message={error} />
        <DialogButtons
          onCancel={onClose}
          cancel="Close"
          save={move.label}
          busy={busy}
          onSave={run}
        />
      </DialogContent>
    </Dialog>
  );
}
