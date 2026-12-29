import type { MadePdf } from "@/components/pdf/kit/pdf-frame";
import type { LettersPdfInput } from "./letter-pdf-data";

/**
 * The price increase letters PDF, made in the browser. This module stays light: react-pdf and
 * the fonts load only when a PDF is made (render-letter-pdf.ts, `import()`ed here).
 */
export const makeLettersPdf = async (input: LettersPdfInput): Promise<MadePdf> => {
  const { renderLettersPdf } = await import("./render-letter-pdf");
  const file = await renderLettersPdf(input);
  if (file === null) throw new Error("There is no letter to print");
  return { blob: file.blob, pageCount: file.pageCount };
};
