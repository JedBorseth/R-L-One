import * as Schema from "effect/Schema";

/**
 * An item or quote an AI read from an old file (a quote letter, a spec sheet) instead of a
 * person keying it in (docs/orderline-departures.md, "AI-converted items and quotes"). Until
 * someone checks it and marks it checked, an item cannot be approved and a quote cannot be
 * submitted, approved, sent, marked won or converted. Once checked it still says where it
 * came from.
 */

/** How sure the conversion was of what it read. */
export const AiConfidence = Schema.Literals(["high", "medium", "low"]);
export type AiConfidence = typeof AiConfidence.Type;

export class AiConversion extends Schema.Class<AiConversion>("AiConversion")({
  /** The file it was read from, as the import recorded it (a path or a file name). */
  sourceFile: Schema.String,
  convertedAt: Schema.Date,
  confidence: AiConfidence,
  /** What the AI guessed or could not read, for whoever checks it; empty when nothing. */
  notes: Schema.String,
  /** When someone marked it checked; null until then. */
  reviewedAt: Schema.NullOr(Schema.Date),
  /** Who marked it checked (staff name). */
  reviewedByName: Schema.NullOr(Schema.String),
}) {}

/** Marks a new item or quote as converted by AI (`createSpec`, `createQuote`). */
export const AiConversionInput = Schema.Struct({
  sourceFile: Schema.String.pipe(
    Schema.check(Schema.isMinLength(1)),
    Schema.check(Schema.isMaxLength(500)),
  ),
  confidence: AiConfidence,
  notes: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isMaxLength(4000)))),
});
export type AiConversionInput = typeof AiConversionInput.Type;

/** Converted by AI and not checked yet: approving, sending and converting wait for a check. */
export const awaitsAiReview = (conversion: AiConversion | null): boolean =>
  conversion !== null && conversion.reviewedAt === null;
