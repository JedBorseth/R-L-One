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
  /** All pages. */
  readonly text: string;
  /** Each page on its own. */
  readonly pages: ReadonlyArray<string>;
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** Downloads the PDF the page offers once it has been made, and reads it. */
export async function downloadPdf(page: Page): Promise<PdfText> {
  // The button is a link only once the PDF is made; while it is made again (a setting
  // changed), the page says so.
  await expect(page.getByLabel("Making the PDF")).toHaveCount(0, { timeout: 30_000 });
  const link = page.getByRole("link", { name: "Download PDF" });
  await expect(link).toBeVisible({ timeout: 30_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
  const file = await download.path();
  const pdf = await getDocumentProxy(new Uint8Array(fs.readFileSync(file)));
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = text.map(oneLine);
  return { fileName: download.suggestedFilename(), text: pages.join(" "), pages };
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
