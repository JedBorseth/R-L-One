import { registerBrowserExtraBold } from "@/components/pdf/kit/extrabold-browser";
import { registerBrowserPdfFonts } from "@/components/pdf/kit/fonts-browser";
import * as files from "./production-pdf-files";

/**
 * The browser's way in to the production paperwork PDFs, loaded only when a print page asks
 * for one (production-pdf.ts `import()`s it), so react-pdf stays out of every other page.
 */
export const productionPdfFiles = () => {
  registerBrowserPdfFonts();
  registerBrowserExtraBold();
  return files;
};
