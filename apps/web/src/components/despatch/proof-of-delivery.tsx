import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  cameBack,
  DELIVERY_OUTCOME_LABELS,
  type DespatchDetail,
  type PastDelivery,
  PROOF_MAX_BYTES,
  type ProofContentType,
  type ProofEmail,
  type ProofOfDeliveryFile,
  type StopDelivery,
  tripLabel,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  DownloadIcon,
  EyeIcon,
  FileCheckIcon,
  Loader2Icon,
  MailIcon,
  MailWarningIcon,
  PencilIcon,
  SendIcon,
  UploadIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/app/page";
import {
  ChangeDeliveryDialog,
  NotDeliveredButton,
} from "@/components/delivery/delivery-record-dialogs";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { dateTime, todayIso } from "@/lib/format";
import {
  despatchKey,
  emailProofOfDeliveryAtom,
  pastReceiptAtom,
  proofOfDeliveryAtom,
  uploadProofOfDeliveryAtom,
} from "@/rpc/despatch";

/**
 * The signed proof of delivery for a despatch note (go-live questionnaire D6): a scan or a
 * photo of the signed bill of lading, uploaded after delivery, viewed or downloaded later.
 */

const ACCEPTED: ReadonlyArray<ProofContentType> = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
];
const ACCEPT_ATTRIBUTE = ACCEPTED.join(",");

/** Photos above this size are shrunk in the browser before they are sent. */
const SHRINK_ABOVE_BYTES = 1.5 * 1024 * 1024;
/** The longest side of a shrunk photo, in pixels: a signed page stays easy to read. */
const SHRINK_TO_PX = 2200;

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const isAccepted = (type: string): type is ProofContentType =>
  (ACCEPTED as ReadonlyArray<string>).includes(type);

/**
 * A phone photo is often several megabytes: re-encode a large one as a JPEG no bigger than
 * `SHRINK_TO_PX` on its longest side. PDFs and small images go as they are, and so does a
 * photo the browser cannot decode.
 */
async function shrinkPhoto(file: File): Promise<{ blob: Blob; type: ProofContentType }> {
  const type = file.type as ProofContentType;
  if (type === "application/pdf" || file.size <= SHRINK_ABOVE_BYTES) return { blob: file, type };
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, SHRINK_TO_PX / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d");
    if (!context) return { blob: file, type };
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85),
    );
    return blob && blob.size < file.size ? { blob, type: "image/jpeg" } : { blob: file, type };
  } catch {
    return { blob: file, type };
  }
}

const jpegName = (name: string) => `${name.replace(/\.[^.]+$/, "")}.jpg`;

