import { useAtomSet } from "@effect/atom-react";
import {
  DELIVERY_OUTCOME_LABELS,
  DeliveryOutcome,
  type DespatchDetail,
  plantInstant,
  plantMinute,
  RECEIPT_NOTE_MAX,
  RECEIVER_NAME_MAX,
  receiverNeeded,
  type StopLine,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { ClipboardCheckIcon, Loader2Icon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import {
  customerSeesByDefault,
  ProofCustomerTick,
} from "@/components/despatch/proof-customer-tick";
import { ACCEPT_ATTRIBUTE, useProofUpload } from "@/components/despatch/proof-upload";
import { drawReceipt } from "@/components/driver/receipt";
import { goodsLines } from "@/components/driver/receipt-lines";
import { SignaturePad, type SignaturePadHandle } from "@/components/driver/signature-pad";
import { Refusal } from "@/components/refusal";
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
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import { deliveryRecordKeys, recordDeliveryWithoutTripMutation } from "@/rpc/trips";
import {
  countLines,
  EmptyPalletFields,
  type PalletSizeChoice,
  readCounts,
  ShortLineFields,
  useDeliveryCounts,
} from "./delivery-counts";
import { receiverLabel } from "./delivery-record-dialogs";

/**
 * What became of a BOL that went on none of our trips (docs/transport.md, "Recording a delivery
 * from the office"): a carrier delivered it, or the customer picked it up and signs on screen.
 */

interface Props {
  readonly despatch: DespatchDetail;
  readonly lines: ReadonlyArray<StopLine>;
  readonly sizes: ReadonlyArray<PalletSizeChoice>;
}

export function RecordDeliveryButton(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" size="sm" onClick={() => setOpen(true)}>
        <ClipboardCheckIcon />
        Record delivery
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {open && <RecordDeliveryForm {...props} onDone={() => setOpen(false)} />}
      </Dialog>
    </>
  );
}

function RecordDeliveryForm({
  despatch: d,
  lines,
  sizes,
  onDone,
}: Props & { readonly onDone: () => void }) {
  const record = useAtomSet(recordDeliveryWithoutTripMutation, { mode: "promiseExit" });
  const upload = useProofUpload();
  const { user } = useAccess();
  const pickup = d.deliveryMethod === "pickup";
  const [now] = useState(() => plantMinute(new Date()));
  const [at, setAt] = useState(now);
  const [outcome, setOutcome] = useState<DeliveryOutcome>("delivered");
  const [receiver, setReceiver] = useState("");
  const [note, setNote] = useState("");
  const [inked, setInked] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [customerMaySee, setCustomerMaySee] = useState(() => customerSeesByDefault(d));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pad = useRef<SignaturePadHandle>(null);
  const counting = useDeliveryCounts();
  // The same save tried again after a lost connection is recorded once.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const signed = outcome !== "not_delivered";

  const save = async () => {
    setError(null);
    const receiverName = receiver.trim();
    const what = note.trim();
    // Left as it opened, it happened just now.
    const capturedAt = at === now ? new Date() : plantInstant(at);
    if (capturedAt === null)
      return setError(pickup ? "Enter when it was picked up." : "Enter when it was delivered.");
    if (receiverNeeded(outcome) && receiverName === "")
      return setError("Enter who received the load.");
    if (outcome !== "delivered" && what === "")
      return setError(
        signed ? "Say what was wrong with the load." : "Say why it was not delivered.",
      );
    const counts = signed
      ? readCounts(counting, lines, outcome === "short")
      : { shortLines: [], emptyPallets: [] };
    if (typeof counts === "string") return setError(counts);
    setBusy(true);
    try {
      const signature = signed ? (pad.current?.canvas() ?? null) : null;
      const receipt = signature
        ? await drawReceipt({
            title: `Proof of delivery · BOL ${d.despatchNo}`,
            lines: [
              d.customerName,
              [...new Set(d.lines.map((l) => l.customerPo).filter((po) => po !== ""))]
                .map((po) => `PO ${po}`)
                .join(", "),
              receiverName ? `${receiverLabel(outcome)}: ${receiverName}` : "",
              `Outcome: ${DELIVERY_OUTCOME_LABELS[outcome]}${what ? ` · ${what}` : ""}`,
              ...goodsLines(lines, counts.shortLines),
              ...countLines({ emptyPallets: counts.emptyPallets }, [], sizes),
              `Signed: ${dateTime(capturedAt)}`,
              `Customer pickup · recorded by ${user.name}`,
            ].filter((line) => line !== ""),
            signature,
            photo: null,
          })
        : null;
      const exit = await record({
        payload: {
          despatchNo: d.despatchNo,
          outcome,
          receiverName: signed ? receiverName : "",
          note: what,
          capturedAt,
          ...counts,
          ...(receipt ? { receipt } : {}),
          idempotencyKey,
        },
        reactivityKeys: deliveryRecordKeys,
      });
      if (Exit.isFailure(exit)) return setError(describeExit(exit) ?? "Could not save it");
      toast.success(`Delivery of BOL ${d.despatchNo} recorded`);
      const problem = signed && file ? await upload(d.despatchNo, file, customerMaySee) : null;
      if (problem !== null)
        toast.error("The signed BOL was not saved: upload it again", { description: problem });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save it");
    } finally {
      setBusy(false);
    }
  };

  return (
    <DialogContent
      className="max-h-[92dvh] overflow-y-auto sm:max-w-lg"
      dirty={receiver !== "" || note !== "" || inked || file !== null}
    >
      <DialogHeader>
        <DialogTitle>Record the delivery of BOL {d.despatchNo}</DialogTitle>
        <DialogDescription>
          {pickup
            ? `${d.customerName} picked it up. They can sign here on the screen.`
            : `${d.haulier || "A carrier"} took it to ${endOn(d.customerName)}`}{" "}
          Nobody is emailed.
        </DialogDescription>
      </DialogHeader>
      <div
        className="grid grid-cols-2 gap-2"
        role="radiogroup"
        aria-label="What happened to the load"
      >
        {DeliveryOutcome.literals.map((o) => (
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
      <div className="grid gap-2">
        <Label htmlFor="delivery-at">{pickup ? "Picked up" : signed ? "Delivered" : "Tried"}</Label>
        <div className="flex gap-2">
          <Input
            id="delivery-at"
            type="date"
            value={at.slice(0, 10)}
            max={plantMinute(new Date()).slice(0, 10)}
            onChange={(e) => setAt(`${e.currentTarget.value}T${at.slice(11)}`)}
          />
          <Input
            type="time"
            aria-label="At what time"
            className="w-36"
            value={at.slice(11)}
            onChange={(e) => setAt(`${at.slice(0, 10)}T${e.currentTarget.value}`)}
          />
        </div>
      </div>
      {signed && (
        <div className="grid gap-2">
          <Label htmlFor="delivery-receiver">
            {receiverLabel(outcome)}
            {!receiverNeeded(outcome) && " (optional)"}
          </Label>
          <Input
            id="delivery-receiver"
            autoComplete="off"
            maxLength={RECEIVER_NAME_MAX}
            value={receiver}
            onChange={(e) => setReceiver(e.currentTarget.value)}
          />
        </div>
      )}
      <div className="grid gap-2">
        <Label htmlFor="delivery-note">
          {!signed
            ? "Why it was not delivered"
            : outcome === "delivered"
              ? "Note (optional)"
              : "What was wrong"}
        </Label>
        <Textarea
          id="delivery-note"
          rows={2}
          maxLength={RECEIPT_NOTE_MAX}
          value={note}
          onChange={(e) => setNote(e.currentTarget.value)}
        />
      </div>
      {outcome === "short" && <ShortLineFields lines={lines} state={counting} />}
      {signed && <EmptyPalletFields sizes={sizes} state={counting} />}
      {signed && pickup && (
        <div className="grid gap-2">
          <span className="text-sm font-medium">Customer's signature (optional)</span>
          <SignaturePad ref={pad} onInk={setInked} label="Customer's signature" />
        </div>
      )}
      {signed && (
        <div className="grid gap-2">
          <Label htmlFor="delivery-file">Signed BOL, scan or photo (optional)</Label>
          <Input
            id="delivery-file"
            type="file"
            accept={ACCEPT_ATTRIBUTE}
            onChange={(e) => setFile(e.currentTarget.files?.[0] ?? null)}
          />
          {file && (
            <ProofCustomerTick
              id="delivery-file-customer"
              checked={customerMaySee}
              onChange={setCustomerMaySee}
            />
          )}
          {pickup && inked && file && (
            <p className="text-muted-foreground text-xs">
              The file becomes the proof of delivery, in place of the signature above.
            </p>
          )}
        </div>
      )}
      <Refusal message={error} plain />
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={onDone}>
          Cancel
        </Button>
        <Button disabled={busy} onClick={() => void save()}>
          {busy && <Loader2Icon className="animate-spin" />}
          Save delivery
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
