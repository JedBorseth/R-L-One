import { pdfMaker } from "@/components/pdf/kit/maker";

/** The price increase letters PDF, made in the browser. */
export const makeLettersPdf = pdfMaker(
  () => import("./letter-pdf-file").then((m) => m.lettersPdfFile),
  "There is no letter to print",
);
