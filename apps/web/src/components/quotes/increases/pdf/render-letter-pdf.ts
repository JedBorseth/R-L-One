import { registerBrowserPdfFonts } from "@/components/pdf/kit/fonts-browser";
import type { LettersPdfInput } from "./letter-pdf-data";
import { lettersPdfFile } from "./letter-pdf-file";

/**
 * The browser's way in to the price increase letters PDF, loaded only when a page asks for one
 * (use-letter-pdf.ts `import()`s it), so react-pdf stays out of every other page.
 */
export const renderLettersPdf = async (input: LettersPdfInput) => {
  registerBrowserPdfFonts();
  return lettersPdfFile(input);
};
