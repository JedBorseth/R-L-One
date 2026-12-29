import { Font } from "@react-pdf/renderer";
import { FONT, type FontFamily, type FontWeight } from "./theme";

/**
 * The fonts every PDF is set in: the static cuts of Inter and JetBrains Mono the app already
 * prints with (@fontsource; styles.css imports the same packages), so the PDF embeds real
 * outlines. react-pdf reads WOFF but not WOFF2, so these are the `.woff` files. A font is read
 * only when a document first sets text in it.
 */
export const PDF_FONT_FILES: ReadonlyArray<{
  readonly family: FontFamily;
  readonly weight: FontWeight;
  /** The file's path inside node_modules. */
  readonly file: string;
}> = [
  ...([400, 500, 600, 700] as const).map((weight) => ({
    family: FONT.sans,
    weight,
    file: `@fontsource/inter/files/inter-latin-${weight}-normal.woff`,
  })),
  ...([400, 500, 600, 700] as const).map((weight) => ({
    family: FONT.mono,
    weight,
    file: `@fontsource/jetbrains-mono/files/jetbrains-mono-latin-${weight}-normal.woff`,
  })),
];

let registered = false;

/**
 * Registers the fonts with react-pdf, once. `src` turns a file's node_modules path into what
 * react-pdf can load: a URL in the browser (fonts-browser.ts), a file path in Node
 * (`scripts/pdf/node-fonts.ts`).
 *
 * Words are never hyphenated: a browser doesn't, and "12.3125" or a part code must not break
 * with a hyphen added.
 */
export const registerPdfFonts = (src: (file: string) => string) => {
  if (registered) return;
  registered = true;
  for (const family of [FONT.sans, FONT.mono]) {
    Font.register({
      family,
      fonts: PDF_FONT_FILES.filter((f) => f.family === family).map((f) => ({
        src: src(f.file),
        fontWeight: f.weight,
      })),
    });
  }
  Font.registerHyphenationCallback((word) => [word]);
};
