import { useAtomSet } from "@effect/atom-react";
import {
  DELIVERY_OUTCOME_LABELS,
  DeliveryOutcome,
  NOT_DELIVERED_REASONS,
  RECEIPT_NOTE_MAX,
  RECEIVER_NAME_MAX,
  receiverNeeded,
  type StopDelivery,
  type StopLine,
  tripLabel,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { type ComponentProps, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogHead, type DialogProps } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { describeExit } from "@/lib/errors";
import { useSave } from "@/lib/use-save";
import {
  changeDeliveryMutation,
  deliveryRecordKeys,
  recordNotDeliveredMutation,
} from "@/rpc/trips";
import {
  type Counts,
  countLines,
  EmptyPalletFields,
  type PalletSizeChoice,
  readCounts,
  ShortLineFields,
  useDeliveryCounts,
} from "./delivery-counts";

/**
 * What became of a BOL, recorded or put right (docs/transport.md, "Not delivered" and "Changing
 * a delivery"): on the driver's phone, on a trip and on the BOL. Sized for a phone first.
 */

/** Whose name is asked for: nobody receives a load they refuse. */
export const receiverLabel = (outcome: DeliveryOutcome) =>
  outcome === "refused" ? "Refused by" : "Received by";

/** What happened to the load, one of `outcomes`. */
export function OutcomeButtons<T extends DeliveryOutcome>({
  outcomes,
  outcome,
  onPick,
  className,
  ...group
}: {
  readonly outcomes: ReadonlyArray<T>;
  readonly outcome: T;
  readonly onPick: (outcome: T) => void;
  /** Each button's. */
  readonly className?: string;
  readonly "aria-label"?: string;
}) {
  return (
    <div className="grid grid-cols-2 gap-2" role="radiogroup" {...group}>
      {outcomes.map((o) => (
        <Button
          key={o}
          role="radio"
          aria-checked={outcome === o}
          variant={outcome === o ? (o === "delivered" ? "default" : "destructive") : "outline"}
          className={className}
          onClick={() => onPick(o)}
        >
          {DELIVERY_OUTCOME_LABELS[o]}
        </Button>
      ))}
    </div>
  );
}

/** Who took the load, or refused it; the other props are the box's. */
export function ReceiverField({
  id,
  outcome,
  onType,
  ...input
}: {
  readonly id: string;
  readonly outcome: DeliveryOutcome;
  readonly onType: (name: string) => void;
} & Omit<ComponentProps<typeof Input>, "id" | "onChange">) {
  return (
    <Labelled
      id={id}
      label={`${receiverLabel(outcome)}${receiverNeeded(outcome) ? "" : " (optional)"}`}
    >
      <Input
        id={id}
        autoComplete="off"
        maxLength={RECEIVER_NAME_MAX}
        onChange={(e) => onType(e.currentTarget.value)}
        {...input}
      />
    </Labelled>
  );
}

export function NoteField({
  id,
  label,
  onType,
  ...box
}: {
  readonly id: string;
  readonly label: string;
  readonly onType: (note: string) => void;
} & Omit<ComponentProps<typeof Textarea>, "id" | "onChange">) {
  return (
    <Labelled id={id} label={label}>
      <Textarea
        id={id}
        rows={2}
        maxLength={RECEIPT_NOTE_MAX}
        onChange={(e) => onType(e.currentTarget.value)}
        {...box}
      />
    </Labelled>
  );
}

/** What the office says became of a BOL, starting from what was recorded before. */
export function useOutcome(was?: StopDelivery) {
  const [outcome, setOutcome] = useState<DeliveryOutcome>(was?.outcome ?? "delivered");
  const [receiver, setReceiver] = useState(was?.receiverName ?? "");
  const [note, setNote] = useState(was?.note ?? "");
  return {
    outcome,
    setOutcome,
    receiver,
    setReceiver,
    note,
    setNote,
    counting: useDeliveryCounts(was),
    /** It reached the customer, who took it or refused it. */
    signed: outcome !== "not_delivered",
  };
}
type OutcomeState = ReturnType<typeof useOutcome>;

/** What was counted (nothing of a load that came back), or what is missing or wrong in the fields. */
export const readOutcome = (
  { outcome, receiver, note, counting, signed }: OutcomeState,
  lines: ReadonlyArray<StopLine>,
): Counts | string => {
  if (receiverNeeded(outcome) && receiver.trim() === "") return "Enter who received the load.";
  if (outcome !== "delivered" && note.trim() === "")
    return signed ? "Say what was wrong with the load." : "Say why it was not delivered.";
  return signed
    ? readCounts(counting, lines, outcome === "short")
    : { shortLines: [], emptyPallets: [] };
};

export function OutcomeFields({
  id,
  state,
  lines,
  sizes,
  boxClass,
  when,
  unsigned,
}: {
  /** What the boxes' ids start with. */
  readonly id: string;
  readonly state: OutcomeState;
  readonly lines: ReadonlyArray<StopLine>;
  readonly sizes: ReadonlyArray<PalletSizeChoice>;
  readonly boxClass?: string;
  /** Under the outcome. */
  readonly when?: ReactNode;
  /** In place of who received it, of a load that came back. */
  readonly unsigned?: ReactNode;
}) {
  const { outcome, counting, signed } = state;
  return (
    <>
      <OutcomeButtons
        aria-label="What happened to the load"
        outcomes={DeliveryOutcome.literals}
        outcome={outcome}
        onPick={state.setOutcome}
      />
      {when}
      {signed ? (
        <ReceiverField
          id={`${id}-receiver`}
          className={boxClass}
          outcome={outcome}
          value={state.receiver}
          onType={state.setReceiver}
        />
      ) : (
        unsigned
      )}
      <NoteField
        id={`${id}-note`}
        className={boxClass}
        label={
          !signed
            ? "Why it was not delivered"
            : outcome === "delivered"
              ? "Note (optional)"
              : "What was wrong"
        }
        value={state.note}
        onType={state.setNote}
      />
      {outcome === "short" && <ShortLineFields lines={lines} state={counting} />}
      {signed && <EmptyPalletFields sizes={sizes} state={counting} />}
    </>
  );
}

/** Why a load came back: a usual reason to tap, or any other typed. */
export function NotDeliveredDialog({
  despatchNo,
  customerName,
  open,
  onOpenChange,
  onSave,
}: {
  readonly despatchNo: number;
  readonly customerName: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Saves it and closes; an error to show, or null. */
  readonly onSave: (reason: string) => Promise<string | null>;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => {
    setReason("");
    setError(null);
    onOpenChange(false);
  };
  const save = async () => {
    const why = reason.trim();
    if (why === "") return setError("Say why it was not delivered.");
    setBusy(true);
    setError(null);
    const problem = await onSave(why);
    setBusy(false);
    if (problem === null) close();
    else setError(problem);
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && close()}>
      <DialogContent className="sm:max-w-md" dirty={reason.trim() !== ""}>
        <DialogHead title={<>Not delivered: BOL {despatchNo}</>}>
          The load for {customerName} comes back to the plant, and the BOL waits for another trip.
        </DialogHead>
        <div className="flex flex-wrap gap-2">
          {NOT_DELIVERED_REASONS.map((r) => (
            <Button
              key={r}
              size="sm"
              variant={reason === r ? "default" : "outline"}
              aria-pressed={reason === r}
              onClick={() => setReason(r)}
            >
              {r}
            </Button>
          ))}
        </div>
        <NoteField
          id="not-delivered-reason"
          label="Why it was not delivered"
          className="text-base"
          value={reason}
          onType={setReason}
        />
        <Refusal message={error} plain />
        <DialogButtons
          onCancel={close}
          locked={busy}
          save="Save as not delivered"
          busy={busy}
          onSave={save}
        />
      </DialogContent>
    </Dialog>
  );
}

/** Despatch staff say a stop of a trip that has left was not delivered. */
export function NotDeliveredButton({
  tripNo,
  despatchNo,
  customerName,
}: {
  readonly tripNo: number;
  readonly despatchNo: number;
  readonly customerName: string;
}) {
  const record = useAtomSet(recordNotDeliveredMutation, { mode: "promiseExit" });
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        aria-label={`BOL ${despatchNo} was not delivered`}
        onClick={() => setOpen(true)}
      >
        Not delivered
      </Button>
      <NotDeliveredDialog
        despatchNo={despatchNo}
        customerName={customerName}
        open={open}
        onOpenChange={setOpen}
        onSave={async (reason) => {
          const exit = await record({
            payload: {
              tripNo,
              despatchNo,
              reason,
              location: null,
              capturedAt: new Date(),
              idempotencyKey: crypto.randomUUID(),
            },
            reactivityKeys: deliveryRecordKeys,
          });
          if (Exit.isSuccess(exit))
            toast.success(`BOL ${despatchNo} came back: it waits for another trip`);
          return describeExit(exit);
        }}
      />
    </>
  );
}

