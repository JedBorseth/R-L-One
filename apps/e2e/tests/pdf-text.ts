import * as fs from "node:fs";
import { expect, type Page } from "@playwright/test";
import { extractText, getDocumentProxy } from "unpdf";

/**
 * Reads a PDF document the way a customer would: downloads it with the page's "Download PDF"
 * button and returns its text. RL One makes documents as PDFs in the browser
 * (apps/web/src/components/pdf/kit/README.md), so a test checks what the PDF says rather
 * than the page.
 */

/** A downloaded PDF: its file name, and its text with every run of white space made one space. */
export interface PdfText {
  readonly fileName: string;
  /** The PDF's bytes, for a closer look (`textBeyond`). */
  readonly bytes: Uint8Array;
  /** All pages. */
  readonly text: string;
  /** Each page on its own. */
  readonly pages: ReadonlyArray<string>;
  /** Each page's width and height in points (US Letter is 612 x 792). */
  readonly sizes: ReadonlyArray<readonly [number, number]>;
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** Downloads the PDF the page offers once it has been made, and reads it. */
export async function downloadPdf(page: Page): Promise<PdfText> {
  // The button is a link only once the PDF is made; while it is made again (a setting
  // changed), the page says so.
  await expect(page.getByLabel("Making the PDF")).toHaveCount(0);
  const link = page.getByRole("link", { name: "Download PDF" });
  await expect(link).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
  // The customer's copy of a draft quote then asks whether it went to them.
  const asked = page.getByRole("dialog", { name: /^Did .* go to the customer\?$/ });
  if (await asked.isVisible()) await asked.getByRole("button", { name: "Not yet" }).click();
  const file = await download.path();
  const bytes = new Uint8Array(fs.readFileSync(file));
  const pdf = await getDocumentProxy(bytes.slice());
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = text.map(oneLine);
  const sizes = await Promise.all(
    pages.map(async (_, i) => {
      const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = (await pdf.getPage(i + 1)).view;
      return [Math.round(x1 - x0), Math.round(y1 - y0)] as const;
    }),
  );
  return {
    fileName: download.suggestedFilename(),
    bytes,
    text: pages.join(" "),
    pages,
    sizes,
  };
}

/**
 * The runs of text that reach into a page's side margins (`margin` points, the kit's half
 * inch by default): text that ran off the sheet instead of wrapping.
 */
export async function textBeyond(bytes: Uint8Array, margin = 36): Promise<ReadonlyArray<string>> {
  const pdf = await getDocumentProxy(bytes.slice());
  const out: Array<string> = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const [, , width = 0] = page.view;
    const content = await page.getTextContent();
    for (const item of content.items) {
      if (!("str" in item) || item.str.trim() === "") continue;
      const left = item.transform[4] ?? 0;
      if (left < margin - 1 || left + item.width > width - margin + 1) out.push(item.str);
    }
  }
  return out;
}

/**
 * The text from `start` (the beginning when empty) to the next `end` after it; fails when
 * either is missing, so a test can check what one part of a document says.
 */
export function between(text: string, start: string, end: string): string {
  const from = start === "" ? 0 : text.indexOf(start);
  if (from < 0) throw new Error(`The PDF doesn't say "${start}": ${text}`);
  const to = text.indexOf(end, from + start.length);
  if (to < 0) throw new Error(`The PDF doesn't say "${end}" after "${start}": ${text}`);
  return text.slice(from + start.length, to);
}

/**
 * `text` with every space taken out. A PDF's text runs label and value together or apart
 * depending on how they were set ("Sheets needed 2,000", "ZZGLUFolder-gluer"); compare
 * squashed text with a squashed expectation when only the words and their order matter.
 */
export const squashed = (text: string) => text.replace(/\s+/g, "");

/** What a PDF prints, spaces aside (as `squashed`): each of these. */
export function prints(text: string | undefined, ...parts: ReadonlyArray<string>) {
  for (const part of parts) expect(squashed(text ?? "")).toContain(squashed(part));
}

/**
 * The PDF the page offers once it says `expected` (squashed, as `squashed`): after a setting
 * changes, the page makes the PDF again, and the one before may still be offered for a moment.
 */
export async function pdfSaying(page: Page, expected: string): Promise<PdfText> {
  const seen: { pdf?: PdfText } = {};
  await expect
    .poll(
      async () => {
        seen.pdf = await downloadPdf(page);
        return squashed(seen.pdf.text);
      },
      { timeout: 30_000 },
    )
    .toContain(squashed(expected));
  if (seen.pdf === undefined) throw new Error("No PDF was downloaded");
  return seen.pdf;
}
