import {
  type PartitionItemSheet,
  partitionNumberOut,
  partitionSheetKeys,
  type SpecDesignPatch,
  SpecPartition,
  ValidationFailed,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

/** The design fields a partition's sheet count follows from. */
const FOLLOWS: ReadonlyArray<keyof SpecDesignPatch> = [
  "partitionPieces",
  "stockBoardPartId",
  "sheetDeckle16ths",
  "sheetChop16ths",
  "sheet2Deckle16ths",
  "sheet2Chop16ths",
  "numberOutDeckle",
  "numberOutChop",
  "numberOutDeckle2",
  "numberOutChop2",
];

const Row = Schema.Struct({
  partition: SpecPartition,
  onStock: Schema.Boolean,
  stockDeckle: Schema.Int,
  stockChop: Schema.Int,
  blankWidth: Schema.Int,
  blankLength: Schema.Int,
  blank2Width: Schema.Int,
  blank2Length: Schema.Int,
  sheetDeckle: Schema.Int,
  sheetChop: Schema.Int,
  sheet2Deckle: Schema.Int,
  sheet2Chop: Schema.Int,
  outDeckle: Schema.Int,
  outChop: Schema.Int,
  outDeckle2: Schema.Int,
  outChop2: Schema.Int,
});
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));

const to16ths = (inches: number) => Math.round(inches * 16);
const nearly = (a: number, b: number) => Math.abs(a - b) <= 1;

/**
 * Keeps a partition's number out right after a write to its design: works it out from the piece
 * list on the item's own sheet (`partitionNumberOut`), so Board to order, a board decision, the
 * job sheet and the board to issue all count sheets of whole partitions, not one sheet a
 * partition. An item brought over from the old system holds its sheet as its blank; once it has
 * a piece list, that becomes its sheet and a long piece its blank.
 */
