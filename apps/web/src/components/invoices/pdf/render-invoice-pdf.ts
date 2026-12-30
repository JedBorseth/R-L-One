import { registerBrowserPdfFonts } from "@/components/pdf/kit/fonts-browser";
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
