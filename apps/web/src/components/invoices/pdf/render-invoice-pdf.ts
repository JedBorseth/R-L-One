import type { ProofOfDeliveryFile } from "@rl-one/domain";
import { registerBrowserPdfFonts } from "@/components/pdf/kit/fonts-browser";
import type { InvoicePart, ProofPages } from "./append-proof";
import { type InvoicePdfInput, invoicePdfFile } from "./invoice-pdf-file";

/**
 * The browser's way in to the invoice PDF, loaded only when a page asks for one (`import()`),
 * so react-pdf stays out of every other page.
 */
export const renderInvoicePdf = async (input: InvoicePdfInput, title?: string) => {
  registerBrowserPdfFonts();
  const file = await invoicePdfFile(input, title);
  if (file === null) throw new Error("There is no invoice to print");
  return { blob: file.blob, pageCount: file.pageCount, pagesEach: file.pagesEach };
};

/** Stands in for a photo the browser can't draw: `appendProofs` can't read it either. */
const UNREADABLE: ProofPages = { contentType: "application/pdf", data: new Uint8Array() };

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

/**
 * The invoices with each shipment's signed BOL after its own invoice, as one PDF. `proofs` is by
 * BOL number. One that can't be read is left out and named.
 */
export const renderInvoicesWithProofs = async (
  input: InvoicePdfInput,
  proofs: ReadonlyMap<number, ProofOfDeliveryFile>,
) => {
  const file = await renderInvoicePdf(input);
  // pdf-lib loads only here.
  const { appendProofs } = await import("./append-proof");
  const leftOut: Array<string> = [];
  const parts: Array<InvoicePart> = [];
  // One photo at a time: each is drawn at full size.
  for (const [i, invoice] of input.invoices.entries()) {
    const proof = invoice.despatchNo === null ? undefined : proofs.get(invoice.despatchNo);
    const pages =
      proof === undefined
        ? null
        : proof.contentType === "application/pdf"
          ? { contentType: proof.contentType, data: proof.data }
          : await uprightJpeg(proof).catch(() => UNREADABLE);
    parts.push({ pageCount: file.pagesEach[i] ?? 0, proof: pages });
  }
  const { bytes, pageCount, unread } = await appendProofs(await file.blob.arrayBuffer(), parts);
  for (const i of unread) {
    const invoice = input.invoices[i];
    const name = proofs.get(invoice?.despatchNo ?? 0)?.fileName;
    leftOut.push(
      `Invoice ${invoice?.invoiceNo} is without its signed BOL: "${name}" can't be read. It may be damaged or locked with a password.`,
    );
  }
  return {
    blob: new Blob([new Uint8Array(bytes)], { type: "application/pdf" }),
    pageCount,
    leftOut,
  };
};
