import type { OrderAcknowledgement } from "@rl-one/domain";
import { registerBrowserPdfFonts } from "@/components/pdf/kit/fonts-browser";
import { registerBrowserPdfItalic } from "@/components/pdf/kit/fonts-italic-browser";
import { acknowledgementPdfFile } from "./acknowledgement-pdf-file";

/**
 * The browser's way in to the acknowledgement PDF, loaded only when a page asks for one
 * (`import()`), so react-pdf stays out of every other page.
 */
export const renderAcknowledgementPdf = async (
  acks: ReadonlyArray<OrderAcknowledgement>,
  title?: string,
) => {
  registerBrowserPdfFonts();
  registerBrowserPdfItalic();
  const file = await acknowledgementPdfFile(acks, title);
  if (file === null) throw new Error("There is no acknowledgement to print");
  return { blob: file.blob, pageCount: file.pageCount };
};
