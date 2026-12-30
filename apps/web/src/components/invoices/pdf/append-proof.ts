import { PDFDocument } from "pdf-lib";

/** A letter page and its margin, in points. */
const LETTER = { short: 612, long: 792, margin: 36 };

/** A signed BOL to put after an invoice: a scan, or a photo pdf-lib can place. */
export interface ProofPages {
  readonly contentType: "application/pdf" | "image/jpeg" | "image/png";
  readonly data: Uint8Array;
}

/**
 * `invoice` (a PDF) with the signed BOL after it, as one PDF: every page of a scan as it is, or a
 * photo on a letter page of its own, turned the way the photo is. Fails when the scan is not a
 * PDF that can be read, or is locked with a password.
 */
export const appendProof = async (
  invoice: Uint8Array | ArrayBuffer,
  proof: ProofPages,
): Promise<{ readonly bytes: Uint8Array; readonly pageCount: number }> => {
  const document = await PDFDocument.load(invoice);
  if (proof.contentType === "application/pdf") {
    const scan = await PDFDocument.load(proof.data);
    for (const page of await document.copyPages(scan, scan.getPageIndices())) {
      document.addPage(page);
    }
  } else {
    const image = await (proof.contentType === "image/png"
      ? document.embedPng(proof.data)
      : document.embedJpg(proof.data));
    const wide = image.width > image.height;
    const page = document.addPage(wide ? [LETTER.long, LETTER.short] : [LETTER.short, LETTER.long]);
    const { width, height } = image.scaleToFit(
      page.getWidth() - 2 * LETTER.margin,
      page.getHeight() - 2 * LETTER.margin,
    );
    page.drawImage(image, {
      x: (page.getWidth() - width) / 2,
      y: page.getHeight() - LETTER.margin - height,
      width,
      height,
    });
  }
  return { bytes: await document.save(), pageCount: document.getPageCount() };
};