export function ProofOfDeliveryPanel({ despatch: d }: { readonly despatch: DespatchDetail }) {
  const upload = useAtomSet(uploadProofOfDeliveryAtom, { mode: "promiseExit" });
  const access = useAccess();
  const canUpload = access.canCall("uploadProofOfDelivery");
  // The signed scan shows the consignee's address: the server sends it only with contacts.view.
  const canView = access.can("contacts.view");
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState(false);
  /** The changed record whose receipt is open. */
  const [past, setPast] = useState<PastDelivery | null>(null);
  const proof = d.proofOfDelivery;

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (!isAccepted(file.type)) {
      setError("Choose a PDF or a photo (JPEG, PNG or WebP).");
      return;
    }
    setBusy(true);
    try {
      const { blob, type } = await shrinkPhoto(file);
      if (blob.size > PROOF_MAX_BYTES) {
        setError(
          `The file is ${formatSize(blob.size)}; a proof of delivery can be at most ${formatSize(PROOF_MAX_BYTES)}. Scan it at a lower resolution.`,
        );
        return;
      }
      const exit = await upload({
        payload: {
          despatchNo: d.despatchNo,
          fileName: (type === file.type ? file.name : jpegName(file.name)).slice(0, 200),
          contentType: type,
          data: new Uint8Array(await blob.arrayBuffer()),
        },
        reactivityKeys: [despatchKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Proof of delivery saved for BOL ${d.despatchNo}`);
      } else {
        setError(mutationErrorMessage(exit.cause));
      }
    } finally {
      setBusy(false);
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
      ) : (
        <div className="flex items-center gap-2 text-sm">
          <StatusBadge tone="warning">Missing</StatusBadge>
          <span className="text-muted-foreground">
            No signed proof of delivery yet. Upload a scan or photo once the goods arrive.
          </span>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {proof && canView && (
          <Button type="button" variant="outline" size="sm" onClick={() => setViewing(true)}>
            <EyeIcon />
            View proof of delivery
          </Button>
        )}
        {canUpload && (
          <Button
            type="button"
            variant={proof ? "ghost" : "default"}
            size="sm"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            {busy ? <Loader2Icon className="animate-spin" /> : <UploadIcon />}
            {proof ? "Replace…" : "Upload proof of delivery…"}
          </Button>
        )}
      </div>
      <p className="text-muted-foreground text-xs">
        PDF, JPEG, PNG or WebP, up to {formatSize(PROOF_MAX_BYTES)}.
      </p>
      {error && (
        <p role="alert" className="bg-critical-soft text-critical-ink rounded-md px-3 py-2 text-sm">
          {error}
        </p>
      )}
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
  const send = useAtomSet(emailProofOfDeliveryAtom, { mode: "promiseExit" });
  const access = useAccess();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const emailing = d.proofEmailing;
  if (!emailing.hasCustomerCopy && emailing.emails.length === 0) return null;
  const canSend =
    access.canCall("emailProofOfDelivery") &&
    emailing.hasCustomerCopy &&
    emailing.customerOn &&
    d.status === "confirmed";

  const onSend = async () => {
    setError(null);
    setBusy(true);
    try {
      const exit = await send({
        payload: { despatchNo: d.despatchNo },
        reactivityKeys: [despatchKey],
      });
      if (Exit.isFailure(exit)) {
        setError(mutationErrorMessage(exit.cause));
      } else if (exit.value.email.outcome === "sent") {
        toast.success(
          `Proof of delivery emailed${exit.value.email.recipients.length > 0 ? ` to ${exit.value.email.recipients.join(", ")}` : ""}`,
        );
      } else {
        setError(exit.value.email.detail || "The email did not go out.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Proof of delivery emails" className="space-y-2 border-t pt-3">
      <h3 className="text-sm font-medium">Emailed to the customer</h3>
      {emailing.hasCustomerCopy && !emailing.customerOn && (
        <p className="text-muted-foreground text-sm">
          {d.customerName} isn't set to get proof of delivery by email. Switch on Email proof of
          delivery on the customer to send it.
        </p>
      )}
      {emailing.hasCustomerCopy && emailing.customerOn && (
        <p className="text-muted-foreground text-sm">
          {emailing.recipient === null
            ? "No email address on the delivery address or the order's contact."
            : emailing.recipient
              ? `Goes to ${emailing.recipient}, with the signature only (no photo).`
              : "Goes to the delivery address's contact, with the signature only (no photo)."}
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
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onSend}>
          {busy ? <Loader2Icon className="animate-spin" /> : <SendIcon />}
          Email proof of delivery
        </Button>
      )}
      {error && (
        <p role="alert" className="bg-critical-soft text-critical-ink rounded-md px-3 py-2 text-sm">
          {error}
        </p>
      )}
    </section>
  );
}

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
            ? `Emailed${e.recipients.length > 0 ? ` to ${e.recipients.join(", ")}` : ""}`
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
  const { can } = useAccess();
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
  if (standing === null && earlier.length === 0 && !out) return null;
  return (
    <>
      {d.delivery && <DriverRecord delivery={d.delivery} />}
      {back && (
        <section
          aria-label="Not delivered"
          className="bg-warning-soft space-y-1 rounded-md px-3 py-2 text-sm"
        >
          <p className="flex flex-wrap items-center gap-2">
            <StatusBadge tone="warning">{DELIVERY_OUTCOME_LABELS.not_delivered}</StatusBadge>
            <span>
              {d.tripNo !== null ? (
                `Going again on ${tripLabel(d.tripNo)}`
              ) : d.deliveryMethod === "own_truck" ? (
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
          <RecordedLine delivery={back} />
        </section>
      )}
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
            <Button type="button" variant="outline" size="sm" onClick={() => setChanging(true)}>
              <PencilIcon />
              Correct delivery record
            </Button>
            <ChangeDeliveryDialog
              despatchNo={d.despatchNo}
              delivery={standing}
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
                  {p.receiverName && <span>Received by {p.receiverName}</span>}
                </p>
                {p.note && <p className="whitespace-pre-wrap">{p.note}</p>}
                <RecordedLine delivery={p} />
                {p.replacedAt && (
                  <p className="text-muted-foreground text-xs">
                    Changed {dateTime(p.replacedAt)}
                    {p.replacedBy && <> · by {p.replacedBy}</>}
                    {p.replacedReason && <> · {p.replacedReason}</>}
                  </p>
                )}
                {p.hasReceipt && can("contacts.view") && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => onView(p)}>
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

/** When, by whom, on which trip and where a delivery was recorded. */
function RecordedLine({ delivery }: { readonly delivery: StopDelivery }) {
  return (
    <p className="text-muted-foreground text-xs">
      {delivery.outcome === "not_delivered" ? "Tried" : "Signed"} {dateTime(delivery.capturedAt)}
      {delivery.recordedBy && <> · by {delivery.recordedBy}</>}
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
            {delivery.outcome === "not_delivered" ? "where it was" : "where it was signed"}
          </a>
        </>
      )}
    </p>
  );
}

/** What the driver recorded at the door in driver mode (docs/transport.md, "Driver mode"). */
function DriverRecord({ delivery }: { readonly delivery: StopDelivery }) {
  const exception = delivery.outcome !== "delivered";
  return (
    <section aria-label="Delivery" className="bg-muted/50 space-y-1 rounded-md px-3 py-2 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <StatusBadge tone={exception ? "warning" : "success"}>
          {DELIVERY_OUTCOME_LABELS[delivery.outcome]}
        </StatusBadge>
        {delivery.receiverName && (
          <span>
            Received by <span className="font-medium">{delivery.receiverName}</span>
          </span>
        )}
      </p>
      {delivery.note && <p className="whitespace-pre-wrap">{delivery.note}</p>}
      <RecordedLine delivery={delivery} />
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
        <DialogHeader>
          <DialogTitle>
            {past ? `Receipt signed ${dateTime(past.capturedAt)}` : "Proof of delivery"}
          </DialogTitle>
          <DialogDescription>BOL {despatchNo}</DialogDescription>
        </DialogHeader>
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
