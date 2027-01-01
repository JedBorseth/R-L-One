import { pointsOf, StyleBlankLayout, withoutPoints } from "@rl-one/domain";
import { fluteWall, layoutOfStyle } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { copyStyle } from "../estimating/copyStyle.ts";
import { decodeRows } from "../estimating/sqlSupport.ts";

/**
 * The RL One style a quote's style words mean (docs/quoting.md, "The quote's style on its
 * item"). A style is kept per flute, and the item takes its flute from it, so a quote whose
 * style RL One has only in other flutes gets it added in the quote's own, copied from the
 * nearest one, rather than none or one that says the wrong flute.
 */

const StyleRow = Schema.Struct({
  id: Schema.Int,
  styleNo: Schema.String,
  fluteCode: Schema.String,
  description: Schema.String,
  live: Schema.Boolean,
  nonCorrugated: Schema.Boolean,
  blankLayout: Schema.NullOr(StyleBlankLayout),
});
type StyleRow = typeof StyleRow.Type;
const FluteRow = Schema.Struct({
  code: Schema.String,
  description: Schema.String,
  boardFlutes: Schema.Array(Schema.String),
});
type FluteRow = typeof FluteRow.Type;
const decodeStyles = decodeRows(StyleRow);
const decodeFlutes = decodeRows(FluteRow);

/** The style a conversion uses: a row RL One has, or one it adds. */
export interface ConversionStyleChoice {
  /** Null when converting adds it. */
  readonly id: number | null;
  readonly styleNo: string;
  readonly fluteCode: string;
  readonly description: string;
  /** The row it is copied from; null for a style RL One has in no flute. */
  readonly copyOf: number | null;
}

interface Word {
  readonly is: RegExp;
  /**
   * What RL One's style may be called, best first: a style number (FEFCO's, with or without its
   * leading zero, as RL numbers them) or a word of its number or name.
   */
  readonly known: ReadonlyArray<string>;
  /** The number and name it is added under when RL One has none of them. */
  readonly own: readonly [string, string];
}

/** Every style word a quote type gives (`SpecDraft.style`), most particular first. */
const WORDS: ReadonlyArray<Word> = [
  {
    is: /^RSC$/,
    known: ["201", "RSC", "REGULAR SLOTTED"],
    own: ["201", "Regular slotted carton"],
  },
  { is: /^HSC$/, known: ["200", "HSC", "HALF SLOTTED"], own: ["200", "Half slotted carton"] },
  {
    is: /^FOL TOP RSC BOTTOM$/,
    known: ["204"],
    own: ["204", "Full overlap top, regular slotted bottom"],
  },
  { is: /^FOL$/, known: ["203", "FOL", "FULL OVERLAP"], own: ["203", "Full overlap carton"] },
  { is: /^TWO PIECE$/, known: ["2201", "TWO PIECE", "2 PIECE", "2PC"], own: ["2201", "Two-piece"] },
  { is: /MAILER/, known: ["427", "MAILER", "101", "DIE CUT"], own: ["427", "Die-cut mailer"] },
  // Not the telescope boxes (300): those are a base and a lid, and this is one piece.
  { is: /^TRAY$/, known: ["TRAY"], own: ["TRAY", "One-piece tray"] },
  { is: /WRAP/, known: ["409", "WRAP", "WRAPAROUND"], own: ["409", "Five-panel wrap"] },
  { is: /^SLEEVE$/, known: ["503", "SLEEVE"], own: ["503", "Sleeve"] },
  { is: /^DIE[- ]CUT$/, known: ["101", "DIE CUT", "102"], own: ["101", "Die cut"] },
  { is: /^PARTITION/, known: ["933", "PARTITION", "PARTITIONS"], own: ["933", "Partition"] },
  { is: /^PAD$/, known: ["901", "PAD", "PADS"], own: ["901", "Pad"] },
  { is: /^SHEET$/, known: ["SHEET", "SHEETS", "901", "PAD"], own: ["SHEET", "Sheet"] },
  { is: /^LAMINATED$/, known: ["LAMINATED", "LAM"], own: ["LAMINATED", "Laminated"] },
  { is: /^KIT$/, known: ["KIT", "KITTING"], own: ["KIT", "Kit"] },
  { is: /^DISPLAY$/, known: ["DISPLAY"], own: ["DISPLAY", "Display"] },
  { is: /^INSERT$/, known: ["INSERT", "INSERTS"], own: ["INSERT", "Insert"] },
  { is: /^MANUAL BLANK$/, known: ["MANUAL"], own: ["MANUAL", "Manual blank"] },
];
/** Anything typed on a custom quote that is none of them. */
const OTHER: Word = { is: /./, known: ["CUSTOM"], own: ["CUSTOM", "Custom"] };

/** A flute for a style of something that is not corrugated board (a kit). */
const NO_FLUTE = "NA";

