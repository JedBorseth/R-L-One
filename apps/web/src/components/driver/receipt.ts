/**
 * The proof of delivery the phone draws: one JPEG with the despatch, who signed and when, how
 * it went, the signature, the photo and where the phone was. It is stored as the despatch's
 * proof of delivery, so the office opens it like an uploaded scan.
 */
export interface ReceiptInput {
  readonly title: string;
  readonly lines: ReadonlyArray<string>;
  readonly signature: HTMLCanvasElement;
  readonly photo: HTMLImageElement | null;
}

const WIDTH = 1000;
const PAD = 40;
const PHOTO_MAX_HEIGHT = 900;
/** The receipt must stay under the 5 MB proof limit; this keeps it well below. */
const QUALITY = 0.8;

export async function drawReceipt(input: ReceiptInput): Promise<Uint8Array> {
  const sig = input.signature;
  const sigWidth = WIDTH - 2 * PAD;
  const sigHeight = Math.round((sig.height / sig.width) * sigWidth);
  const photo = input.photo;
  const photoScale = photo
    ? Math.min(sigWidth / photo.naturalWidth, PHOTO_MAX_HEIGHT / photo.naturalHeight, 1)
    : 0;
  const photoWidth = photo ? Math.round(photo.naturalWidth * photoScale) : 0;
  const photoHeight = photo ? Math.round(photo.naturalHeight * photoScale) : 0;
  const lineHeight = 34;
  const height =
    PAD +
    48 +
    input.lines.length * lineHeight +
    24 +
    sigHeight +
    (photo ? 24 + photoHeight : 0) +
    PAD;

  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This phone can't draw the receipt");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, WIDTH, height);
  ctx.fillStyle = "#111";
  ctx.textBaseline = "top";
  let y = PAD;
  ctx.font = "bold 36px system-ui, sans-serif";
  ctx.fillText(input.title, PAD, y, sigWidth);
  y += 48;
  ctx.font = "26px system-ui, sans-serif";
  for (const line of input.lines) {
    ctx.fillText(line, PAD, y, sigWidth);
    y += lineHeight;
  }
  y += 24;
  ctx.strokeStyle = "#999";
  ctx.strokeRect(PAD, y, sigWidth, sigHeight);
  ctx.drawImage(sig, PAD, y, sigWidth, sigHeight);
  y += sigHeight;
  if (photo) {
    y += 24;
    ctx.drawImage(photo, PAD, y, photoWidth, photoHeight);
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", QUALITY),
  );
  if (!blob) throw new Error("This phone can't save the receipt");
  return new Uint8Array(await blob.arrayBuffer());
}

/** A photo from the camera, ready to draw. */
export const loadPhoto = (file: File): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That photo could not be read"));
    };
    image.src = url;
  });
