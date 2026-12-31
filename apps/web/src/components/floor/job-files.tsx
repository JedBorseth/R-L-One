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
import { cadMismatch, isCad } from "./cad";
import { lastKnown } from "./live";
import { card, pressCard } from "./touch";
import { ZoomPane } from "./zoom";

const extension = (fileName: string) => fileName.split(".").pop()?.toUpperCase() ?? "";

/** Where a file hangs: the item, the job, the die or the plate set. */
type Source = "item" | "job" | "die" | "plate";
const SOURCE_LABEL: Record<Source, string> = {
  item: "Item file",
  job: "Job file",
  die: "Die file",
  plate: "Plate file",
};

/**
 * The CAD and other drawings for the job (Trello card 102): the files on its item, on the job,
 * and on its die and plate set. A CAD is said loud at the top: it is followed above all else.
 * An item CAD older than the item version the job makes, or naming another revision, tells the
 * operator to stop and ask, so an old CAD isn't followed. A PDF or a picture opens over the
 * whole screen; other files (DXF, ArtiosCAD) can't be shown on a tablet, so they only download.
 * Nothing shows while there is no file.
 */
export function JobFiles({
  woNo,
  specNo,
  versionNo = null,
  versionCreatedAt = null,
  dieToolingId = null,
  plateToolingId = null,
}: {
  readonly woNo: number;
  readonly specNo: string | null;
  readonly versionNo?: number | null;
  readonly versionCreatedAt?: Date | null;
  readonly dieToolingId?: number | null;
  readonly plateToolingId?: number | null;
}) {
  const specAtom = useMemo(
    () => (specNo === null ? null : attachmentsQuery("spec", specNo)),
    [specNo],
  );
  const jobAtom = useMemo(() => attachmentsQuery("job", String(woNo)), [woNo]);
  const dieAtom = useMemo(
    () => (dieToolingId === null ? null : attachmentsQuery("tooling", String(dieToolingId))),
    [dieToolingId],
  );
  const plateAtom = useMemo(
    () => (plateToolingId === null ? null : attachmentsQuery("tooling", String(plateToolingId))),
    [plateToolingId],
  );
  const specFiles = useFiles(specAtom);
  const jobFiles = useFiles(jobAtom);
  const dieFiles = useFiles(dieAtom);
  const plateFiles = useFiles(plateAtom);
  const [viewing, setViewing] = useState<Attachment | null>(null);
  if (
    specFiles === undefined ||
    jobFiles === undefined ||
    dieFiles === undefined ||
    plateFiles === undefined
  ) {
    return <Skeleton className="h-28 rounded-2xl" />;
  }
  const tagged = (files: ReadonlyArray<Attachment>, source: Source) =>
    files.map((file) => ({ file, source }));
  // CADs first, then drawings the browser shows, then the rest.
  // The approved CAD first, old revisions last.
  const rank = (file: Attachment) =>
    file.drawingStatus === "old"
      ? -1
      : (file.drawingStatus === "current" && isCad(file) ? 4 : 0) +
        (isCad(file) ? 2 : 0) +
        (attachmentPreview(file.contentType) !== null ? 1 : 0);
  const files = [
    // An item's original quote files are for the office, not the machine (Trello card 115).
    ...tagged(
      specFiles.filter((f) => !f.originalQuote),
      "item",
    ),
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
  // The banner opens the current, approved CAD: the die's first, then the item's.
  const approved = [...cads]
    .filter((f) => f.file.drawingStatus === "current")
    .sort((a, b) => (a.source === "die" ? 0 : 1) - (b.source === "die" ? 0 : 1))[0];
  const openable = approved ?? cads.find((f) => attachmentPreview(f.file.contentType) !== null);
  return (
    <section aria-label="CAD and drawings" className={cn(card, "space-y-4 p-5")}>
      {cads.length > 0 && (
        <div
          role="note"
          data-testid="cad-banner"
          className={cn(
            "flex flex-wrap items-center gap-4 rounded-xl p-4",
            mismatched.length > 0
              ? "bg-critical-soft text-critical-ink"
              : "bg-info-soft text-info-ink",
          )}
        >
          {mismatched.length > 0 ? (
            <OctagonAlertIcon className="size-9 shrink-0" />
          ) : (
            <RulerIcon className="size-9 shrink-0" />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-2xl font-semibold">
              This job has a CAD. Follow the CAD above all else.
            </p>
            {mismatched.length > 0 ? (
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
                {approved.file.approvedBy ? `, approved by ${approved.file.approvedBy}` : ""}
                {approved.file.approvedAt ? ` ${formatDate(approved.file.approvedAt)}` : ""})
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
          {files.map(({ file, source }) => {
            const preview = attachmentPreview(file.contentType);
            const old = file.drawingStatus === "old";
            const cad = isCad(file) && !old;
            const Icon =
              preview === "image" ? FileImageIcon : preview === "pdf" ? FileTextIcon : FileIcon;
            const detail = [
              old
                ? `Old revision, don't use · ${SOURCE_LABEL[source].toLowerCase()}`
                : cad
                  ? `${drawingLabel(file) ?? "CAD"} · ${SOURCE_LABEL[source].toLowerCase()}`
                  : SOURCE_LABEL[source],
              file.note,
              `added ${formatDate(file.uploadedAt)}`,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <li key={file.id}>
                {preview !== null ? (
                  <button
                    type="button"
                    onClick={() => setViewing(file)}
                    className={cn(
                      pressCard,
                      "bg-info-soft flex w-full items-center gap-3 p-4",
                      cad && "ring-info-ink ring-2",
                    )}
                  >
                    <Icon className="text-info-ink size-8 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span
                        className={cn(
                          "block truncate text-lg font-semibold",
                          old && "text-muted-foreground line-through",
                        )}
                      >
                        {file.fileName}
                      </span>
                      <span className="text-muted-foreground block truncate text-base">
                        {detail} · press to open
                      </span>
                    </span>
                  </button>
                ) : (
                  <a
                    href={attachmentUrl(file.id, { download: true })}
                    download={file.fileName}
                    className={cn(pressCard, "flex w-full items-center gap-3 p-4")}
                  >
                    <Icon className="text-muted-foreground size-8 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span
                        className={cn(
                          "block truncate text-lg font-semibold",
                          old && "text-muted-foreground line-through",
                        )}
                      >
                        {file.fileName}
                      </span>
                      <span className="text-muted-foreground block text-base">
                        {detail}. {extension(file.fileName)} can't be shown here: download, or open
                        on a PC
                      </span>
                    </span>
                    <DownloadIcon className="text-muted-foreground size-6 shrink-0" />
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      {viewing && <FileScreen file={viewing} onClose={() => setViewing(null)} />}
    </section>
  );
}

/** A record's files, `[]` for none, `undefined` until they first arrive. */
const useFiles = (atom: ReturnType<typeof attachmentsQuery> | null) => {
  const result = useAtomValue(atom ?? noFiles);
  if (atom === null) return [];
  const known = lastKnown(result);
  if (known) return known.value;
  // A file list that won't load leaves the rest of the job to read.
  return AsyncResult.isFailure(result) ? [] : undefined;
};

const noFiles = attachmentsQuery("job", "0");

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