const plain = (text: string) =>
  text
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
const number = (styleNo: string) => styleNo.toUpperCase().replace(/^0+(?=\d)/, "");
const says = (text: string, word: string) => ` ${plain(text)} `.includes(` ${plain(word)} `);

/** The live styles a word means, all of one number, best name first; none when it has none. */
const stylesOf = (styles: ReadonlyArray<StyleRow>, word: Word): ReadonlyArray<StyleRow> => {
  const live = styles.filter((st) => st.live);
  for (const name of word.known) {
    const hit =
      live.find((st) => number(st.styleNo) === name) ??
      (/^\d+$/.test(name) ? undefined : live.find((st) => says(st.description, name)));
    if (hit) return live.filter((st) => st.styleNo === hit.styleNo);
  }
  return [];
};

/** OrderlineBOX's own code for a double-wall flute (its D is BC) reads as the flute's letters. */
const isSameFlute = (flutes: ReadonlyArray<FluteRow>, code: string, wanted: string) => {
  if (code.toUpperCase() === wanted) return true;
  const row = flutes.find((f) => f.code === code);
  return (
    row !== undefined &&
    (row.boardFlutes.join("").toUpperCase() === wanted || says(row.description, wanted))
  );
};

/**
 * The style for a quote's style words in the flute it is quoted in (null: no corrugated board, as
 * a chipboard partition or a kit has). Without a flute it is never a style of some flute: the
 * item and its job sheet would name one the job is not made in, nor one of another thickness than
 * `material` ("40pt chipboard"). Null only when the quote names no style.
 */
export const chooseStyle = (
  styles: ReadonlyArray<StyleRow>,
  flutes: ReadonlyArray<FluteRow>,
  quoteStyle: string,
  flute: string | null,
  material: string | null = null,
): ConversionStyleChoice | null => {
  const text = quoteStyle.trim().toUpperCase();
  if (text === "") return null;
  const word = WORDS.find((w) => w.is.test(text)) ?? OTHER;
  const wanted = flute?.trim().toUpperCase() || null;
  return inFlute(styles, flutes, stylesOf(styles, word), word.own, wanted, material);
};

/** The thickness a style is for, in points: in its name, or filed as its flute ("40"). */
const stylePoints = (st: StyleRow) =>
  pointsOf(st.description) ?? (/^\d{2,3}$/.test(st.fluteCode) ? Number(st.fluteCode) : null);

/** The one of a style's flutes (`siblings`) that is in `wanted`, or that one to be added. */
const inFlute = (
  styles: ReadonlyArray<StyleRow>,
  flutes: ReadonlyArray<FluteRow>,
  siblings: ReadonlyArray<StyleRow>,
  [ownNo, ownName]: Word["own"],
  wanted: string | null,
  material: string | null,
): ConversionStyleChoice => {
  const use = (st: StyleRow): ConversionStyleChoice => ({
    id: st.id,
    styleNo: st.styleNo,
    fluteCode: st.fluteCode,
    description: st.description,
    copyOf: null,
  });
  if (wanted === null) {
    const solid = siblings.filter((st) => st.nonCorrugated);
    const points = pointsOf(material);
    const plain =
      (points === null ? undefined : solid.find((st) => stylePoints(st) === points)) ??
      solid.find((st) => stylePoints(st) === null);
    if (plain) return use(plain);
  }
  const fluteCode = wanted ?? NO_FLUTE;
  const styleNo = siblings[0]?.styleNo ?? ownNo;
  // One switched off is still that style in that flute: there can be no second.
  const own = styles.find(
    (st) => st.styleNo === styleNo && st.fluteCode.toUpperCase() === fluteCode,
  );
  if (own) return use(own);
  const from =
    siblings.find((st) => isSameFlute(flutes, st.fluteCode, fluteCode)) ??
    siblings.find((st) => fluteWall(st.fluteCode) === fluteWall(fluteCode)) ??
    siblings[0];
  if (from === undefined) {
    return { id: null, styleNo, fluteCode, description: ownName, copyOf: null };
  }
  // RL's style names start with their flute ("C Full Overlap Slotted Carton").
  const [first = "", ...rest] = from.description.split(" ");
  const named =
    first !== "" && (first === from.fluteCode || isSameFlute(flutes, from.fluteCode, first));
  return {
    id: null,
    styleNo,
    fluteCode,
    description: named
      ? [...(wanted === null ? [] : [fluteCode]), ...rest].join(" ")
      : // Nor of the thickness it is copied from: a hex pad is not "Pad 10pt Flute".
        withoutPoints(from.description),
    copyOf: from.id,
  };
};

/** The styles that go by a slotted box's flaps, which the quote says. */
const BY_FLAPS = /^(RSC|HSC|FOL|SLEEVE|TWO PIECE)/;

/**
 * The style of the item a quote rebuilds, when it still says what the quote is of: the quote's
 * own style, one of the same layout, or whatever style the item has when it is quoted as what it
 * is (`asItIs`). "Die cut" and a mailer's style are both cut on a die, so an item keeps the more
 * particular one it has, in the flute it is quoted in.
 */
