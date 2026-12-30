import type { ProofOfDeliveryFile } from "@rl-one/domain";
import { registerBrowserPdfFonts } from "@/components/pdf/kit/fonts-browser";
import type { ProofPages } from "./append-proof";
import { type InvoicePdfInput, invoicePdfFile } from "./invoice-pdf-file";

/**
 * The browser's way in to the invoice PDF, loaded only when a page asks for one (`import()`),
 * so react-pdf stays out of every other page.
 */
export const renderInvoicePdf = async (input: InvoicePdfInput, title?: string) => {
  registerBrowserPdfFonts();
  const file = await invoicePdfFile(input, title);
  if (file === null) throw new Error("There is no invoice to print");
  return { blob: file.blob, pageCount: file.pageCount };
};

/**
 * The photo the way up it was taken: a phone's JPEG can say "turn me" beside the picture, which
 * a PDF ignores, and a WebP can't go in one at all. The browser draws both upright.
 */
const uprightJpeg = async (proof: ProofOfDeliveryFile): Promise<ProofPages> => {
  const bitmap = await createImageBitmap(
    new Blob([new Uint8Array(proof.data)], { type: proof.contentType }),
  );
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d");
  if (context === null) throw new Error("This browser can't draw the photo of the signed BOL");
  // A see-through picture prints on white, not black.
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.9),
  );
  if (blob === null) throw new Error("This browser can't draw the photo of the signed BOL");
  return { contentType: "image/jpeg", data: new Uint8Array(await blob.arrayBuffer()) };
};

/** The invoice with its shipment's signed BOL after it, as one PDF. */
export const renderInvoiceWithProof = async (
  input: InvoicePdfInput,
  proof: ProofOfDeliveryFile,
) => {
  const invoice = await renderInvoicePdf(input);
  // pdf-lib loads only here.
  const { appendProof } = await import("./append-proof");
  try {
    const { bytes, pageCount } = await appendProof(
      await invoice.blob.arrayBuffer(),
      proof.contentType === "application/pdf"
        ? { contentType: proof.contentType, data: proof.data }
        : await uprightJpeg(proof),
    );
    return { blob: new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), pageCount };
  } catch (cause) {
    throw new Error(
      `The signed BOL "${proof.fileName}" can't be added to the invoice: it may be damaged or locked with a password. Untick "With signed BOL" to print the invoice alone.`,
      { cause },
    );
  }
};
