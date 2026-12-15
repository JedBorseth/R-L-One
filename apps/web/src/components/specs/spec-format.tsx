import type { SpecStatus } from "@rl-one/domain";
import { parseInches } from "@rl-one/domain/quoting";
import * as Schema from "effect/Schema";
import { StatusBadge, type Tone } from "@/components/app/page";
import type { FacetOption } from "@/components/data-table/features";

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** Sixteenths of an inch as inches with a reduced fraction: 293 → 18 5/16″, 296 → 18 1/2″. */
export const formatSixteenths = (value: number) => {
  const whole = Math.floor(value / 16);
  const rest = value % 16;
  if (rest === 0) return `${whole}″`;
  const d = gcd(rest, 16);
  const fraction = `${rest / d}/${16 / d}`;
  return whole === 0 ? `${fraction}″` : `${whole} ${fraction}″`;
};

/** Inches as typed ("18 5/16", "18.3125") to the nearest sixteenth; blank is 0, nonsense undefined. */
export const parseSixteenths = (text: string): number | undefined => {
  if (text.trim() === "") return 0;
  const inches = parseInches(text);
  return Number.isFinite(inches) && inches >= 0 ? Math.round(inches * 16) : undefined;
};

/** Sixteenths as inches to type over: 293 → "18 5/16", 0 → "". */
export const sixteenthsText = (value: number) =>
  value === 0 ? "" : formatSixteenths(value).replace("″", "");

/** A form field holding inches. */
export const InchesField = Schema.String.check(
  Schema.makeFilter((v: string) =>
    parseSixteenths(v) === undefined ? "Enter inches, e.g. 18 5/16" : undefined,
  ),
);

/** L × W × D, dropping a zero depth (sheets and pads have two dimensions). */
export const formatDimensions = (length: number, width: number, depth: number) =>
  [length, width, ...(depth > 0 ? [depth] : [])].map(formatSixteenths).join(" × ");

export const specStatusTone: Record<SpecStatus, Tone> = {
  pending: "neutral",
  unapproved: "warning",
  approved: "info",
  live: "success",
  dead: "critical",
};

export const specStatusLabel: Record<SpecStatus, string> = {
  pending: "Pending",
  unapproved: "Unapproved",
  approved: "Approved",
  live: "Live",
  dead: "Dead",
};

export const specStatusOptions: ReadonlyArray<FacetOption> = (
  ["pending", "unapproved", "approved", "live", "dead"] as const
).map((value) => ({ value, label: specStatusLabel[value] }));

export function SpecStatusBadge({ status }: { readonly status: SpecStatus }) {
  return <StatusBadge tone={specStatusTone[status]}>{specStatusLabel[status]}</StatusBadge>;
}

/** Board grades often end in their flute ("ECT32 C"); drop it where the flute shows beside. */
export const gradeWithoutFlute = (grade: string | null, flute: string | null) => {
  if (!grade) return grade;
  if (!flute) return grade;
  const suffix = ` ${flute}`;
  return grade.endsWith(suffix) ? grade.slice(0, -suffix.length) : grade;
};
