import { plantToday } from "@/lib/typed-date";

/**
 * The plant's date when the server drew this page, which the page carries on its `<html>`
 * (`routes/__root.tsx`). What a screen shows while it is taken over from the server has to be what
 * the server drew: this device's own date can be another one, as with a wrong clock, or a page
 * sent just before midnight.
 *
 * `plantToday`, as every page loads this, the sign-in page included.
 */
export const servedDay = (): string =>
  (typeof document === "undefined" ? undefined : document.documentElement.dataset.today) ??
  plantToday();
