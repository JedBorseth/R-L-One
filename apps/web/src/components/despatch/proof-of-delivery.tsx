import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  DELIVERY_OUTCOME_LABELS,
  type DespatchDetail,
  PROOF_MAX_BYTES,
  type ProofContentType,
  type ProofOfDeliveryFile,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { DownloadIcon, EyeIcon, FileCheckIcon, Loader2Icon, UploadIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/app/page";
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
import { dateTime } from "@/lib/format";
import { despatchKey, proofOfDeliveryAtom, uploadProofOfDeliveryAtom } from "@/rpc/despatch";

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
      {d.delivery && <DriverRecord delivery={d.delivery} />}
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
    </div>
  );
}

/** What the driver recorded at the door in driver mode (docs/transport.md, "Driver mode"). */
function DriverRecord({
  delivery,
}: {
  readonly delivery: NonNullable<DespatchDetail["delivery"]>;
}) {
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
      <p className="text-muted-foreground text-xs">
        Signed {dateTime(delivery.capturedAt)}
        {delivery.recordedBy && <> · by {delivery.recordedBy}</>}
        {delivery.tripNo !== null && <> · RT-{delivery.tripNo}</>}
        {delivery.location && (
          <>
            {" · "}
            <a
              className="underline"
              href={`https://www.google.com/maps/search/?api=1&query=${delivery.location.lat},${delivery.location.lng}`}
              target="_blank"
              rel="noreferrer"
            >
              where it was signed
            </a>
          </>
        )}
      </p>
    </section>
  );
}

function ProofViewer({
  despatchNo,
  open,
  onOpenChange,
}: {
  readonly despatchNo: number;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Proof of delivery</DialogTitle>
          <DialogDescription>BOL {despatchNo}</DialogDescription>
        </DialogHeader>
        {open && <ProofFile despatchNo={despatchNo} />}
      </DialogContent>
    </Dialog>
  );
}

function ProofFile({ despatchNo }: { readonly despatchNo: number }) {
  const result = useAtomValue(proofOfDeliveryAtom(despatchNo));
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
