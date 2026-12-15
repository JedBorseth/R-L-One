import type { SpecStatus } from "@rl-one/domain";
import { StatusBadge, type Tone } from "@/components/app/page";
import type { FacetOption } from "@/components/data-table/features";
import { inchText } from "@/lib/units";

/** Sixteenths of an inch as decimal inches, as on the job sheet: 293 → 18.3125″, 296 → 18.5″. */
export const formatSixteenths = (value: number) => `${inchText(value)}″`;

/** L × W × D, dropping a zero depth (sheets and pads have two dimensions). */
export const formatDimensions = (length: number, width: number, depth: number) =>
  [length, width, ...(depth > 0 ? [depth] : [])].map(formatSixteenths).join(" × ");

const specStatusTone: Record<SpecStatus, Tone> = {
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
