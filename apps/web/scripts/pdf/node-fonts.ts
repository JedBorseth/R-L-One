import { createRequire } from "node:module";
import { registerPdfFonts } from "../../src/components/pdf/kit/fonts.ts";

/** Registers the PDF fonts in Node (scripts and tests), from the files in node_modules. */
export const registerNodePdfFonts = () => {
  const require = createRequire(import.meta.url);
  registerPdfFonts((file) => require.resolve(file));
};
