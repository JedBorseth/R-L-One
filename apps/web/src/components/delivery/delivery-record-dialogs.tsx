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
import { Loader2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { describeExit } from "@/lib/errors";
import {
  changeDeliveryMutation,
  deliveryRecordKeys,
  recordNotDeliveredMutation,
} from "@/rpc/trips";

import {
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

export const ErrorText = ({ children }: { readonly children: string }) => (
  <p role="alert" className="text-destructive text-sm">
    {children}
  </p>
);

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
        <DialogHeader>
          <DialogTitle>Not delivered: BOL {despatchNo}</DialogTitle>
          <DialogDescription>
            The load for {customerName} comes back to the plant, and the BOL waits for another trip.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">
          {NOT_DELIVERED_REASONS.map((r) => (
            <Button
              key={r}
              type="button"
              size="sm"
              variant={reason === r ? "default" : "outline"}
              aria-pressed={reason === r}
              onClick={() => setReason(r)}
            >
              {r}
            </Button>
          ))}
        </div>
        <div className="grid gap-2">
          <Label htmlFor="not-delivered-reason">Why it was not delivered</Label>
          <Textarea
            id="not-delivered-reason"
            rows={2}
            className="text-base"
            maxLength={RECEIPT_NOTE_MAX}
            value={reason}
            onChange={(e) => setReason(e.currentTarget.value)}
          />
        </div>
        {error && <ErrorText>{error}</ErrorText>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={() => void save()}>
            {busy && <Loader2Icon className="animate-spin" />}
            Save as not delivered
          </Button>
        </DialogFooter>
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
          if (Exit.isFailure(exit)) return describeExit(exit) ?? "Could not save it";
          toast.success(`BOL ${despatchNo} came back: it waits for another trip`);
          return null;
        }}
      />
    </>
  );
}

const OUTCOMES = DeliveryOutcome.literals;

/** Put right what was recorded for a BOL. The signature and the times stay as they were. */
export function ChangeDeliveryDialog({
  despatchNo,
  delivery,
  lines,
  sizes,
  emailed = false,
  open,
  onOpenChange,
}: {
  readonly despatchNo: number;
  readonly delivery: StopDelivery;
  /** The BOL's lines and the pallet sizes to count; without them the counts stay as they are. */
  readonly lines: ReadonlyArray<StopLine> | undefined;
  readonly sizes: ReadonlyArray<PalletSizeChoice> | undefined;
  /** The customer has been emailed this delivery. */
  readonly emailed?: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <ChangeDeliveryForm
          despatchNo={despatchNo}
          delivery={delivery}
          lines={lines ?? []}
          sizes={sizes ?? []}
          emailed={emailed}
          onDone={() => onOpenChange(false)}
        />
      )}
    </Dialog>
  );
}

