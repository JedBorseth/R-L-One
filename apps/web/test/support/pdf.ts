import { createRequire } from "node:module";
import { extractText, getDocumentProxy } from "unpdf";
import { beforeAll, vi } from "vitest";
import { registerExtraBold } from "@/components/pdf/kit/extrabold";
import { registerNodePdfFonts } from "../../scripts/pdf/node-fonts.ts";

/** Where a font's file is, for the kit's own `register…` functions. */
export const fontFile = (file: string) => createRequire(import.meta.url).resolve(file);

/**
 * Readies a file of tests that render PDFs: the fonts, and time, as renders (and fits that render
 * several times) outlast vitest's 5 s on a slow CI runner.
 */
export const setUpPdfTests = ({ testTimeout = 30_000, extraBold = false } = {}) => {
  vi.setConfig({ testTimeout });
  beforeAll(() => {
    registerNodePdfFonts();
    if (extraBold) registerExtraBold(fontFile);
  });
};

interface PdfFile {
  readonly blob: Blob;
}

export const openPdf = async (
  file: PdfFile | null,
  options?: Parameters<typeof getDocumentProxy>[1],
) => getDocumentProxy(new Uint8Array(await file!.blob.arrayBuffer()), options);

/** The text of a PDF as a reader would get it, page by page, each run of spaces as one. */
export const pageTexts = async (file: PdfFile | null) => {
  const { text } = await extractText(await openPdf(file), { mergePages: false });
  return text.map((t) => t.replace(/\s+/g, " ").trim());
};

/** All of it as one text. */
export const textOf = async (file: PdfFile | null) => (await pageTexts(file)).join(" ");
