import { useAtomRefresh, useAtomSet } from "@effect/atom-react";
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_KIND_ACCESS,
  ATTACHMENT_MAX_BYTES,
  type Attachment,
  type AttachmentKind,
  attachmentFileType,
  attachmentPreview,
  attachmentUrl,
  canEditAttachments,
  canViewAttachments,
  canViewOriginalQuotes,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import {
  AlertCircleIcon,
  DownloadIcon,
  EyeIcon,
  FileIcon,
  FileImageIcon,
  FileTextIcon,
  Loader2Icon,
  PencilIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import { type DragEvent, type FormEvent, type ReactNode, useRef, useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { ConfirmDialog } from "@/components/confirm";
import { QueryView } from "@/components/query-view";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  attachmentsKey,
  attachmentsQuery,
  deleteAttachmentMutation,
  updateAttachmentMutation,
  uploadAttachmentFile,
} from "@/rpc/attachments";

/**
 * The Files panel on a record page (docs/attachments.md): drawings, artwork, customer POs,
 * photos and PDFs kept with the record. Staff who may change the record's files upload them
 * (a button, or dropped on the panel), rename them, add a note and delete them; everyone who
 * may see them opens or downloads them. Hidden from staff who may not see the kind's files.
 *
 * An item's original quote files (`originalQuote`, Trello card 115) have a panel of their own,
 * shown only to staff who see prices and contacts (`canViewOriginalQuotes`); the item's
 * Files panel leaves them out.
 */
export function RecordFiles({
  kind,
  recordKey,
  className,
  onUploaded,
  title,
  description,
  originalQuote = false,
}: {
  readonly kind: AttachmentKind;
  /** The key the record's page address has: a code, an item number or a document number. */
  readonly recordKey: string;
  readonly className?: string;
  /** The panel's heading; "Files" when left out. */
  readonly title?: ReactNode;
  /** What the panel keeps; a line naming the kind of record when left out. */
  readonly description?: ReactNode;
  /** Called once files are saved: an upload isn't an RPC, so it refreshes no other query. */
  readonly onUploaded?: (() => void) | undefined;
  /** The item's original quote files instead of its other files. */
  readonly originalQuote?: boolean;
}) {
  const { can } = useAccess();
  if (!canViewAttachments(kind, can)) return null;
  if (originalQuote && !canViewOriginalQuotes(can)) return null;
  return (
    <FilesPanel
      kind={kind}
      recordKey={recordKey}
      canEdit={canEditAttachments(kind, can)}
      className={className}
      onUploaded={onUploaded}
      title={title}
      description={description}
      originalQuote={originalQuote}
    />
  );
}

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** Why a chosen file can't be uploaded, or null when it can. */
const refusal = (file: File): string | null => {
  if (!attachmentFileType(file.name)) {
    return `${file.name} isn't a kind of file RL One keeps. Use a PDF, a picture, an office document, artwork (DXF, AI, EPS, SVG, ArtiosCAD) or a ZIP.`;
  }
  if (file.size === 0) return `${file.name} is empty.`;
  if (file.size > ATTACHMENT_MAX_BYTES) {
    return `${file.name} is ${formatSize(file.size)}; a file can be at most ${formatSize(ATTACHMENT_MAX_BYTES)}.`;
  }
  return null;
};

function FilesPanel({
  kind,
  recordKey,
  canEdit,
  className,
  onUploaded,
  title,
  description,
  originalQuote,
}: {
  readonly kind: AttachmentKind;
  readonly recordKey: string;
  readonly canEdit: boolean;
  readonly className?: string | undefined;
  readonly onUploaded?: (() => void) | undefined;
  readonly title?: ReactNode;
  readonly description?: ReactNode;
  readonly originalQuote: boolean;
}) {
  const files = attachmentsQuery(kind, recordKey);
  const refresh = useAtomRefresh(files);
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<{
    readonly done: number;
    readonly total: number;
    /** The share of the current file sent, 0 to 1. */
    readonly sent: number;
  } | null>(null);
  const [errors, setErrors] = useState<ReadonlyArray<string>>([]);
  const [dragging, setDragging] = useState(false);
  const label = ATTACHMENT_KIND_ACCESS[kind].label;

  const send = async (files: ReadonlyArray<File>) => {
    if (files.length === 0 || progress) return;
    const problems: Array<string> = [];
    const accepted = files.filter((f) => {
      const why = refusal(f);
      if (why) problems.push(why);
      return why === null;
    });
    setErrors(problems);
    let saved = 0;
    try {
      for (const [i, file] of accepted.entries()) {
        setProgress({ done: i, total: accepted.length, sent: 0 });
        const result = await uploadAttachmentFile(
          {
            kind,
            key: recordKey,
            fileName: file.name.slice(-200),
            ...(originalQuote ? { originalQuote: "true" as const } : {}),
          },
          file,
          (sent) => setProgress({ done: i, total: accepted.length, sent }),
        );
        if (result.ok) saved += 1;
        else problems.push(`${file.name}: ${result.message}`);
      }
    } finally {
      if (saved > 0) {
        refresh();
        onUploaded?.();
      }
      setProgress(null);
      setErrors([...problems]);
      if (input.current) input.current.value = "";
    }
    if (saved > 0) toast.success(saved === 1 ? "File uploaded" : `${saved} files uploaded`);
  };

  const dropProps = canEdit
    ? {
        onDragOver: (e: DragEvent) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          setDragging(true);
        },
        onDragLeave: (e: DragEvent) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        },
        onDrop: (e: DragEvent) => {
          e.preventDefault();
          setDragging(false);
          void send(Array.from(e.dataTransfer.files));
        },
      }
    : {};

  return (
    <div {...dropProps} className={cn("relative rounded-xl", className)}>
      <Panel
        title={title ?? "Files"}
        description={
          description ?? `Drawings, artwork, POs, photos and other files kept with this ${label}`
        }
        action={
          canEdit && (
            <Button
              variant="outline"
              size="sm"
              className="h-8"
              disabled={progress !== null}
              onClick={() => input.current?.click()}
            >
              {progress ? <Loader2Icon className="animate-spin" /> : <UploadIcon />}
              Upload files
            </Button>
          )
        }
      >
        {canEdit && (
          <input
            ref={input}
            type="file"
            multiple
            accept={ATTACHMENT_ACCEPT}
            className="sr-only"
            aria-label={originalQuote ? "Upload original quote" : "Files to upload"}
            tabIndex={-1}
            onChange={(e) => void send(Array.from(e.target.files ?? []))}
          />
        )}
        <div className="space-y-3">
          {progress && (
            <p role="status" className="text-muted-foreground flex items-center gap-2 text-sm">
              <Loader2Icon className="size-4 animate-spin" />
              Uploading {progress.total > 1 ? `${progress.done + 1} of ${progress.total} ` : ""}
              {Math.round(progress.sent * 100)}%…
            </p>
          )}
          {errors.length > 0 && (
            <div
              role="alert"
              className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
            >
              <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
              <div className="space-y-1">
                {errors.map((e) => (
                  <p key={e}>{e}</p>
                ))}
              </div>
            </div>
          )}
          <QueryView atom={files} loading={<Skeleton className="h-16" />}>
            {(all) => {
              const files = all.filter((f) => f.originalQuote === originalQuote);
              return files.length === 0 ? (
                <p className="text-muted-foreground rounded-lg border border-dashed px-4 py-6 text-center text-sm">
                  {canEdit ? "No files yet. Drop files here or choose Upload files." : "No files."}
                </p>
              ) : (
                <ul className="divide-y" aria-label={originalQuote ? "Original quote" : "Files"}>
                  {files.map((f) => (
                    <FileRow key={f.id} file={f} canEdit={canEdit} />
                  ))}
                </ul>
              );
            }}
          </QueryView>
          {canEdit && (
            <p className="text-muted-foreground text-xs">
              PDFs, pictures, office documents, artwork (DXF, AI, EPS, SVG, ArtiosCAD) and ZIPs, up
              to {formatSize(ATTACHMENT_MAX_BYTES)} each.
            </p>
          )}
        </div>
      </Panel>
      {dragging && (
        <div className="border-primary bg-primary/5 text-primary pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl border-2 border-dashed text-sm font-medium">
          Drop to upload
        </div>
      )}
    </div>
  );
}

