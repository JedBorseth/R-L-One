import { useAtomValue } from "@effect/atom-react";
import { type Attachment, attachmentPreview, attachmentUrl } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  DownloadIcon,
  FileIcon,
  FileImageIcon,
  FileTextIcon,
  OctagonAlertIcon,
  RulerIcon,
  XIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { drawingLabel } from "@/components/app/drawing-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { attachmentsQuery } from "@/rpc/attachments";
import { cadMismatch, extension, isCad } from "./cad";
import { lastKnown } from "./live";
import { card, pressCard } from "./touch";
import { ZoomPane } from "./zoom";

/** Where a file hangs: the item, the job, the die or the plate set. */
const SOURCE_LABEL = {
  item: "Item file",
  job: "Job file",
  die: "Die file",
  plate: "Plate file",
} as const;

interface JobFile {
  readonly file: Attachment;
  readonly source: keyof typeof SOURCE_LABEL;
}

/**
 * The CAD is followed above all else, so it comes first, and one that is older than the item
 * version the job makes, or names another revision, tells the operator to stop and ask.
 */
export function JobFiles({
  woNo,
  specNo,
  versionNo,
  versionCreatedAt,
  dieToolingId,
  plateToolingId,
}: {
  readonly woNo: number;
  readonly specNo: string | null;
  readonly versionNo: number | null;
  readonly versionCreatedAt: Date | null;
  readonly dieToolingId: number | null;
  readonly plateToolingId: number | null;
}) {
  const specFiles = useFiles("spec", specNo);
  const jobFiles = useFiles("job", woNo);
  const dieFiles = useFiles("tooling", dieToolingId);
  const plateFiles = useFiles("tooling", plateToolingId);
  const [viewing, setViewing] = useState<Attachment | null>(null);
  if (!specFiles || !jobFiles || !dieFiles || !plateFiles) {
    return <Skeleton className="h-28 rounded-2xl" />;
  }
  const tagged = (files: ReadonlyArray<Attachment>, source: JobFile["source"]) =>
    files.map((file) => ({ file, source }));
  // The approved CAD first, then the other CADs, drawings the browser shows, the rest, and old
  // revisions last.
  const rank = (file: Attachment) =>
    file.drawingStatus === "old"
      ? -1
      : (isCad(file) ? (file.drawingStatus === "current" ? 6 : 2) : 0) +
        (attachmentPreview(file.contentType) !== null ? 1 : 0);
  // An item's original quote files are for the office, not the machine (Trello card 115).
  const itemFiles = specFiles.filter((f) => !f.originalQuote);
  const files: ReadonlyArray<JobFile> = [
    ...tagged(itemFiles, "item"),
    // A photo of a problem shows under the problem: it is nothing to run the job from.
    ...tagged(
      jobFiles.filter((f) => !f.problemPhoto),
      "job",
    ),
    ...tagged(dieFiles, "die"),
    ...tagged(plateFiles, "plate"),
  ].sort((a, b) => rank(b.file) - rank(a.file));
  if (files.length === 0) return null;
  const item = { versionNo, versionCreatedAt };
  const itemNo = specNo === null ? null : itemNumber(specNo, versionNo);
  // An old revision is never the one to follow (Trello card 114): it is listed, marked old.
  const cads = files.filter((f) => isCad(f.file) && f.file.drawingStatus !== "old");
  // Only the item's CAD follows its versions; a die's or a plate's is the tool's own. One
  // approved as the current revision was checked by the office.
  const mismatched = cads
    .filter((f) => f.source === "item" && f.file.drawingStatus !== "current")
    .map((f) => ({ ...f, why: cadMismatch(f.file, item) }))
    .filter((f) => f.why !== null);
  const stop = mismatched.length > 0;
  // The banner opens the current, approved CAD: the die's first, then the item's.
  const current = cads.filter((f) => f.file.drawingStatus === "current");
  const approved = current.find((f) => f.source === "die") ?? current[0];
  const openable = approved ?? cads.find((f) => attachmentPreview(f.file.contentType) !== null);
  return (
    <section aria-label="CAD and drawings" className={cn(card, "space-y-4 p-5")}>
      {cads.length > 0 && (
        <div
          role="note"
          data-testid="cad-banner"
          className={cn(
            "flex flex-wrap items-center gap-4 rounded-xl p-4",
            stop ? "bg-critical-soft text-critical-ink" : "bg-info-soft text-info-ink",
          )}
        >
          {stop ? (
            <OctagonAlertIcon className="size-9 shrink-0" />
          ) : (
            <RulerIcon className="size-9 shrink-0" />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-2xl font-semibold">
              This job has a CAD. Follow the CAD above all else.
            </p>
            {stop ? (
              mismatched.map((f) => (
                <p key={f.file.id} className="text-lg font-medium">
                  Stop and ask the office before you run: {f.file.fileName} may be an old CAD.{" "}
                  {f.why}
                </p>
              ))
            ) : approved ? (
              <p className="text-lg" data-testid="cad-banner-approved">
                Approved {drawingLabel(approved.file)}: {approved.file.fileName} (
                {SOURCE_LABEL[approved.source].toLowerCase()}
                {approved.file.approvedBy && `, approved by ${approved.file.approvedBy}`}
                {approved.file.approvedAt && ` ${formatDate(approved.file.approvedAt)}`})
                {itemNo !== null && ` · Item ${itemNo}`}
              </p>
            ) : (
              <p className="text-lg">
                {cads.length === 1
                  ? `${SOURCE_LABEL[cads[0]!.source]}: ${cads[0]!.file.fileName}`
                  : `${cads.length} CAD files below.`}
                {itemNo !== null && ` · Item ${itemNo}`}
              </p>
            )}
          </div>
          {openable &&
            (attachmentPreview(openable.file.contentType) !== null ? (
              <button
                type="button"
                onClick={() => setViewing(openable.file)}
                className="bg-card text-foreground h-14 shrink-0 rounded-xl border px-5 text-lg font-semibold active:scale-[0.98]"
              >
                Open the CAD
              </button>
            ) : (
              <a
                href={attachmentUrl(openable.file.id, { download: true })}
                download={openable.file.fileName}
                className="bg-card text-foreground inline-flex h-14 shrink-0 items-center rounded-xl border px-5 text-lg font-semibold active:scale-[0.98]"
              >
                Download the CAD
              </a>
            ))}
        </div>
      )}
      <div>
        <h3 className="mb-3 text-xl font-semibold">CAD and drawings</h3>
        <ul className="grid gap-2 sm:grid-cols-2">
          {files.map((f) => (
            <li key={f.file.id}>
              <FileButton {...f} onView={() => setViewing(f.file)} />
            </li>
          ))}
        </ul>
      </div>
      {viewing && <FileScreen file={viewing} onClose={() => setViewing(null)} />}
    </section>
  );
}

/** A file to open, or to download where the tablet can't show it. */
function FileButton({ file, source, onView }: JobFile & { readonly onView: () => void }) {
  const preview = attachmentPreview(file.contentType);
  const old = file.drawingStatus === "old";
  const cad = isCad(file) && !old;
  const Icon = preview === "image" ? FileImageIcon : preview === "pdf" ? FileTextIcon : FileIcon;
  const from = SOURCE_LABEL[source].toLowerCase();
  const detail = [
    old
      ? `Old revision, don't use · ${from}`
      : cad
        ? `${drawingLabel(file) ?? "CAD"} · ${from}`
        : SOURCE_LABEL[source],
    file.note,
    `added ${formatDate(file.uploadedAt)}`,
  ]
    .filter(Boolean)
    .join(" · ");
  const what = (
    <>
      <Icon
        className={cn("size-8 shrink-0", preview ? "text-info-ink" : "text-muted-foreground")}
      />
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block truncate text-lg font-semibold",
            old && "text-muted-foreground line-through",
          )}
        >
          {file.fileName}
        </span>
        <span className={cn("text-muted-foreground block text-base", preview && "truncate")}>
          {preview
            ? `${detail} · press to open`
            : `${detail}. ${extension(file.fileName)} can't be shown here: download, or open on a PC`}
        </span>
      </span>
    </>
  );
  return preview ? (
    <button
      type="button"
      onClick={onView}
      className={cn(
        pressCard,
        "bg-info-soft flex w-full items-center gap-3 p-4",
        cad && "ring-info-ink ring-2",
      )}
    >
      {what}
    </button>
  ) : (
    <a
      href={attachmentUrl(file.id, { download: true })}
      download={file.fileName}
      className={cn(pressCard, "flex w-full items-center gap-3 p-4")}
    >
      {what}
      <DownloadIcon className="text-muted-foreground size-6 shrink-0" />
    </a>
  );
}

