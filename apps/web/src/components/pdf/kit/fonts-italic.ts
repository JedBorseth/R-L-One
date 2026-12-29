import { Font } from "@react-pdf/renderer";
import { FONT } from "./theme";

/**
 * Inter 500 italic, for the few words a document sets in italic (the acknowledgement's "Please
 * send your PO number"). Registered apart from fonts.ts, by the documents that use it: react-pdf
 * adds it to the Inter family registered there. `src` as in `registerPdfFonts`.
 */
export const PDF_ITALIC_FILE = "@fontsource/inter/files/inter-latin-500-italic.woff";

let registered = false;

/** Registers Inter 500 italic with react-pdf, once. */
export const registerPdfItalic = (src: (file: string) => string) => {
  if (registered) return;
  registered = true;
  Font.register({
    family: FONT.sans,
    fonts: [{ src: src(PDF_ITALIC_FILE), fontWeight: 500, fontStyle: "italic" }],
  });
};