export const keptStyle = (
  styles: ReadonlyArray<StyleRow>,
  flutes: ReadonlyArray<FluteRow>,
  styleId: number | null,
  quoteStyle: string | undefined,
  flute: string | null,
  asItIs: boolean,
  material: string | null = null,
): ConversionStyleChoice | null => {
  const own = styles.find((st) => st.id === styleId);
  if (own === undefined) return null;
  const wanted = flute?.trim().toUpperCase() || null;
  const chosen = quoteStyle ? chooseStyle(styles, flutes, quoteStyle, flute, material) : null;
  const like =
    chosen === null
      ? undefined
      : styles.find(
          (st) => (chosen.id ?? chosen.copyOf) === st.id || st.styleNo === chosen.styleNo,
        );
  const ownLayout = layoutOfStyle(own);
  const same =
    quoteStyle === undefined ||
    chosen === null ||
    number(chosen.styleNo) === number(own.styleNo) ||
    (like !== undefined && ownLayout !== null && layoutOfStyle(like) === ownLayout) ||
    (asItIs && !BY_FLAPS.test(quoteStyle.trim().toUpperCase()));
  if (!same) return null;
  const points = pointsOf(material);
  const otherThickness =
    wanted === null && points !== null && ![null, points].includes(stylePoints(own));
  if (otherThickness || (wanted !== null && !isSameFlute(flutes, own.fluteCode, wanted))) {
    const siblings = styles.filter((st) => st.styleNo === own.styleNo);
    return inFlute(styles, flutes, siblings, [own.styleNo, own.description], wanted, material);
  }
  return {
    id: own.id,
    styleNo: own.styleNo,
    fluteCode: own.fluteCode,
    description: own.description,
    copyOf: null,
  };
};

export const readStyles = Effect.fn("readStyles")(function* (sql: SqlClient.SqlClient) {
  const [styles, flutes] = yield* Effect.all(
    [
      decodeStyles(sql`
        SELECT id, style_no AS "styleNo", flute_code AS "fluteCode", description, live,
               non_corrugated AS "nonCorrugated", blank_layout AS "blankLayout"
        FROM styles ORDER BY style_no, flute_code
      `),
      decodeFlutes(sql`
        SELECT code, description, board_flutes AS "boardFlutes" FROM flutes
      `),
    ],
    { concurrency: "unbounded" },
  );
  return { styles, flutes };
});

/**
 * The chosen style's id, adding it (and its flute, when RL One has no record of it) first when
 * it is a new one. Joins the caller's transaction.
 */
export const ensureStyle = Effect.fn("ensureStyle")(function* (
  sql: SqlClient.SqlClient,
  style: ConversionStyleChoice,
  /** RL One's flutes, as `readStyles` read them. */
  flutes: ReadonlyArray<FluteRow>,
) {
  if (style.id !== null) return style.id;
  const { styleNo, fluteCode, description } = style;
  // A flute the old system had under another code (its D is BC) lends its thickness, stack and
  // glue flap.
  const like = flutes.find((f) => f.code !== fluteCode && isSameFlute(flutes, f.code, fluteCode));
  const letters = fluteCode !== NO_FLUTE && fluteWall(fluteCode) === "DW" ? [...fluteCode] : [];
  yield* sql`
    INSERT INTO flutes (code, description, board_flutes, glue_flap_16ths, thickness_16ths,
                        stack_height, take_up)
    SELECT ${fluteCode}, ${fluteCode === NO_FLUTE ? "Not corrugated" : `${fluteCode} flute`},
           ${letters.slice(0, 3)}::text[], coalesce(f.glue_flap_16ths, 0),
           coalesce(f.thickness_16ths, 0), coalesce(f.stack_height, 0), coalesce(f.take_up, 0)
    FROM (SELECT 1) one LEFT JOIN flutes f ON f.code = ${like?.code ?? null}
    ON CONFLICT (code) DO NOTHING
  `;
  const copied = style.copyOf === null ? null : yield* copyStyle(sql, style.copyOf, style);
  if (copied !== null) {
    if (fluteCode === NO_FLUTE) {
      yield* sql`UPDATE styles SET non_corrugated = true WHERE id = ${copied}`;
    }
    return copied;
  }
  // Its sizes are typed: the engine has no blank layout for a style RL One did not know.
  yield* sql`
    INSERT INTO styles (style_no, flute_code, description, dims_mode, manual_dimensions,
                        non_corrugated)
    VALUES (${styleNo}, ${fluteCode}, ${description}, 'manual', true, ${fluteCode === NO_FLUTE})
    ON CONFLICT (style_no, flute_code) DO NOTHING
  `;
  const [row] = yield* sql<{ id: number }>`
    SELECT id FROM styles WHERE style_no = ${styleNo} AND flute_code = ${fluteCode}
  `;
  return row!.id;
}, Effect.orDie);
