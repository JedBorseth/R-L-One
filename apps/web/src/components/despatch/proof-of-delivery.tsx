import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  cameBack,
  DELIVERY_OUTCOME_LABELS,
  type DespatchDetail,
  type PastDelivery,
  PROOF_MAX_BYTES,
  type ProofEmail,
  type ProofOfDeliveryFile,
  type StopDelivery,
  type StopLine,
  tripLabel,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import {
  ArchiveIcon,
  DownloadIcon,
  EyeIcon,
  FileCheckIcon,
  Loader2Icon,
  MailIcon,
  MailWarningIcon,
  PencilIcon,
  SendIcon,
  Undo2Icon,
  UploadIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/app/page";
import { CountedLines, type PalletSizeChoice } from "@/components/delivery/delivery-counts";
import {
  ChangeDeliveryDialog,
  NotDeliveredButton,
  receiverLabel,
} from "@/components/delivery/delivery-record-dialogs";
import { RecordDeliveryButton } from "@/components/delivery/record-delivery-dialog";
import { DialogHead } from "@/components/dialog-parts";
import { Refusal } from "@/components/refusal";
import { stockErrors } from "@/components/stock/rpc-errors";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime, formatDate, todayIso } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import {
  despatchKey,
  emailProofOfDeliveryAtom,
  pastReceiptAtom,
  proofOfDeliveryAtom,
  setProofForCustomerAtom,
  setProofOnFileAtom,
} from "@/rpc/despatch";
import { palletSizesAtom } from "@/rpc/empty-pallets";
import { customerSeesByDefault, ProofCustomerTick } from "./proof-customer-tick";
import { ACCEPT_ATTRIBUTE, formatSize, useProofUpload } from "./proof-upload";

/**
 * The signed proof of delivery for a despatch note (go-live questionnaire D6): a scan or a
 * photo of the signed bill of lading, uploaded after delivery, viewed or downloaded later.
 */