export const settlePartition = Effect.fn("settlePartition")(function* (
  sql: SqlClient.SqlClient,
  versionId: number,
  input: SpecDesignPatch,
) {
  if (!FOLLOWS.some((key) => input[key] !== undefined)) return;
  const [v] = yield* sql`
    SELECT v.partition_pieces AS partition, sb.id IS NOT NULL AS "onStock",
           coalesce(sb.deckle_16ths, 0) AS "stockDeckle", coalesce(sb.chop_16ths, 0) AS "stockChop",
           coalesce(v.blank_width_16ths, 0) AS "blankWidth",
           coalesce(v.blank_length_16ths, 0) AS "blankLength",
           coalesce(v.blank2_width_16ths, 0) AS "blank2Width",
           coalesce(v.blank2_length_16ths, 0) AS "blank2Length",
           coalesce(v.sheet_deckle_16ths, 0) AS "sheetDeckle",
           coalesce(v.sheet_chop_16ths, 0) AS "sheetChop",
           v.sheet2_deckle_16ths AS "sheet2Deckle", v.sheet2_chop_16ths AS "sheet2Chop",
           v.number_out_deckle AS "outDeckle", v.number_out_chop AS "outChop",
           v.number_out_deckle2 AS "outDeckle2", v.number_out_chop2 AS "outChop2"
    FROM spec_versions v LEFT JOIN parts sb ON sb.id = v.stock_board_part_id
    WHERE v.id = ${versionId} AND v.partition_pieces IS NOT NULL
  `.pipe(Effect.flatMap(decodeRows), Effect.orDie);
  if (!v) return;
  const p = v.partition;
  const keys = partitionSheetKeys(p);
  const pieceOf = (key: string | undefined) =>
    p.pieces.find((x) => x.key === key) ?? p.pieces.find((x) => x.perUnit > 0);
  const firstPiece = pieceOf(keys[0] === "set" ? "long" : keys[0]);
  if (!firstPiece) return;
  const listGiven = input.partitionPieces !== undefined;
  const pieceSize = (x: { readonly heightIn: number; readonly lengthIn: number }) =>
    [to16ths(x.heightIn), to16ths(x.lengthIn)] as const;
  const isPiece = (w: number, l: number, x: (typeof p.pieces)[number]) => {
    const [h, len] = pieceSize(x);
    return (nearly(w, h) && nearly(l, len)) || (nearly(w, len) && nearly(l, h));
  };
  const hasBlank = v.blankWidth > 0 && v.blankLength > 0;
  const blankIsPiece = hasBlank && isPiece(v.blankWidth, v.blankLength, firstPiece);
  const recorded = v.sheetDeckle > 0 && v.sheetChop > 0;
  // The old system kept a partition's sheet as its blank, one out.
  const blankIsSheet =
    !recorded && !v.onStock && hasBlank && !blankIsPiece && v.outDeckle * v.outChop === 1;
  const [deckle, chop] = recorded
    ? [v.sheetDeckle, v.sheetChop]
    : v.onStock
      ? [v.stockDeckle, v.stockChop]
      : blankIsSheet
        ? [v.blankWidth, v.blankLength]
        : [0, 0];
  // No sheet on file: it is the blank times the number out, so that number stands.
  if (deckle <= 0 || chop <= 0) return;

  // A number typed on the item; one that came with a list that names no sheet is only a default.
  const askedFor = (key: string | undefined, typed: boolean, out: number) =>
    typed && !(listGiven && !p.sheets.some((s) => s.key === key)) ? out : undefined;
  const first: PartitionItemSheet = {
    widthIn: deckle / 16,
    lengthIn: chop / 16,
    stock: v.onStock,
    asked: askedFor(
      keys[0],
      input.numberOutDeckle !== undefined || input.numberOutChop !== undefined,
      v.outDeckle * v.outChop,
    ),
  };
  const own2 = v.sheet2Deckle > 0 && v.sheet2Chop > 0;
  const second: PartitionItemSheet | null =
    keys.length < 2
      ? null
      : {
          widthIn: (own2 ? v.sheet2Deckle : deckle) / 16,
          lengthIn: (own2 ? v.sheet2Chop : chop) / 16,
          stock: v.onStock,
          asked: askedFor(
            keys[1],
            input.numberOutDeckle2 !== undefined || input.numberOutChop2 !== undefined,
            v.outDeckle2 * v.outChop2,
          ),
        };
  const out = partitionNumberOut(p, { first, second });
  if (!out.ok) return yield* new ValidationFailed({ message: out.message });

  const secondPiece = keys.length < 2 ? undefined : pieceOf(keys[1]);
  const [firstW, firstL] = pieceSize(firstPiece);
  const rowsFor = (
    was: readonly [number, number],
    now: { readonly up: number; readonly across: number; readonly along: number },
  ) => (was[0] * was[1] === now.up ? was : ([now.across, now.along] as const));
  const [outDeckle, outChop] = rowsFor([v.outDeckle, v.outChop], out.first);
  yield* sql`
    UPDATE spec_versions SET ${sql.update({
      partition_pieces: JSON.stringify(out.partition),
      number_out_deckle: outDeckle,
      number_out_chop: outChop,
      ...(blankIsSheet ? { sheet_deckle_16ths: deckle, sheet_chop_16ths: chop } : {}),
      ...(blankIsSheet || (listGiven && !blankIsPiece && input.blankWidth16ths === undefined)
        ? { blank_width_16ths: firstW, blank_length_16ths: firstL }
        : {}),
      // Cut together, a sheet's number out is whole partitions; apart, pieces of one kind.
      pieces_per_unit: keys[0] === "set" ? 1 : firstPiece.perUnit,
      ...(secondPiece && out.second
        ? {
            pieces2_per_unit: secondPiece.perUnit,
            number_out_deckle2: rowsFor([v.outDeckle2, v.outChop2], out.second)[0],
            number_out_chop2: rowsFor([v.outDeckle2, v.outChop2], out.second)[1],
            ...(own2 ? {} : { sheet2_deckle_16ths: deckle, sheet2_chop_16ths: chop }),
            ...(isPiece(v.blank2Width, v.blank2Length, secondPiece)
              ? {}
              : {
                  blank2_width_16ths: pieceSize(secondPiece)[0],
                  blank2_length_16ths: pieceSize(secondPiece)[1],
                }),
          }
        : {
            pieces2_per_unit: 0,
            blank2_width_16ths: 0,
            blank2_length_16ths: 0,
            number_out_deckle2: 1,
            number_out_chop2: 1,
            sheet2_deckle_16ths: 0,
            sheet2_chop_16ths: 0,
          }),
    })} WHERE id = ${versionId}
  `.pipe(Effect.orDie);
});
