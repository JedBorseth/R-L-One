import type { SpecStatus } from "@rl-one/domain";
import { parseInches } from "@rl-one/domain/quoting";
import * as Schema from "effect/Schema";
import { StatusBadge, type Tone } from "@/components/app/page";
import type { FacetOption } from "@/components/data-table/features";
import { inchText } from "@/lib/units";

/** Sixteenths of an inch as decimal inches, as on the job sheet: 293 → 18.3125″, 296 → 18.5″. */
export const formatSixteenths = (value: number) => `${inchText(value)}″`;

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

/** A list's Board cell: the flute in a chip, then the grade without it. */
export function BoardCell({
  grade,
  flute,
}: {
  readonly grade: string | null;
  readonly flute: string | null;
}) {
  return (
    <span className="inline-flex items-baseline gap-1.5">
      {flute ? (
        <span className="bg-muted rounded px-1.5 py-0.5 font-mono text-[11.5px] font-medium">
          {flute}
        </span>
      ) : null}
      <span className="text-muted-foreground max-w-[140px] truncate text-[13px]">
        {gradeWithoutFlute(grade, flute) ?? (flute ? "" : "—")}
      </span>
    </span>
  );
}
