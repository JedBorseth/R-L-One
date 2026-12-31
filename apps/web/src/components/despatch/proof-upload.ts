import { useAtomSet } from "@effect/atom-react";
import { PROOF_MAX_BYTES, type ProofContentType } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
import { despatchKey, uploadProofOfDeliveryAtom } from "@/rpc/despatch";

/** Uploading a signed bill of lading, a scan or a photo, as a BOL's proof of delivery. */

const ACCEPTED: ReadonlyArray<ProofContentType> = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
];
export const ACCEPT_ATTRIBUTE = ACCEPTED.join(",");

/** Photos above this size are shrunk in the browser before they are sent. */
const SHRINK_ABOVE_BYTES = 1.5 * 1024 * 1024;
/** The longest side of a shrunk photo, in pixels: a signed page stays easy to read. */
const SHRINK_TO_PX = 2200;

export const formatSize = (bytes: number) =>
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

/** Uploads a file for a BOL; what went wrong, or null once it is saved. */
export function useProofUpload() {
  const upload = useAtomSet(uploadProofOfDeliveryAtom, { mode: "promiseExit" });
  return async (
    despatchNo: number,
    file: File,
    customerMaySee: boolean,
  ): Promise<string | null> => {
    if (!isAccepted(file.type)) return "Choose a PDF or a photo (JPEG, PNG or WebP).";
    const { blob, type } = await shrinkPhoto(file);
    if (blob.size > PROOF_MAX_BYTES)
      return `The file is ${formatSize(blob.size)}; a proof of delivery can be at most ${formatSize(PROOF_MAX_BYTES)}. Scan it at a lower resolution.`;
    const exit = await upload({
      payload: {
        despatchNo,
        fileName: (type === file.type ? file.name : jpegName(file.name)).slice(0, 200),
        contentType: type,
        data: new Uint8Array(await blob.arrayBuffer()),
        customerMaySee,
      },
      reactivityKeys: [despatchKey],
    });
    return Exit.isSuccess(exit) ? null : mutationErrorMessage(exit.cause);
  };
}
