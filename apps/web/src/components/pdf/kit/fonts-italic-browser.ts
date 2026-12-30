import inter500Italic from "@fontsource/inter/files/inter-latin-500-italic.woff?url";
import { registerPdfItalic } from "./fonts-italic";

/** Registers Inter 500 italic in the browser, from the website's own copy (fonts-browser.ts). */
export const registerBrowserPdfItalic = () =>
  registerPdfItalic(() => new URL(inter500Italic, window.location.href).href);