export function ProofOfDeliveryPanel({ despatch: d }: { readonly despatch: DespatchDetail }) {
  const upload = useProofUpload();
  const { can, canCall } = useAccess();
  const canUpload = canCall("uploadProofOfDelivery");
  // The signed scan shows the consignee's address: the server sends it only with contacts.view.
  const canView = can("contacts.view");
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState(false);
  /** The changed record whose receipt is open. */
  const [past, setPast] = useState<PastDelivery | null>(null);
  const proof = d.proofOfDelivery;
  const setOnFile = useAtomSet(setProofOnFileAtom, { mode: "promiseExit" });
  const mayMark = canCall("setProofOnFile");
  /** Runs one of the saves here, and shows why it was refused. */
  const saving = async (save: () => Promise<string | null>) => {
    setError(null);
    setBusy(true);
    try {
      setError(await save());
    } finally {
      setBusy(false);
    }
  };
  const markOnFile = (onFile: boolean) =>
    saving(async () =>
      describeExit(
        await setOnFile({
          payload: { despatchNos: [d.despatchNo], onFile },
          reactivityKeys: [despatchKey],
        }),
        stockErrors,
      ),
    );
  const setForCustomer = useAtomSet(setProofForCustomerAtom, { mode: "promiseExit" });
  const [shareNew, setShareNew] = useState(() => customerSeesByDefault(d));
  // An uploaded file says for itself; our driver's receipt never does (the customer has a copy
  // of their own), so a file put in its place starts as a new one would.
  const shared = proof?.customerMaySee ?? shareNew;
  const onShare = async (customerMaySee: boolean) => {
    if (proof === null || proof.customerMaySee === null) {
      setError(null);
      return setShareNew(customerMaySee);
    }
    await saving(async () =>
      describeExit(
        await setForCustomer({
          payload: { despatchNo: d.despatchNo, customerMaySee },
          reactivityKeys: [despatchKey],
        }),
        stockErrors,
      ),
    );
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      await saving(async () => {
        const problem = await upload(d.despatchNo, file, shared);
        if (problem === null) toast.success(`Proof of delivery saved for BOL ${d.despatchNo}`);
        return problem;
      });
    } finally {
      if (input.current) input.current.value = "";
    }
  };

  if (d.status === "cancelled") {
    return (
      <p className="text-muted-foreground text-sm">
        Cancelled: nothing was delivered on this note.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <input
        ref={input}
        type="file"
        accept={ACCEPT_ATTRIBUTE}
        className="sr-only"
        aria-label="Proof of delivery file"
        tabIndex={-1}
        onChange={(e) => void onFile(e.target.files?.[0])}
      />
      <DeliveryRecord despatch={d} onView={setPast} />
      {proof ? (
        <div className="flex flex-wrap items-start gap-3">
          <FileCheckIcon className="text-success-ink mt-0.5 size-5 shrink-0" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="truncate font-medium">{proof.fileName}</p>
            <p className="text-muted-foreground">
              {formatSize(proof.sizeBytes)} · uploaded by {proof.uploadedBy ?? "someone"} on{" "}
              {dateTime(proof.uploadedAt)}
            </p>
          </div>
        </div>
      ) : d.proofOnFile ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <StatusBadge tone="success">On paper</StatusBadge>
          <span className="text-muted-foreground">
            Signed copy on file · {d.proofOnFile.by ?? "someone"} said so on{" "}
            {dateTime(d.proofOnFile.at)}
          </span>
        </div>
      ) : d.proofStatus === "not_needed" ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <StatusBadge tone="neutral">Not needed</StatusBadge>
          <span className="text-muted-foreground">
            The load {d.delivery?.outcome === "refused" ? "was refused" : "came back"}, so there is
            no signed proof of delivery to wait for.
          </span>
        </div>
      ) : (
        <div className="flex items-center gap-2 text-sm">
          <StatusBadge tone="warning">Missing</StatusBadge>
          <span className="text-muted-foreground">
            No signed proof of delivery yet. Upload a scan or photo once the goods arrive, or say
            the signed copy is on file.
          </span>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {proof && canView && (
          <Button variant="outline" size="sm" onClick={() => setViewing(true)}>
            <EyeIcon />
            View proof of delivery
          </Button>
        )}
        {canUpload && (
          <Button
            variant={proof ? "ghost" : "default"}
            size="sm"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            {busy ? <Loader2Icon className="animate-spin" /> : <UploadIcon />}
            {proof ? "Replace…" : "Upload proof of delivery…"}
          </Button>
        )}
        {mayMark && !proof && (d.proofOnFile !== null || d.proofStatus === "missing") && (
          <Button
            variant={d.proofOnFile ? "ghost" : "outline"}
            size="sm"
            disabled={busy}
            onClick={() => void markOnFile(d.proofOnFile === null)}
          >
            {d.proofOnFile ? <Undo2Icon /> : <ArchiveIcon />}
            {d.proofOnFile ? "Not on file after all" : "Signed copy on file"}
          </Button>
        )}
      </div>
      {canUpload && (proof === null || proof.customerMaySee !== null) && (
        <ProofCustomerTick
          id="proof-for-customer"
          checked={shared}
          disabled={busy}
          onChange={(checked) => void onShare(checked)}
        />
      )}
      <p className="text-muted-foreground text-xs">
        PDF, JPEG, PNG or WebP, up to {formatSize(PROOF_MAX_BYTES)}.
      </p>
      <Refusal message={error} />
      {proof && canView && (
        <ProofViewer despatchNo={d.despatchNo} open={viewing} onOpenChange={setViewing} />
      )}
      {past && (
        <ProofViewer
          despatchNo={d.despatchNo}
          past={past}
          open
          onOpenChange={(open) => !open && setPast(null)}
        />
      )}
      <ProofEmails despatch={d} />
    </div>
  );
}

/**
 * Emailing the customer their copy of the proof of delivery (docs/transport.md, "Emailing the
 * proof of delivery"): only for a delivery our driver confirmed in driver mode, never a
 * carrier's scan. An all-good one goes by itself to a customer switched on; "Email proof of
 * delivery" sends one that was short, damaged or refused once the office has spoken to the
 * customer, or sends one again. Each email, and each attempt that did not go out, is listed.
 */
