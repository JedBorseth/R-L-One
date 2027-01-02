import type { ReferenceCode } from "@rl-one/domain";

/** The choice for "no reason" (a select item cannot have an empty value). */
export const NONE = "none";

export const codeOptions = (codes: ReadonlyArray<ReferenceCode>) =>
  codes.map((c) => ({ value: c.code, label: c.description || c.code }));

export const reasonOptions = (codes: ReadonlyArray<ReferenceCode>) => [
  { value: NONE, label: "No reason given" },
  ...codeOptions(codes),
];
