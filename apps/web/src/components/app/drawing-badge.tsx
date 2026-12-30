import type { Attachment, AttachmentDrawing } from "@rl-one/domain";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * CAD and artwork revisions (Trello card 114): how a drawing file is named and marked wherever
 * it shows, so the current, approved one is plain and an old one can't be mistaken for it.
 */

export const drawingNames: Record<AttachmentDrawing, string> = { cad: "CAD", artwork: "Artwork" };

/** "CAD rev B", "Artwork"; null for a file that is not a drawing. */
export const drawingLabel = (file: Pick<Attachment, "drawing" | "revision">): string | null =>
  file.drawing === null
    ? null
    : `${drawingNames[file.drawing]}${file.revision ? ` rev ${file.revision}` : ""}`;

/** Extensions that are CAD drawings whatever they are called: uploaded as a CAD. */
const CAD_EXTENSIONS = new Set(["dxf", "dwg", "ard", "acd", "cf2"]);

/** A file named like a CAD drawing (DXF, DWG, ArtiosCAD, CFF2). */
export const hasCadExtension = (fileName: string) =>
  CAD_EXTENSIONS.has(fileName.split(".").pop()?.toLowerCase() ?? "");

/**
 * "CAD rev B · Current · approved by ZZ on 12/28/26", "CAD rev A · Old: don't use", or "CAD rev C
 * · Not approved". Nothing for a file that is not a drawing.
 */
export function DrawingBadge({
  file,
  className,
}: {
  readonly file: Pick<
    Attachment,
    "drawing" | "revision" | "drawingStatus" | "approvedAt" | "approvedBy"
  >;
  readonly className?: string;
}) {
  const label = drawingLabel(file);
  if (label === null) return null;
  const status = file.drawingStatus;
  return (
    <span
      data-testid="drawing-badge"
      className={cn(
        "inline-flex flex-wrap items-center gap-x-1.5 rounded-md px-1.5 py-0.5 text-xs font-medium",
        status === "current" && "bg-success-soft text-success-ink",
        status === "old" && "bg-muted text-muted-foreground",
        status === "not_approved" && "bg-warning-soft text-warning-ink",
        className,
      )}
    >
      <span>{label}</span>
      <span aria-hidden>·</span>
      {status === "current" ? (
        <span>
          Current, approved
          {file.approvedBy ? ` by ${file.approvedBy}` : ""}
          {file.approvedAt ? ` ${formatDate(file.approvedAt)}` : ""}
        </span>
      ) : status === "old" ? (
        <span>Old revision: don't use</span>
      ) : (
        <span>Not approved</span>
      )}
    </span>
  );
}