/** Put right what was recorded for a BOL. The signature and the times stay as they were. */
export function ChangeDeliveryDialog({
  open,
  onOpenChange,
  ...change
}: DialogProps & Omit<ComponentProps<typeof ChangeDeliveryForm>, "onDone">) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <ChangeDeliveryForm {...change} onDone={() => onOpenChange(false)} />}
    </Dialog>
  );
}

function ChangeDeliveryForm({
  despatchNo,
  delivery,
  lines = [],
  sizes = [],
  emailed = false,
  onDone,
}: {
  readonly despatchNo: number;
  readonly delivery: StopDelivery;
  /** The BOL's lines and the pallet sizes to count; without them the counts stay as they are. */
  readonly lines: ReadonlyArray<StopLine> | undefined;
  readonly sizes: ReadonlyArray<PalletSizeChoice> | undefined;
  /** The customer has been emailed this delivery. */
  readonly emailed?: boolean;
  readonly onDone: () => void;
}) {
  const change = useSave(changeDeliveryMutation, deliveryRecordKeys);
  const state = useOutcome(delivery);
  const { outcome, receiver, note, signed } = state;
  const [reason, setReason] = useState("");
  const counts = readCounts(state.counting, lines, outcome === "short");
  const changed =
    outcome !== delivery.outcome ||
    receiver !== delivery.receiverName ||
    note !== delivery.note ||
    typeof counts === "string" ||
    // Counts as text: the same ones read the same.
    countLines(counts, lines, sizes).join() !== countLines(delivery, lines, sizes).join();

  const save = async () => {
    const counted = readOutcome(state, lines);
    if (typeof counted === "string") return change.refuse(counted);
    const saved = await change.run({
      despatchNo,
      outcome,
      receiverName: signed ? receiver : "",
      note,
      ...(signed && { emptyPallets: counted.emptyPallets }),
      // Without the BOL's lines (a day kept on a phone), its short lines stay as they were.
      ...(signed && lines.length > 0 && { shortLines: counted.shortLines }),
      ...(reason.trim() !== "" && { reason }),
    });
    if (!saved) return;
    toast.success(`Delivery of BOL ${despatchNo} changed`);
    onDone();
  };

  return (
    <DialogContent className="sm:max-w-md" dirty={changed || reason !== ""}>
      <DialogHead title={<>Change the delivery of BOL {despatchNo}</>}>
        Put right what was recorded
        {delivery.tripNo !== null && ` on ${tripLabel(delivery.tripNo)}`}. The record as it was is
        kept on the BOL.
      </DialogHead>
      <OutcomeFields
        id="change"
        state={state}
        lines={lines}
        sizes={sizes}
        boxClass="text-base"
        unsigned={
          delivery.outcome !== "not_delivered" && (
            <p className="text-muted-foreground text-sm">
              The BOL will wait for another trip, and empty pallets counted come back off stock. A
              receipt signed in driver mode is kept with the old record, and is no longer its proof
              of delivery.
            </p>
          )
        }
      />
      <Labelled id="change-reason" label="Why change it? (optional)">
        <Input
          id="change-reason"
          className="text-base"
          maxLength={RECEIPT_NOTE_MAX}
          placeholder="e.g. Tapped the wrong stop"
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
        />
      </Labelled>
      {emailed && (
        <p className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">
          The customer was already emailed this delivery. Changing it emails nobody: let them know
          yourself.
        </p>
      )}
      <Refusal message={change.error} plain />
      <DialogButtons
        onCancel={onDone}
        locked={change.busy}
        save="Save change"
        busy={change.busy}
        disabled={!changed}
        onSave={save}
      />
    </DialogContent>
  );
}
