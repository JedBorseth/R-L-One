import { useAtomValue } from "@effect/atom-react";
import { type Attachment, attachmentPreview, attachmentUrl } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { DownloadIcon, FileIcon, FileImageIcon, FileTextIcon, XIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { attachmentsQuery } from "@/rpc/attachments";
import { lastKnown } from "./live";
import { card, pressCard } from "./touch";

const extension = (fileName: string) => fileName.split(".").pop()?.toUpperCase() ?? "";

/**
 * The CAD and other drawings for the job: the files on its item, then on the job. A PDF or a
 * picture opens over the whole screen; other files (DXF, ArtiosCAD) can't be shown on a
 * tablet, so they only download. Nothing shows while neither has a file.
 */
export function JobFiles({
  woNo,
  specNo,
}: {
  readonly woNo: number;
  readonly specNo: string | null;
}) {
  const specAtom = useMemo(
    () => (specNo === null ? null : attachmentsQuery("spec", specNo)),
    [specNo],
  );
  const jobAtom = useMemo(() => attachmentsQuery("job", String(woNo)), [woNo]);
  const specFiles = useFiles(specAtom);
  const jobFiles = useFiles(jobAtom);
  const [viewing, setViewing] = useState<Attachment | null>(null);
  if (specFiles === undefined || jobFiles === undefined) {
    return <Skeleton className="h-28 rounded-2xl" />;
  }
  // Drawings first: what the browser shows, then the rest.
  const files = [...specFiles, ...jobFiles].sort(
    (a, b) =>
      Number(attachmentPreview(b.contentType) !== null) -
      Number(attachmentPreview(a.contentType) !== null),
  );
  if (files.length === 0) return null;
  return (
    <section aria-label="CAD and drawings" className={cn(card, "p-5")}>
      <h3 className="mb-3 text-xl font-semibold">CAD and drawings</h3>
      <ul className="grid gap-2 sm:grid-cols-2">
        {files.map((file) => {
          const preview = attachmentPreview(file.contentType);
          const Icon =
            preview === "image" ? FileImageIcon : preview === "pdf" ? FileTextIcon : FileIcon;
          return (
            <li key={file.id}>
              {preview !== null ? (
                <button
                  type="button"
                  onClick={() => setViewing(file)}
                  className={cn(pressCard, "bg-info-soft flex w-full items-center gap-3 p-4")}
                >
                  <Icon className="text-info-ink size-8 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-lg font-semibold">{file.fileName}</span>
                    <span className="text-muted-foreground block truncate text-base">
                      {file.note || `${file.kind === "spec" ? "Item" : "Job"} file · press to open`}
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
                    <span className="block truncate text-lg font-semibold">{file.fileName}</span>
                    <span className="text-muted-foreground block text-base">
                      {extension(file.fileName)} can't be shown here: download, or open on a PC
                    </span>
                  </span>
                  <DownloadIcon className="text-muted-foreground size-6 shrink-0" />
                </a>
              )}
            </li>
          );
        })}
      </ul>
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

/** A PDF or picture over the whole screen, to read at the machine; pinch to zoom. */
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
          <div className="min-h-0 flex-1 overflow-auto bg-black/90">
            <img src={url} alt={file.fileName} className="mx-auto h-full w-auto object-contain" />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