function FileTypeIcon({ contentType }: { readonly contentType: string }) {
  const preview = attachmentPreview(contentType);
  const Icon = preview === "image" ? FileImageIcon : preview === "pdf" ? FileTextIcon : FileIcon;
  return <Icon className="text-muted-foreground mt-0.5 size-5 shrink-0" />;
}

function FileRow({ file, canEdit }: { readonly file: Attachment; readonly canEdit: boolean }) {
  const remove = useAtomSet(deleteAttachmentMutation, { mode: "promiseExit" });
  const [viewing, setViewing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const previewable = attachmentPreview(file.contentType) !== null;

  return (
    <li className="flex flex-wrap items-start gap-3 py-2.5 first:pt-0 last:pb-0">
      <FileTypeIcon contentType={file.contentType} />
      <div className="min-w-0 flex-1 text-sm">
        <p className="truncate font-medium">{file.fileName}</p>
        <p className="text-muted-foreground text-xs">
          {formatSize(file.sizeBytes)} · {file.uploadedBy ?? "someone"} ·{" "}
          {dateTime(file.uploadedAt)}
        </p>
        {file.sourcePath && (
          <p className="text-muted-foreground truncate text-xs" title={file.sourcePath}>
            From {file.sourcePath}
          </p>
        )}
        {file.note && <p className="mt-0.5 whitespace-pre-wrap">{file.note}</p>}
      </div>
      <div className="flex shrink-0 gap-1">
        {previewable && (
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={`Open ${file.fileName}`}
            onClick={() => setViewing(true)}
          >
            <EyeIcon />
          </Button>
        )}
        <Button asChild variant="ghost" size="icon" className="size-7">
          <a
            href={attachmentUrl(file.id, { download: true })}
            download={file.fileName}
            aria-label={`Download ${file.fileName}`}
          >
            <DownloadIcon />
          </a>
        </Button>
        {canEdit && (
          <>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={`Rename ${file.fileName}`}
              onClick={() => setEditing(true)}
            >
              <PencilIcon />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={`Delete ${file.fileName}`}
              onClick={() => setDeleting(true)}
            >
              <Trash2Icon />
            </Button>
          </>
        )}
      </div>
      {previewable && (
        <Dialog open={viewing} onOpenChange={setViewing}>
          <DialogContent className="sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle className="truncate">{file.fileName}</DialogTitle>
              <DialogDescription>
                {formatSize(file.sizeBytes)} · uploaded by {file.uploadedBy ?? "someone"} on{" "}
                {dateTime(file.uploadedAt)}
              </DialogDescription>
            </DialogHeader>
            {viewing && <FileViewer file={file} />}
          </DialogContent>
        </Dialog>
      )}
      {canEdit && (
        <>
          <Dialog open={editing} onOpenChange={setEditing}>
            <DialogContent className="sm:max-w-lg">
              {editing && <EditFileForm file={file} onDone={() => setEditing(false)} />}
            </DialogContent>
          </Dialog>
          <ConfirmDialog
            open={deleting}
            onOpenChange={setDeleting}
            title={`Delete ${file.fileName}?`}
            description="The file is deleted for good. Upload it again to get it back."
            confirmLabel="Delete file"
            onConfirm={async () => {
              const exit = await remove({
                payload: { id: file.id },
                reactivityKeys: [attachmentsKey],
              });
              if (Exit.isSuccess(exit)) toast.success(`Deleted ${file.fileName}`);
              return exit;
            }}
          />
        </>
      )}
    </li>
  );
}

/** Shows the file in place, straight from its address: a PDF in a frame, a picture as is. */
function FileViewer({ file }: { readonly file: Attachment }) {
  const [state, setState] = useState<"loading" | "shown" | "failed">("loading");
  const url = attachmentUrl(file.id);
  const onLoad = () => setState("shown");
  const onError = () => setState("failed");
  return (
    <>
      {state === "failed" ? (
        <p className="text-critical-ink text-sm">Couldn't load the file.</p>
      ) : (
        <div className="relative">
          {state === "loading" && <Skeleton className="absolute inset-0" />}
          {attachmentPreview(file.contentType) === "pdf" ? (
            <iframe
              title={file.fileName}
              src={url}
              onLoad={onLoad}
              className="h-[60vh] w-full rounded-md border"
            />
          ) : (
            <img
              src={url}
              alt={file.fileName}
              onLoad={onLoad}
              onError={onError}
              className="max-h-[60vh] min-h-24 w-full rounded-md border object-contain"
            />
          )}
        </div>
      )}
      <DialogFooter>
        <Button asChild variant="outline">
          <a href={attachmentUrl(file.id, { download: true })} download={file.fileName}>
            <DownloadIcon />
            Download
          </a>
        </Button>
      </DialogFooter>
    </>
  );
}

function EditFileForm({
  file,
  onDone,
}: {
  readonly file: Attachment;
  readonly onDone: () => void;
}) {
  const update = useAtomSet(updateAttachmentMutation, { mode: "promiseExit" });
  const [fileName, setFileName] = useState(file.fileName);
  const [note, setNote] = useState(file.note);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (fileName.trim() === "") {
      setError("Give the file a name.");
      return;
    }
    setSaving(true);
    const exit = await update({
      payload: { id: file.id, fileName: fileName.trim(), note },
      reactivityKeys: [attachmentsKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success("File saved");
      onDone();
    } else setError(describeExit(exit));
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Rename or add a note</DialogTitle>
        <DialogDescription>
          {file.updatedAt
            ? `Last changed by ${file.updatedBy ?? "someone"} on ${dateTime(file.updatedAt)}.`
            : "Keep the file's ending, such as .pdf, when renaming it."}
        </DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor={`file-name-${file.id}`}>Name</FieldLabel>
        <Input
          id={`file-name-${file.id}`}
          value={fileName}
          maxLength={200}
          onChange={(e) => setFileName(e.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={`file-note-${file.id}`}>Note</FieldLabel>
        <Textarea
          id={`file-note-${file.id}`}
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      {error && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {error}
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}
