import { AiConfidence, AiConversion, type AiConversionInput } from "@rl-one/domain";
import * as Schema from "effect/Schema";

/**
 * The `ai_*` columns `specs` and `quotes` share: where an AI-converted record came from and
 * whether someone has checked it (docs/orderline-departures.md, "AI-converted items and
 * quotes").
 */

/** The columns as `aiSelect` reads them, for a row schema. */
export const AiRowFields = {
  aiSourceFile: Schema.NullOr(Schema.String),
  aiConvertedAt: Schema.NullOr(Schema.Date),
  aiConfidence: Schema.NullOr(AiConfidence),
  aiNotes: Schema.String,
  aiReviewedAt: Schema.NullOr(Schema.Date),
  aiReviewedByName: Schema.NullOr(Schema.String),
};

export interface AiRow {
  readonly aiSourceFile: string | null;
  readonly aiConvertedAt: Date | null;
  readonly aiConfidence: AiConfidence | null;
  readonly aiNotes: string;
  readonly aiReviewedAt: Date | null;
  readonly aiReviewedByName: string | null;
}

/** SQL selecting `AiRowFields` from table alias `t`. Both come from code, never from input. */
export const aiSelect = (t: string) => `
  ${t}.ai_source_file AS "aiSourceFile", ${t}.ai_converted_at AS "aiConvertedAt",
  ${t}.ai_confidence AS "aiConfidence", ${t}.ai_notes AS "aiNotes",
  ${t}.ai_reviewed_at AS "aiReviewedAt",
  (SELECT nullif(u.name, '') FROM auth_user u WHERE u.id = ${t}.ai_reviewed_by)
    AS "aiReviewedByName"`;

/** SQL true when table alias `t` was converted by AI and nobody has checked it yet. */
export const aiUnreviewedSql = (t: string) =>
  `(${t}.ai_source_file IS NOT NULL AND ${t}.ai_reviewed_at IS NULL)`;

/** The record's conversion; null for one a person made. */
export const aiConversionOf = (row: AiRow): AiConversion | null =>
  row.aiSourceFile === null || row.aiConvertedAt === null || row.aiConfidence === null
    ? null
    : new AiConversion({
        sourceFile: row.aiSourceFile,
        convertedAt: row.aiConvertedAt,
        confidence: row.aiConfidence,
        notes: row.aiNotes,
        reviewedAt: row.aiReviewedAt,
        reviewedByName: row.aiReviewedAt === null ? null : row.aiReviewedByName,
      });

/** The row without its `ai*` columns. */
export const withoutAiColumns = <A extends AiRow>(row: A): Omit<A, keyof typeof AiRowFields> => {
  const {
    aiSourceFile: _f,
    aiConvertedAt: _c,
    aiConfidence: _k,
    aiNotes: _n,
    aiReviewedAt: _r,
    aiReviewedByName: _b,
    ...rest
  } = row;
  return rest;
};

/** The columns a new record converted by AI is inserted with; none for one a person made. */
export const aiInsertColumns = (input: AiConversionInput | undefined) =>
  input === undefined
    ? {}
    : {
        ai_source_file: input.sourceFile.trim(),
        ai_converted_at: new Date(),
        ai_confidence: input.confidence,
        ai_notes: input.notes?.trim() ?? "",
      };

/**
 * The columns a copy takes from a record nobody has checked: the copy carries the same
 * unchecked AI data. A checked record copies clean.
 */
export const AI_COPY_COLUMNS = "ai_source_file, ai_converted_at, ai_confidence, ai_notes";

/**
 * The conversion as a member of staff may see it: its notes can quote the prices read from
 * the file, so they need `prices.view`.
 */
export const redactAiConversion = (
  conversion: AiConversion | null,
  seesPrices: boolean,
): AiConversion | null =>
  conversion === null || seesPrices || conversion.notes === ""
    ? conversion
    : new AiConversion({ ...conversion, notes: "" });
