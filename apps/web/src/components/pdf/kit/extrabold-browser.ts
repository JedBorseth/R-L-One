import inter800 from "@fontsource/inter/files/inter-latin-800-normal.woff?url";
import { registerExtraBold } from "./extrabold";

/** Registers Inter 800 in the browser, from the website's own copy (fonts-browser.ts's way). */
export const registerBrowserExtraBold = () =>
  registerExtraBold(() => new URL(inter800, window.location.href).href);
