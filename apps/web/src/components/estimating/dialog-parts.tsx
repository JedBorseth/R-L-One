import * as Schema from "effect/Schema";

/** Sentinel for "no value" in a select (Radix selects cannot hold an empty string). */
export const NONE = "_none";

interface Code {
  readonly code: string;
  readonly description: string;
}

/** "B · B flute", or the code alone when it has no description. */
export const codeName = ({ code, description }: Code) =>
  description ? `${code} · ${description}` : code;

/** Select options for some codes, starting with `current` when it is no longer among them. */
export const codeOptions = (codes: ReadonlyArray<Code>, current: string | null = null) => [
  ...(current && !codes.some((c) => c.code === current)
    ? [{ value: current, label: current }]
    : []),
  ...codes.map((c) => ({ value: c.code, label: codeName(c) })),
];

/** A number box that may be left blank, and otherwise holds 0 or more. */
export const blankOrFromZero = (message: string) =>
  Schema.UndefinedOr(Schema.Number.check(Schema.isGreaterThanOrEqualTo(0, { message })));

/** What a style is known by: its number, in one flute. */
export const StyleKey = {
  styleNo: Schema.String.check(
    Schema.isPattern(/^[A-Z0-9]{1,10}$/, { message: "Style numbers are 1–10 letters and digits" }),
  ),
  fluteCode: Schema.String.check(Schema.isMinLength(1, { message: "Choose a flute" })),
};

/** What is wrong with the rows of a form, as the answer in place of the rows to save. */
export const refused = (message: string) => ({ ok: false, message }) as const;
