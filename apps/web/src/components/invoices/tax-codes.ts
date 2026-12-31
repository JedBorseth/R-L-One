import { type ReferenceCode, TaxCodeAttributes, type TaxComponent } from "@rl-one/domain";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { formatRate } from "@/lib/format";

const decodeAttributes = Schema.decodeUnknownOption(TaxCodeAttributes);

/**
 * A tax code's rate, or null when it has none: a code imported from OrderlineBOX can arrive
 * without one, and an invoice under it can't be issued until accounting sets it.
 */
export const taxCodeRate = (
  codes: ReadonlyArray<ReferenceCode>,
  code: string | null,
): number | null => {
  if (code === null) return null;
  const rate = codes.find((c) => c.code === code)?.attributes.ratePct;
  return typeof rate === "number" ? rate : null;
};

/**
 * How a tax code reads in a picker: "G · GST 5%" from its description, "X · 5%" when it has
 * none, and "3 · no rate set" for a code with no rate, so it never passes for 0%.
 */
export const taxCodeLabel = (codes: ReadonlyArray<ReferenceCode>, code: string): string => {
  const description = codes.find((c) => c.code === code)?.description.trim() ?? "";
  const named = description !== "" && description !== code ? description : null;
  const rate = taxCodeRate(codes, code);
  if (rate === null) return named ? `${code} · ${named} (no rate set)` : `${code} · no rate set`;
  return named ? `${code} · ${named}` : `${code} · ${formatRate(rate)}%`;
};

/** A code's rate and parts as they decode; none for one whose values don't read as a tax code. */
export const taxCodeAttributes = (code: ReferenceCode): Partial<TaxCodeAttributes> =>
  Option.getOrElse(decodeAttributes(code.attributes), () => ({}));

const partsOf = (code: ReferenceCode | undefined): ReadonlyArray<TaxComponent> =>
  Option.match(decodeAttributes(code?.attributes), {
    onNone: () => [],
    onSome: (attributes) => attributes.components ?? [],
  });

/** The tax code charges PST, as one of its parts. */
export const chargesPst = (codes: ReadonlyArray<ReferenceCode>, code: string | null): boolean =>
  partsOf(codes.find((c) => c.code === code)).some((part) => part.name.toUpperCase() === "PST");

/** Some active tax code carries a registration number of its own, which prints under its tax. */
export const numbersOnCodes = (codes: ReadonlyArray<ReferenceCode>): boolean =>
  codes.some(
    (c) =>
      c.active &&
      (Boolean(c.attributes.registrationNo) || partsOf(c).some((part) => part.registrationNo)),
  );