function ProofEmails({ despatch: d }: { readonly despatch: DespatchDetail }) {
  const send = useSave(emailProofOfDeliveryAtom, [despatchKey], stockErrors);
  const { canCall } = useAccess();
  const emailing = d.proofEmailing;
  if (!emailing.hasCustomerCopy && emailing.emails.length === 0) return null;
  const canSend =
    canCall("emailProofOfDelivery") &&
    emailing.hasCustomerCopy &&
    emailing.customerOn &&
    d.status === "confirmed";

  const onSend = async () => {
    const answer = await send.run({ despatchNo: d.despatchNo });
    if (!answer) return;
    const { outcome, recipients, detail } = answer.value.email;
    if (outcome === "sent") toast.success(`Proof of delivery emailed${toWhom(recipients)}`);
    else send.refuse(detail || "The email did not go out.");
  };

  return (
    <section aria-label="Proof of delivery emails" className="space-y-2 border-t pt-3">
      <h3 className="text-sm font-medium">Emailed to the customer</h3>
      {emailing.hasCustomerCopy && (
        <p className="text-muted-foreground text-sm">
          {!emailing.customerOn
            ? `${d.customerName} isn't set to get proof of delivery by email. Switch on Email proof of delivery on the customer to send it.`
            : emailing.recipient === null
              ? "No email address on the delivery address or the order's contact."
              : `Goes to ${emailing.recipient || "the delivery address's contact"}, with the signature only (no photo).`}
        </p>
      )}
      {emailing.emails.length > 0 && (
        <ul className="grid gap-2" aria-label="Proof of delivery email log">
          {[...emailing.emails].reverse().map((e) => (
            <ProofEmailEntry key={e.id} email={e} />
          ))}
        </ul>
      )}
      {canSend && (
        <Button variant="outline" size="sm" disabled={send.busy} onClick={onSend}>
          {send.busy ? <Loader2Icon className="animate-spin" /> : <SendIcon />}
          Email proof of delivery
        </Button>
      )}
      <Refusal message={send.error} />
    </section>
  );
}

const toWhom = (recipients: ReadonlyArray<string>) =>
  recipients.length > 0 ? ` to ${recipients.join(", ")}` : "";

function ProofEmailEntry({ email: e }: { readonly email: ProofEmail }) {
  const sent = e.outcome === "sent";
  return (
    <li className="grid gap-0.5 rounded-lg border px-3 py-2 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        {sent ? (
          <MailIcon className="text-muted-foreground size-3.5" />
        ) : (
          <MailWarningIcon className="text-warning-ink size-3.5" />
        )}
        <span className="font-medium">
          {sent
            ? `Emailed${toWhom(e.recipients)}`
            : e.outcome === "failed"
              ? "Not emailed: Microsoft refused it"
              : "Not emailed"}
        </span>
        <StatusBadge tone="neutral">{e.automatic ? "Automatic" : "Sent by hand"}</StatusBadge>
      </p>
      {e.detail && <p className="text-muted-foreground">{e.detail}</p>}
      <p className="text-muted-foreground text-xs">
        {dateTime(e.sentAt)}
        {!e.automatic && e.sentByName && <> · by {e.sentByName}</>}
      </p>
    </li>
  );
}

/** Stands in for the pallet sizes for staff who can't see stock: no request. */
const NO_SIZES: ReturnType<typeof palletSizesAtom> = Atom.make(AsyncResult.success([]));

/**
 * What became of the goods: the delivery that stands, or that they came back and wait for
 * another trip, then the records before it (docs/transport.md, "Changing a delivery").
 */
