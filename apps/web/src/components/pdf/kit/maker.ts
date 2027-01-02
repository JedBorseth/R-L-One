import type { MadePdf } from "@/components/pdf/pdf-view";

/**
 * A page's maker of a PDF (`useMadePdf(input, makeLettersPdf)`). `load` `import()`s the document's
 * `*PdfFile`: react-pdf (about 475 KB gzipped), the fonts and the document load only when a PDF is
 * made, and stay out of every other page. `none` says why there is no PDF when it makes none.
 */
export const pdfMaker =
  <A extends ReadonlyArray<unknown>, M extends MadePdf>(
    load: () => Promise<(...args: A) => Promise<M | null>>,
    none = "There is nothing to print",
  ) =>
  async (...args: A): Promise<M> => {
    const [make, { registerBrowserPdfFonts }] = await Promise.all([
      load(),
      import("./fonts-browser"),
    ]);
    registerBrowserPdfFonts();
    const file = await make(...args);
    if (file === null) throw new Error(none);
    return file;
  };
