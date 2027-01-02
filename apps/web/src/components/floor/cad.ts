import type { Attachment } from "@rl-one/domain";
import { formatDate } from "@/lib/format";

/** Which files are CAD drawings, and whether the item's CAD is for the version the job makes. */

export const extension = (fileName: string) => fileName.split(".").pop()?.toUpperCase() ?? "";

/** Extensions that are CAD drawings whatever they are called. */
const CAD_EXTENSIONS = new Set(["DXF", "DWG", "ARD", "ACD", "CF2"]);

/**
 * Marked as a CAD or, for a file marked as nothing, a CAD file type or a name or note that says CAD
 * or dieline.
 */
export const isCad = (
  file: Pick<Attachment, "fileName" | "note"> & Partial<Pick<Attachment, "drawing">>,
) =>
  file.drawing === "cad" ||
  ((file.drawing ?? null) === null &&
    (CAD_EXTENSIONS.has(extension(file.fileName)) ||
      /\b(cad|dieline)\b/i.test(`${file.fileName} ${file.note}`.replace(/[_.-]/g, " "))));

/** The revision a file names ("rev 3", "v3", "version 3"); null when it names none. */
export const namedRevision = (file: Pick<Attachment, "fileName" | "note">): number | null => {
  const match = /\b(?:rev(?:ision)?|ver(?:sion)?|v)\s*\.?\s*(\d{1,3})\b/i.exec(
    `${file.fileName.replace(/\.[^.]+$/, "")} ${file.note}`.replace(/[_-]/g, " "),
  );
  return match ? Number(match[1]) : null;
};

/** Why an item's CAD may not be the one for this job; null when nothing says so. */
export const cadMismatch = (
  file: Pick<Attachment, "fileName" | "note" | "uploadedAt">,
  item: { readonly versionNo: number | null; readonly versionCreatedAt: Date | null },
): string | null => {
  const revision = namedRevision(file);
  if (revision !== null && item.versionNo !== null) {
    return revision === item.versionNo
      ? null
      : `It says revision ${revision}, but this job makes version ${item.versionNo} of the item.`;
  }
  if (item.versionCreatedAt !== null && file.uploadedAt < item.versionCreatedAt) {
    const version = item.versionNo === null ? "version" : `version ${item.versionNo}`;
    return `It was added ${formatDate(file.uploadedAt)}, before ${version} of the item was made (${formatDate(item.versionCreatedAt)}).`;
  }
  return null;
};