const noFiles = attachmentsQuery("job", "0");

/** A record's files, `[]` for none, `undefined` until they first arrive. */
const useFiles = (kind: "spec" | "job" | "tooling", key: string | number | null) => {
  const atom = useMemo(
    () => (key === null ? noFiles : attachmentsQuery(kind, String(key))),
    [kind, key],
  );
  const result = useAtomValue(atom);
  if (key === null) return [];
  // A file list that won't load leaves the rest of the job to read.
  return lastKnown(result)?.value ?? (AsyncResult.isFailure(result) ? [] : undefined);
};

/** A PDF or picture over the whole screen, to read at the machine, zoomed as far as needed. */
function FileScreen({
  file,
  onClose,
}: {
  readonly file: Attachment;
  readonly onClose: () => void;
}) {
  const url = attachmentUrl(file.id);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="flex h-dvh max-h-dvh w-screen max-w-none flex-col gap-0 rounded-none border-0 p-0 sm:max-w-none"
      >
        <div className="flex shrink-0 items-center gap-3 border-b px-4 py-2">
          <DialogTitle className="min-w-0 flex-1 truncate text-xl font-semibold">
            {file.fileName}
          </DialogTitle>
          <Button asChild variant="outline" className="h-14 rounded-xl px-4 text-lg">
            <a href={attachmentUrl(file.id, { download: true })} download={file.fileName}>
              <DownloadIcon className="size-6" />
              Download
            </a>
          </Button>
          <Button
            variant="outline"
            className="h-14 rounded-xl px-5 text-lg font-semibold"
            onClick={onClose}
          >
            <XIcon className="size-6" />
            Close
          </Button>
        </div>
        {attachmentPreview(file.contentType) === "pdf" ? (
          <iframe title={file.fileName} src={url} className="min-h-0 w-full flex-1" />
        ) : (
          <ZoomPane
            label="picture"
            className="min-h-0 flex-1 [&>[data-testid=zoom-pane]]:rounded-none"
          >
            <img src={url} alt={file.fileName} className="mx-auto h-full w-auto object-contain" />
          </ZoomPane>
        )}
      </DialogContent>
    </Dialog>
  );
}
