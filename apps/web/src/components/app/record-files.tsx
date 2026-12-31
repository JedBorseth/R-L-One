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
  canUploadAttachments,
  canViewAttachments,
  canViewOriginalQuotes,
  DRAWING_KINDS,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import {
  AlertCircleIcon,
  CameraIcon,
  CheckIcon,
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
import { DrawingBadge, drawingNames, hasCadExtension } from "@/components/app/drawing-badge";
import { Panel } from "@/components/app/page";
import { ConfirmDialog } from "@/components/confirm";
import { QueryView } from "@/components/query-view";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import { endOn } from "@/lib/sentence";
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
  poLines,
  originalQuote = false,
}: {
  readonly kind: AttachmentKind;
  /** The key the record's page address has: a code, an item number or a document number. */
  readonly recordKey: string;
  /** A tooling PO's lines, to say which one a file goes with (Trello card 114). */
  readonly poLines?: ReadonlyArray<PoLineChoice> | undefined;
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
      canAdd={
        canEditAttachments(kind, can) ||
        (!originalQuote && ADD_ONLY_KINDS.includes(kind) && canUploadAttachments(kind, can))
      }
      className={className}
      onUploaded={onUploaded}
      title={title}
      description={description}
      poLines={poLines}
      originalQuote={originalQuote}
    />
  );
}

/**
 * The kinds of record whose add-only permission (`AttachmentKindAccess.upload`) puts Upload on
 * this panel: whoever keeps dies and plates adds an item's CAD and drawings here, and whoever
 * receives goods adds the delivery slip and photos of damage. The outside designer adds the drawing
 * a design request asked for. A job's is
 * for the last-off and problem photos, which have their own buttons.
 */
const ADD_ONLY_KINDS: ReadonlyArray<AttachmentKind> = [
  "spec",
  "goodsReceipt",
  "supplierReturn",
  "designRequest",
];