function DeliveryRecord({
  despatch: d,
  onView,
}: {
  readonly despatch: DespatchDetail;
  readonly onView: (past: PastDelivery) => void;
}) {
  const { can, canCall } = useAccess();
  const [changing, setChanging] = useState(false);
  const back = cameBack(d);
  const standing = d.delivery ?? back;
  const earlier = d.pastDeliveries.filter((p) => p.id !== back?.id);
  // Its trip's day has come and no outcome is in: it can be told from here that it came back.
  const out =
    d.status === "confirmed" &&
    d.delivery === null &&
    d.tripNo !== null &&
    d.tripDate !== null &&
    d.tripDate <= todayIso();
  const ourTruck = d.deliveryMethod === "own_truck" && !d.supplierDelivers;
  // A carrier's load, a customer pickup or a drop-ship has no driver of ours to record it.
  const mayRecord =
    d.status === "confirmed" &&
    d.delivery === null &&
    d.tripNo === null &&
    !ourTruck &&
    canCall("recordDeliveryWithoutTrip");
  const seesSizes = canCall("listPalletSizes");
  const stocked = AsyncResult.getOrElse(
    useAtomValue(seesSizes ? palletSizesAtom() : NO_SIZES),
    () => [],
  );
  const sizes: ReadonlyArray<PalletSizeChoice> = stocked.filter((size) => size.stocked);
  /** The BOL's lines as a delivery counts them. */
  const lines: ReadonlyArray<StopLine> = d.lines.map((l) => ({
    despatchLineId: l.id,
    partNo: l.partNo,
    description: l.description,
    quantity: l.quantity,
  }));
  if (standing === null && earlier.length === 0 && !out && !mayRecord) return null;
  return (
    <>
      {d.delivery && (
        <DriverRecord
          delivery={d.delivery}
          // A driver's stop is always signed for; a pickup only when the receipt was drawn here.
          signed={signedOnScreen(d)}
          lines={lines}
          sizes={sizes}
        />
      )}
      {back && (
        <section
          aria-label="Not delivered"
          className="bg-warning-soft space-y-1 rounded-md px-3 py-2 text-sm"
        >
          <p className="flex flex-wrap items-center gap-2">
            <StatusBadge tone="warning">{DELIVERY_OUTCOME_LABELS.not_delivered}</StatusBadge>
            <span>
              {d.tripNo !== null ? (
                `Going again ${d.tripDate === null ? "" : `${formatDate(d.tripDate)} `}on ${tripLabel(d.tripNo)}`
              ) : ourTruck ? (
                <>
                  Waiting for another trip:{" "}
                  <Link to="/trips" className="underline">
                    put it on one
                  </Link>
                </>
              ) : (
                "Came back"
              )}
            </span>
          </p>
          <p className="whitespace-pre-wrap">{back.note}</p>
          <RecordedLine delivery={back} signed={false} />
        </section>
      )}
      {mayRecord && <RecordDeliveryButton despatch={d} lines={lines} sizes={sizes} />}
      {out && d.tripNo !== null && can("despatch.edit") && (
        <NotDeliveredButton
          tripNo={d.tripNo}
          despatchNo={d.despatchNo}
          customerName={d.customerName}
        />
      )}
      {standing &&
        d.status === "confirmed" &&
        can("despatch.edit") &&
        (back === null || d.tripNo === null) && (
          <>
            <Button variant="outline" size="sm" onClick={() => setChanging(true)}>
              <PencilIcon />
              Correct delivery record
            </Button>
            <ChangeDeliveryDialog
              despatchNo={d.despatchNo}
              delivery={standing}
              lines={lines}
              sizes={sizes}
              emailed={
                d.delivery !== null && d.proofEmailing.emails.some((e) => e.outcome === "sent")
              }
              open={changing}
              onOpenChange={setChanging}
            />
          </>
        )}
      {earlier.length > 0 && (
        <section aria-label="Earlier delivery records" className="space-y-2">
          <h3 className="text-sm font-medium">Earlier records</h3>
          <ul className="grid gap-2">
            {earlier.map((p) => (
              <li key={p.id} className="space-y-1 rounded-lg border px-3 py-2 text-sm">
                <p className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone="neutral">{DELIVERY_OUTCOME_LABELS[p.outcome]}</StatusBadge>
                  {p.receiverName && (
                    <span>
                      {receiverLabel(p.outcome)} {p.receiverName}
                    </span>
                  )}
                </p>
                {p.note && <p className="whitespace-pre-wrap">{p.note}</p>}
                <CountedLines delivery={p} lines={lines} sizes={sizes} />
                <RecordedLine delivery={p} signed={p.hasReceipt} />
                {p.replacedAt && (
                  <p className="text-muted-foreground text-xs">
                    Changed {dateTime(p.replacedAt)}
                    {p.replacedBy && <> · by {p.replacedBy}</>}
                    {p.replacedReason && <> · {p.replacedReason}</>}
                  </p>
                )}
                {p.hasReceipt && can("contacts.view") && (
                  <Button variant="ghost" size="sm" onClick={() => onView(p)}>
                    <EyeIcon />
                    View its receipt
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** A driver's record that took longer than this to arrive says when it did: it waited on the phone. */
const WAITED_MS = 15 * 60_000;

/**
 * When, by whom, on which trip and where a delivery was recorded. It says "signed" only when
 * somebody signed on screen: the office records a carrier's load without a signature.
 */
function RecordedLine({
  delivery,
  signed,
}: {
  readonly delivery: StopDelivery;
  readonly signed: boolean;
}) {
  return (
    <p className="text-muted-foreground text-xs">
      {delivery.outcome === "not_delivered"
        ? "Tried"
        : signed
          ? "Signed"
          : delivery.outcome === "refused"
            ? "Refused"
            : "Delivered"}{" "}
      {dateTime(delivery.capturedAt)}
      {delivery.tripNo !== null &&
        delivery.recordedAt.getTime() - delivery.capturedAt.getTime() > WAITED_MS &&
        ` (reached the office ${dateTime(delivery.recordedAt)})`}
      {delivery.recordedBy && (
        <>
          {" "}
          · {signed ? "by" : "recorded by"} {delivery.recordedBy}
        </>
      )}
      {delivery.tripNo !== null && <> · {tripLabel(delivery.tripNo)}</>}
      {delivery.location && (
        <>
          {" · "}
          <a
            className="underline"
            href={`https://www.google.com/maps/search/?api=1&query=${delivery.location.lat},${delivery.location.lng}`}
            target="_blank"
            rel="noreferrer"
          >
            {signed ? "where it was signed" : "where it was"}
          </a>
        </>
      )}
    </p>
  );
}

/** Somebody signed on screen: our driver's record, or one whose proof is that receipt. */
export const signedOnScreen = (d: Pick<DespatchDetail, "delivery" | "proofOfDelivery">) =>
  (d.delivery !== null && d.delivery.tripNo !== null) || d.proofOfDelivery?.customerMaySee === null;

/** What was recorded at the door, by our driver or the office (docs/transport.md). */
function DriverRecord({
  delivery,
  signed,
  lines,
  sizes,
}: {
  readonly delivery: StopDelivery;
  readonly signed: boolean;
  readonly lines: ReadonlyArray<StopLine>;
  readonly sizes: ReadonlyArray<PalletSizeChoice>;
}) {
  return (
    <section aria-label="Delivery" className="bg-muted/50 space-y-1 rounded-md px-3 py-2 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <StatusBadge tone={delivery.outcome === "delivered" ? "success" : "warning"}>
          {DELIVERY_OUTCOME_LABELS[delivery.outcome]}
        </StatusBadge>
        {delivery.receiverName && (
          <span>
            {receiverLabel(delivery.outcome)}{" "}
            <span className="font-medium">{delivery.receiverName}</span>
          </span>
        )}
      </p>
      {delivery.note && <p className="whitespace-pre-wrap">{delivery.note}</p>}
      <CountedLines delivery={delivery} lines={lines} sizes={sizes} />
      <RecordedLine delivery={delivery} signed={signed} />
    </section>
  );
}

function ProofViewer({
  despatchNo,
  past,
  open,
  onOpenChange,
}: {
  readonly despatchNo: number;
  /** A record changed since: its receipt, not the BOL's proof. */
  readonly past?: PastDelivery;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHead
          title={past ? `Receipt signed ${dateTime(past.capturedAt)}` : "Proof of delivery"}
        >
          BOL {despatchNo}
        </DialogHead>
        {open && <ProofFile despatchNo={despatchNo} past={past} />}
      </DialogContent>
    </Dialog>
  );
}

function ProofFile({
  despatchNo,
  past,
}: {
  readonly despatchNo: number;
  readonly past: PastDelivery | undefined;
}) {
  const result = useAtomValue(
    past ? pastReceiptAtom(despatchNo, past.id) : proofOfDeliveryAtom(despatchNo),
  );
  if (AsyncResult.isSuccess(result)) return <ProofPreview file={result.value} />;
  if (AsyncResult.isFailure(result)) {
    return <p className="text-critical-ink text-sm">Couldn't load the proof of delivery.</p>;
  }
  return <Skeleton className="h-[60vh] w-full" />;
}

function ProofPreview({ file }: { readonly file: ProofOfDeliveryFile }) {
  const url = useMemo(
    () =>
      URL.createObjectURL(
        new Blob([file.data as Uint8Array<ArrayBuffer>], { type: file.contentType }),
      ),
    [file],
  );
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return (
    <>
      {file.contentType === "application/pdf" ? (
        <iframe title={file.fileName} src={url} className="h-[60vh] w-full rounded-md border" />
      ) : (
        <img
          src={url}
          alt={file.fileName}
          className="max-h-[60vh] w-full rounded-md border object-contain"
        />
      )}
      <DialogFooter>
        <Button asChild variant="outline">
          <a href={url} download={file.fileName}>
            <DownloadIcon />
            Download
          </a>
        </Button>
      </DialogFooter>
    </>
  );
}
