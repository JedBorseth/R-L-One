import inter400 from "@fontsource/inter/files/inter-latin-400-normal.woff?url";
import inter500 from "@fontsource/inter/files/inter-latin-500-normal.woff?url";
import inter600 from "@fontsource/inter/files/inter-latin-600-normal.woff?url";
import inter700 from "@fontsource/inter/files/inter-latin-700-normal.woff?url";
import mono400 from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff?url";
import mono500 from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff?url";
import mono600 from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-600-normal.woff?url";
import mono700 from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff?url";
import { registerPdfFonts } from "./fonts";

/** Where Vite serves each font file (hashed, cached for good after a deploy). */
const URLS: Readonly<Record<string, string>> = {
  "@fontsource/inter/files/inter-latin-400-normal.woff": inter400,
  "@fontsource/inter/files/inter-latin-500-normal.woff": inter500,
  "@fontsource/inter/files/inter-latin-600-normal.woff": inter600,
  "@fontsource/inter/files/inter-latin-700-normal.woff": inter700,
  "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff": mono400,
  "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff": mono500,
  "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-600-normal.woff": mono600,
  "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff": mono700,
};

/** Registers the PDF fonts in the browser, from the website's own copies. */
export const registerBrowserPdfFonts = () =>
  registerPdfFonts((file) => {
    const url = URLS[file];
    if (url === undefined) throw new Error(`No URL for the PDF font ${file}`);
    // react-pdf fetches it; a path alone would be read against the page's address.
    return new URL(url, window.location.href).href;
  });