/** A tooling PO line a file can go with: its id and how it is named ("1 · Die for ZZ0001"). */
export interface PoLineChoice {
  readonly id: number;
  readonly label: string;
}

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** Why a chosen file can't be uploaded, or null when it can. */
export const fileRefusal = (file: File): string | null => {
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
  canAdd,
  className,
  onUploaded,
  title,
  description,
  poLines,
  originalQuote,
}: {
  readonly kind: AttachmentKind;
  readonly recordKey: string;
  /** May change and remove the files already here. */
  readonly canEdit: boolean;
  /** May add files: everyone who can edit, and those who may only add (`ADD_ONLY_KINDS`). */
  readonly canAdd: boolean;
  readonly poLines?: ReadonlyArray<PoLineChoice> | undefined;
  readonly className?: string | undefined;
  readonly onUploaded?: (() => void) | undefined;
  readonly title?: ReactNode;
  readonly description?: ReactNode;
  readonly originalQuote: boolean;
}) {
  const files = attachmentsQuery(kind, recordKey);
  const refresh = useAtomRefresh(files);
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<{
    readonly done: number;
    readonly total: number;
    /** The share of the current file sent, 0 to 1. */
    readonly sent: number;
  } | null>(null);
  const [errors, setErrors] = useState<ReadonlyArray<string>>([]);
  const [dragging, setDragging] = useState(false);
  const label = ATTACHMENT_KIND_ACCESS[kind].label;
  // Where a die's CAD or a plate's artwork is kept, files can carry a revision and approval.
  // An item's original quote files are kept apart from its drawings.
  const drawings = !originalQuote && DRAWING_KINDS.includes(kind);

  const send = async (files: ReadonlyArray<File>) => {
    if (files.length === 0 || progress) return;
    const problems: Array<string> = [];
    const accepted = files.filter((f) => {
      const why = fileRefusal(f);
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
            // A DXF, DWG or ArtiosCAD file is a CAD, waiting for its revision and approval.
            ...(drawings && hasCadExtension(file.name) ? { drawing: "cad" as const } : {}),
            // On a PO with one line, a file goes with that line.
            ...(poLines?.length === 1 ? { poLineId: String(poLines[0]!.id) } : {}),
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
      if (camera.current) camera.current.value = "";
    }
    if (saved > 0) toast.success(saved === 1 ? "File uploaded" : `${saved} files uploaded`);
  };

  const dropProps = canAdd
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
          canAdd && (
            <div className="flex flex-wrap items-center gap-2">
              {/* A phone or tablet: straight to the camera, as a JPEG that opens in place. */}
              <Button
                variant="outline"
                size="sm"
                className="hidden h-8 pointer-coarse:inline-flex"
                disabled={progress !== null}
                onClick={() => camera.current?.click()}
              >
                <CameraIcon />
                Take photo
              </Button>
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
            </div>
          )
        }
      >
        {canAdd && (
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
        {canAdd && (
          <input
            ref={camera}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            aria-label={originalQuote ? "Photo of original quote" : "Photo to upload"}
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
                  {canAdd ? "No files yet. Drop files here or choose Upload files." : "No files."}
                </p>
              ) : (
                <ul className="divide-y" aria-label={originalQuote ? "Original quote" : "Files"}>
                  {files.map((f) => (
                    <FileRow
                      key={f.id}
                      file={f}
                      canEdit={canEdit}
                      drawings={drawings}
                      poLines={poLines}
                    />
                  ))}
                </ul>
              );
            }}
          </QueryView>
          {canAdd && (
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

function FileRow({
  file,
  canEdit,
  drawings,
  poLines,
}: {
  readonly file: Attachment;
  readonly canEdit: boolean;
  readonly drawings: boolean;
  readonly poLines: ReadonlyArray<PoLineChoice> | undefined;
}) {
  const remove = useAtomSet(deleteAttachmentMutation, { mode: "promiseExit" });
  const update = useAtomSet(updateAttachmentMutation, { mode: "promiseExit" });
  const [approving, setApproving] = useState(false);
  const line = poLines?.find((l) => l.id === file.poLineId);
  const approve = async () => {
    setApproving(true);
    const exit = await update({
      payload: { id: file.id, approved: true },
      reactivityKeys: [attachmentsKey],
    });
    setApproving(false);
    if (Exit.isSuccess(exit)) toast.success(`${file.fileName} approved: it is the current one`);
    else toast.error(describeExit(exit));
  };
  const [viewing, setViewing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const previewable = attachmentPreview(file.contentType) !== null;

  return (
    <li className="flex flex-wrap items-start gap-3 py-2.5 first:pt-0 last:pb-0">
      <FileTypeIcon contentType={file.contentType} />
      <div className="min-w-0 flex-1 text-sm">
        <p
          className={cn(
            "truncate font-medium",
            file.drawingStatus === "old" && "text-muted-foreground line-through",
          )}
        >
          {file.fileName}
        </p>
        {(file.drawing !== null || line || file.copiedFrom) && (
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs">
            <DrawingBadge file={file} />
            {line && <span className="text-muted-foreground">For line {line.label}</span>}
            {file.copiedFrom && (
              <span className="text-muted-foreground">From {file.copiedFrom}</span>
            )}
          </div>
        )}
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
        {canEdit && file.drawingStatus === "not_approved" && (
          <Button
            variant="outline"
            size="sm"
            className="h-7"
            disabled={approving}
            aria-label={`Approve ${file.fileName}`}
            onClick={() => void approve()}
          >
            {approving ? <Loader2Icon className="animate-spin" /> : <CheckIcon />}
            Approve
          </Button>
        )}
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
              {editing && (
                <EditFileForm
                  file={file}
                  drawings={drawings}
                  poLines={poLines}
                  onDone={() => setEditing(false)}
                />
              )}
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

const NOT_A_DRAWING = "none";
const WHOLE_PO = "whole";

function EditFileForm({
  file,
  drawings,
  poLines,
  onDone,
}: {
  readonly file: Attachment;
  readonly drawings: boolean;
  readonly poLines: ReadonlyArray<PoLineChoice> | undefined;
  readonly onDone: () => void;
}) {
  const update = useAtomSet(updateAttachmentMutation, { mode: "promiseExit" });
  const [fileName, setFileName] = useState(file.fileName);
  const [note, setNote] = useState(file.note);
  const [drawing, setDrawing] = useState<string>(file.drawing ?? NOT_A_DRAWING);
  const [revision, setRevision] = useState(file.revision);
  const [approved, setApproved] = useState(file.approvedAt !== null);
  const [poLine, setPoLine] = useState(file.poLineId === null ? WHOLE_PO : String(file.poLineId));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (fileName.trim() === "") {
      setError("Give the file a name.");
      return;
    }
    setSaving(true);
    const isDrawing = drawing !== NOT_A_DRAWING;
    const exit = await update({
      payload: {
        id: file.id,
        fileName: fileName.trim(),
        note,
        ...(drawings
          ? {
              drawing: isDrawing ? (drawing as "cad" | "artwork") : null,
              ...(isDrawing ? { revision: revision.trim() } : {}),
              // Approving again would make it the latest approved: only a change is sent.
              ...(isDrawing && approved !== (file.approvedAt !== null) ? { approved } : {}),
            }
          : {}),
        ...(poLines && poLines.length > 0
          ? { poLineId: poLine === WHOLE_PO ? null : Number(poLine) }
          : {}),
      },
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
        <DialogTitle>{drawings ? "Change file" : "Rename or add a note"}</DialogTitle>
        <DialogDescription>
          {file.updatedAt
            ? `Last changed by ${file.updatedBy ?? "someone"} on ${endOn(dateTime(file.updatedAt))}`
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
      {drawings && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor={`file-drawing-${file.id}`}>What it is</FieldLabel>
            <Select value={drawing} onValueChange={setDrawing}>
              <SelectTrigger id={`file-drawing-${file.id}`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NOT_A_DRAWING}>Another file</SelectItem>
                <SelectItem value="cad">{drawingNames.cad} (die)</SelectItem>
                <SelectItem value="artwork">{drawingNames.artwork} (plates)</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          {drawing !== NOT_A_DRAWING && (
            <Field>
              <FieldLabel htmlFor={`file-revision-${file.id}`}>Revision</FieldLabel>
              <Input
                id={`file-revision-${file.id}`}
                value={revision}
                maxLength={20}
                placeholder="e.g. B"
                onChange={(e) => setRevision(e.target.value)}
              />
            </Field>
          )}
          {drawing !== NOT_A_DRAWING && (
            <div className="flex items-center gap-2 text-sm sm:col-span-2">
              <Checkbox
                id={`file-approved-${file.id}`}
                checked={approved}
                onCheckedChange={(v) => setApproved(v === true)}
              />
              <label htmlFor={`file-approved-${file.id}`}>
                Approved: the latest approved {drawingNames[drawing as "cad" | "artwork"]} is the
                current one, and older ones are marked old
              </label>
            </div>
          )}
        </div>
      )}
      {poLines && poLines.length > 0 && (
        <Field>
          <FieldLabel htmlFor={`file-line-${file.id}`}>Goes with</FieldLabel>
          <Select value={poLine} onValueChange={setPoLine}>
            <SelectTrigger id={`file-line-${file.id}`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={WHOLE_PO}>The whole PO</SelectItem>
              {poLines.map((l) => (
                <SelectItem key={l.id} value={String(l.id)}>
                  Line {l.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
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
