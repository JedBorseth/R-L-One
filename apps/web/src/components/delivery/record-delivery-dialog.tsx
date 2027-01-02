import { useAtomSet } from "@effect/atom-react";
import {
  DELIVERY_OUTCOME_LABELS,
  type DespatchDetail,
  plantInstant,
  plantMinute,
  type StopLine,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { ClipboardCheckIcon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import {
  customerSeesByDefault,
  ProofCustomerTick,
} from "@/components/despatch/proof-customer-tick";
import { ACCEPT_ATTRIBUTE, useProofUpload } from "@/components/despatch/proof-upload";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { drawReceipt } from "@/components/driver/receipt";
import { goodsLines } from "@/components/driver/receipt-lines";
import { SignaturePad, type SignaturePadHandle } from "@/components/driver/signature-pad";
import { Labelled } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import { deliveryRecordKeys, recordDeliveryWithoutTripMutation } from "@/rpc/trips";
import { countLines, type PalletSizeChoice } from "./delivery-counts";
import { OutcomeFields, readOutcome, receiverLabel, useOutcome } from "./delivery-record-dialogs";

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
      <Button size="sm" onClick={() => setOpen(true)}>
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
  const state = useOutcome();
  const { outcome, signed } = state;
  const [inked, setInked] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [customerMaySee, setCustomerMaySee] = useState(() => customerSeesByDefault(d));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pad = useRef<SignaturePadHandle>(null);
  // The same save tried again after a lost connection is recorded once.
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const save = async () => {
    setError(null);
    const receiverName = state.receiver.trim();
    const what = state.note.trim();
    // Left as it opened, it happened just now.
    const capturedAt = at === now ? new Date() : plantInstant(at);
    if (capturedAt === null)
      return setError(pickup ? "Enter when it was picked up." : "Enter when it was delivered.");
    const counts = readOutcome(state, lines);
    if (typeof counts === "string") return setError(counts);
    setBusy(true);
    try {
      const signature = signed && pad.current?.canvas();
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
      if (Exit.isFailure(exit)) return setError(describeExit(exit));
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
      dirty={state.receiver !== "" || state.note !== "" || inked || file !== null}
    >
      <DialogHead title={<>Record the delivery of BOL {d.despatchNo}</>}>
        {pickup
          ? `${d.customerName} picked it up. They can sign here on the screen.`
          : `${d.haulier || "A carrier"} took it to ${endOn(d.customerName)}`}{" "}
        Nobody is emailed.
      </DialogHead>
      <OutcomeFields
        id="delivery"
        state={state}
        lines={lines}
        sizes={sizes}
        when={
          <Labelled id="delivery-at" label={pickup ? "Picked up" : signed ? "Delivered" : "Tried"}>
            <Input
              id="delivery-at"
              type="datetime-local"
              value={at}
              max={plantMinute(new Date())}
              onChange={(e) => setAt(e.currentTarget.value)}
            />
          </Labelled>
        }
      />
      {signed && pickup && (
        <div className="grid gap-2">
          <span className="text-sm font-medium">Customer's signature (optional)</span>
          <SignaturePad ref={pad} onInk={setInked} label="Customer's signature" />
        </div>
      )}
      {signed && (
        <Labelled id="delivery-file" label="Signed BOL, scan or photo (optional)">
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
        </Labelled>
      )}
      <Refusal message={error} plain />
      <DialogButtons
        onCancel={onDone}
        locked={busy}
        save="Save delivery"
        busy={busy}
        onSave={save}
      />
    </DialogContent>
  );
}
