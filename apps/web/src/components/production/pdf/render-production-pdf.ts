import { registerBrowserExtraBold } from "@/components/pdf/kit/extrabold-browser";
import { registerBrowserPdfFonts } from "@/components/pdf/kit/fonts-browser";
import * as files from "./production-pdf-files";

export const productionPdfFiles = () => {
  registerBrowserPdfFonts();
  registerBrowserExtraBold();
  return files;
};
