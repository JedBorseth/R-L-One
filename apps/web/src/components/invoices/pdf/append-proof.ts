import { type PDFDocument as Document, PDFDocument } from "pdf-lib";

/** A letter page and its margin, in points. */
const LETTER = { short: 612, long: 792, margin: 36 };

/** A signed BOL to put after an invoice: a scan, or a photo pdf-lib can place. */
export interface ProofPages {
  readonly contentType: "application/pdf" | "image/jpeg" | "image/png";
  readonly data: Uint8Array;
}

/** One invoice of the PDF: how many pages it takes, and the signed BOL to go after it. */
export interface InvoicePart {
  readonly pageCount: number;
  readonly proof: ProofPages | null;
}

/**
 * Puts the proof into `document` before page `at` (0 first): every page of a scan as it is, or a
 * photo on a letter page of its own, turned the way the photo is. Reads the proof before it
 * changes anything, so one that can't be read leaves the document as it was.
 */
const insertProof = async (document: Document, at: number, proof: ProofPages) => {
  if (proof.contentType === "application/pdf") {
    const scan = await PDFDocument.load(proof.data);
    const pages = await document.copyPages(scan, scan.getPageIndices());
    for (const [i, page] of pages.entries()) document.insertPage(at + i, page);
    return;
  }
  const image = await (proof.contentType === "image/png"
    ? document.embedPng(proof.data)
    : document.embedJpg(proof.data));
  const wide = image.width > image.height;
  const page = document.insertPage(
    at,
    wide ? [LETTER.long, LETTER.short] : [LETTER.short, LETTER.long],
  );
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
};

/**
 * `invoices` (one PDF of them all, in the order of `parts`) with each one's signed BOL after its
 * own pages. A proof that can't be read (not a PDF, or locked with a password) is left out;
 * `unread` has the places in `parts` of those, so the page can say so.
 */
export const appendProofs = async (
  invoices: Uint8Array | ArrayBuffer,
  parts: ReadonlyArray<InvoicePart>,
): Promise<{
  readonly bytes: Uint8Array;
  readonly pageCount: number;
  readonly unread: ReadonlyArray<number>;
}> => {
  const document = await PDFDocument.load(invoices);
  const unread: Array<number> = [];
  let at = 0;
  for (const [i, { pageCount, proof }] of parts.entries()) {
    at += pageCount;
    if (proof === null) continue;
    const before = document.getPageCount();
    try {
      await insertProof(document, at, proof);
    } catch {
      unread.push(i);
    }
    at += document.getPageCount() - before;
  }
  return { bytes: await document.save(), pageCount: document.getPageCount(), unread };
};
