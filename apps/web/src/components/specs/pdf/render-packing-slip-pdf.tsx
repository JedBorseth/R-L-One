import { registerBrowserPdfFonts } from "@/components/pdf/kit/fonts-browser";
import { renderPdf } from "@/components/pdf/kit/layout";
import type { PackingSlipInput } from "./make-packing-slip-pdf";
import { PackingSlipPdf } from "./packing-slip-pdf";

/** The browser's way in to the packing slip, loaded only when one is made (`import()`). */
export const renderPackingSlipPdf = async ({ slip, company }: PackingSlipInput) => {
  registerBrowserPdfFonts();
  const { blob, pages } = await renderPdf((onLayout) => (
    <PackingSlipPdf slip={slip} company={company} onLayout={onLayout} />
  ));
  return { blob, pageCount: pages.length };
};
