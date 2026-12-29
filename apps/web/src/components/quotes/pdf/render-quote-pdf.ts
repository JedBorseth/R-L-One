import { registerBrowserPdfFonts } from "@/components/pdf/kit/fonts-browser";
import type { QuotePdfInput } from "./quote-pdf-data";
import { quotePdfFile } from "./quote-pdf-file";

/**
 * The browser's way in to the quote PDF, loaded only when a page asks for one
 * (use-quote-pdf.ts `import()`s it), so react-pdf (about 475 KB gzipped) stays out of every
 * other page.
 */
export const renderQuotePdf = async (input: QuotePdfInput, title?: string) => {
  registerBrowserPdfFonts();
  return quotePdfFile(input, title);
};