function ChangeDeliveryForm({
  despatchNo,
  delivery,
  lines,
  sizes,
  emailed,
  onDone,
}: {
  readonly despatchNo: number;
  readonly delivery: StopDelivery;
  readonly lines: ReadonlyArray<StopLine>;
  readonly sizes: ReadonlyArray<PalletSizeChoice>;
  readonly emailed: boolean;
  readonly onDone: () => void;
}) {
  const change = useAtomSet(changeDeliveryMutation, { mode: "promiseExit" });
  const [outcome, setOutcome] = useState<DeliveryOutcome>(delivery.outcome);
  const [receiver, setReceiver] = useState(delivery.receiverName);
  const [note, setNote] = useState(delivery.note);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const signed = outcome !== "not_delivered";
  const counting = useDeliveryCounts(delivery);
  const counts = readCounts(counting, lines, outcome === "short");
  const before = {
    shortLines: delivery.shortLines ?? [],
    emptyPallets: delivery.emptyPallets ?? [],
  };
  const changed =
    outcome !== delivery.outcome ||
    receiver !== delivery.receiverName ||
    note !== delivery.note ||
    typeof counts === "string" ||
    // Counts as text: the same ones read the same.
    countLines(counts, lines, sizes).join() !== countLines(before, lines, sizes).join();

  const save = async () => {
    if (receiverNeeded(outcome) && receiver.trim() === "")
      return setError("Enter who received the load.");
    if (outcome !== "delivered" && note.trim() === "")
      return setError(
        signed ? "Say what was wrong with the load." : "Say why it was not delivered.",
      );
    if (signed && typeof counts === "string") return setError(counts);
    setBusy(true);
    setError(null);
    const exit = await change({
      payload: {
        despatchNo,
        outcome,
        receiverName: signed ? receiver : "",
        note,
        // Without the BOL's lines (a day kept on a phone), its short lines stay as they were.
        ...(signed && typeof counts !== "string"
          ? {
              emptyPallets: counts.emptyPallets,
              ...(lines.length === 0 ? {} : { shortLines: counts.shortLines }),
            }
          : {}),
        ...(reason.trim() === "" ? {} : { reason }),
      },
      reactivityKeys: deliveryRecordKeys,
    });
    setBusy(false);
    if (Exit.isFailure(exit)) return setError(describeExit(exit) ?? "Could not change it");
    toast.success(`Delivery of BOL ${despatchNo} changed`);
    onDone();
  };

  return (
    <DialogContent className="sm:max-w-md" dirty={changed || reason !== ""}>
      <DialogHeader>
        <DialogTitle>Change the delivery of BOL {despatchNo}</DialogTitle>
        <DialogDescription>
          Put right what was recorded
          {delivery.tripNo !== null && ` on ${tripLabel(delivery.tripNo)}`}. The record as it was is
          kept on the BOL.
        </DialogDescription>
      </DialogHeader>
      <div
        className="grid grid-cols-2 gap-2"
        role="radiogroup"
        aria-label="What happened to the load"
      >
        {OUTCOMES.map((o) => (
          <Button
            key={o}
            type="button"
            role="radio"
            aria-checked={outcome === o}
            variant={outcome === o ? (o === "delivered" ? "default" : "destructive") : "outline"}
            onClick={() => setOutcome(o)}
          >
            {DELIVERY_OUTCOME_LABELS[o]}
          </Button>
        ))}
      </div>
      {signed ? (
        <div className="grid gap-2">
          <Label htmlFor="change-receiver">
            {receiverLabel(outcome)}
            {!receiverNeeded(outcome) && " (optional)"}
          </Label>
          <Input
            id="change-receiver"
            className="text-base"
            autoComplete="off"
            maxLength={RECEIVER_NAME_MAX}
            value={receiver}
            onChange={(e) => setReceiver(e.currentTarget.value)}
          />
        </div>
      ) : (
        delivery.outcome !== "not_delivered" && (
          <p className="text-muted-foreground text-sm">
            The BOL will wait for another trip, and empty pallets counted come back off stock. A
            receipt signed in driver mode is kept with the old record, and is no longer its proof of
            delivery.
          </p>
        )
      )}
      <div className="grid gap-2">
        <Label htmlFor="change-note">
          {!signed
            ? "Why it was not delivered"
            : outcome === "delivered"
              ? "Note (optional)"
              : "What was wrong"}
        </Label>
        <Textarea
          id="change-note"
          rows={2}
          className="text-base"
          maxLength={RECEIPT_NOTE_MAX}
          value={note}
          onChange={(e) => setNote(e.currentTarget.value)}
        />
      </div>
      {outcome === "short" && <ShortLineFields lines={lines} state={counting} />}
      {signed && <EmptyPalletFields sizes={sizes} state={counting} />}
      <div className="grid gap-2">
        <Label htmlFor="change-reason">Why change it? (optional)</Label>
        <Input
          id="change-reason"
          className="text-base"
          maxLength={RECEIPT_NOTE_MAX}
          placeholder="e.g. Tapped the wrong stop"
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
        />
      </div>
      {emailed && (
        <p className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm">
          The customer was already emailed this delivery. Changing it emails nobody: let them know
          yourself.
        </p>
      )}
      {error && <ErrorText>{error}</ErrorText>}
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={onDone}>
          Cancel
        </Button>
        <Button disabled={busy || !changed} onClick={() => void save()}>
          {busy && <Loader2Icon className="animate-spin" />}
          Save change
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
