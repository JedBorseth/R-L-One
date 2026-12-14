/**
 * The parity tracker's areas, plans and levels. Kept apart from `parity.ts`, which decodes
 * the tracker's JSON, so the progress route's search parser (which ships in the entry chunk)
 * does not bundle the tracker with every page.
 */

export const areas = [
  "sales",
  "estimating",
  "production",
  "purchasing",
  "stock",
  "despatch",
  "transport",
  "finance",
  "reports",
  "admin",
] as const;
export type Area = (typeof areas)[number];

export const plans = ["phase-1", "later", "open", "wont-build"] as const;
export type Plan = (typeof plans)[number];

/** Furthest along first. */
export const levels = ["done", "e2e", "ui", "api", "none"] as const;
export type Level = (typeof levels)[number];
