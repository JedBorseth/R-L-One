import { LIMITS, type SpecStatus } from "@rl-one/domain";
import { parseInches } from "@rl-one/domain/quoting";
import * as Schema from "effect/Schema";
import { StatusBadge, type Tone } from "@/components/app/page";
import type { FacetOption } from "@/components/data-table/features";
import { formatNumber } from "@/lib/format";
import { inchText } from "@/lib/units";

/** Sixteenths of an inch as decimal inches, as on the job sheet: 293 → 18.3125″, 296 → 18.5″. */
export const formatSixteenths = (value: number) => `${inchText(value)}″`;

/** Inches as typed ("18 5/16", "18.3125") to the nearest sixteenth; blank is 0, nonsense undefined. */
export const parseSixteenths = (text: string): number | undefined => {
  if (text.trim() === "") return 0;
  const inches = parseInches(text);
  return Number.isFinite(inches) && inches >= 0 ? Math.round(inches * 16) : undefined;
};

/** Sixteenths as inches to type over: 293 → "18.3125", 0 → "". */
export const sixteenthsText = (value: number) =>
  value === 0 ? "" : formatSixteenths(value).replace("″", "");

/** Decimals cut short still mean the sixteenth beside them: 18.31 is 18 5/16, and so is 18.3. */
const CUT_SHORT = 0.0126;

/**
 * Why a typed size can't be taken, or undefined. Sizes are kept in sixteenths of an inch, so one
 * that isn't near a sixteenth (9.03) is asked about rather than changed without a word.
 */
export const sizeProblem = (text: string): string | undefined => {
  const sixteenths = parseSixteenths(text);
  if (sixteenths === undefined) return "Enter inches, e.g. 18.3125";
  if (text.trim() === "") return undefined;
  if (sixteenths > LIMITS.sixteenths) {
    return `That is over ${formatNumber(LIMITS.inches)} inches: check the size`;
  }
  const inches = parseInches(text);
  const gone = sixteenths === 0 && inches > 0;
  if (!gone && Math.abs(inches - sixteenths / 16) <= CUT_SHORT) return undefined;
  const under = Math.floor(inches * 16);
  return `Sizes are kept to 1/16 of an inch: enter ${under === 0 ? "" : `${inchText(under)} or `}${inchText(under + 1)}`;
};

/** A box or sheet with a length but no width, or the other way round. */
export const halfSize = (length: string, width: string): string | undefined =>
  (parseSixteenths(length) ?? 0) > 0 === (parseSixteenths(width) ?? 0) > 0
    ? undefined
    : "Enter both the length and the width";

/** A form field holding inches. */
export const InchesField = Schema.String.check(Schema.makeFilter((v: string) => sizeProblem(v)));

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
      <span data-kept="" className="text-muted-foreground max-w-[140px] truncate text-[13px]">
        {gradeWithoutFlute(grade, flute) ?? (flute ? "" : "—")}
      </span>
    </span>
  );
}
