/**
 * Shrinks a picture in the browser before it is sent inside an RPC: a phone photo is several
 * megabytes, and what it is shown at is a few hundred pixels wide.
 */

export interface ShrunkImage {
  readonly blob: Blob;
  /** The type `blob` is in: JPEG when it was re-encoded, else the file's own. */
  readonly type: string;
  /** The file's name, ending `.jpg` when it was re-encoded. */
  readonly name: string;
}

const jpegName = (name: string) => `${name.replace(/\.[^.]+$/, "")}.jpg`;

/**
 * `file` as a JPEG no longer than `longestSide` pixels on its longest side, when that is
 * smaller than the file itself; else the file as it is. A picture at most `keepBelowBytes` is
 * left alone, so a small screenshot stays sharp, and so is one the browser cannot decode.
 */
export async function shrinkImage(
  file: File,
  {
    longestSide,
    keepBelowBytes,
  }: { readonly longestSide: number; readonly keepBelowBytes: number },
): Promise<ShrunkImage> {
  const asIs = { blob: file, type: file.type, name: file.name };
  if (file.size <= keepBelowBytes) return asIs;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, longestSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d");
    if (!context) return asIs;
    // A JPEG has no see-through parts: put white behind a PNG's.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85),
    );
    return blob && blob.size < file.size
      ? { blob, type: "image/jpeg", name: jpegName(file.name) }
      : asIs;
  } catch {
    return asIs;
  }
}
