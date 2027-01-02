import * as Schema from "effect/Schema";

/**
 * A partition item's pieces and how they are cut (Trello card 121): "Every partition stays one item
 * with one price. RL One tracks the length pieces and width pieces underneath." A won partition
 * quote writes it on the item (`spec_versions.partition`). The sheets the job buys are the item's
 * own components.
 */

/** Long pieces run the box's length, short pieces its width; a pad is one piece. */
export const PartitionPieceKey = Schema.Literals(["long", "short", "pad"]);
export type PartitionPieceKey = typeof PartitionPieceKey.Type;

export const SpecPartitionPiece = Schema.Struct({
  key: PartitionPieceKey,
  label: Schema.String,
  /** In one partition. */
  perUnit: Schema.Number,
  /** As high as the partition, as long as the box's length or width. */
  heightIn: Schema.Number,
  lengthIn: Schema.Number,
  slots: Schema.Number,
});

export const SpecPartitionSheet = Schema.Struct({
  /** "set" when it carries whole partitions, else the piece's key. */
  key: Schema.String,
  label: Schema.String,
  widthIn: Schema.Number,
  lengthIn: Schema.Number,
  /** Partitions a sheet ("set"), else pieces a sheet. */
  up: Schema.Number,
  /** Taken from stock with spoilage, not ordered to size. */
  stock: Schema.Boolean,
  /** Chipboard cut off the roll; null for a sheet. */
  rollWidthIn: Schema.NullOr(Schema.Number),
  /** The die's size inside the trim; null when slotted. */
  dieWidthIn: Schema.NullOr(Schema.Number),
  dieLengthIn: Schema.NullOr(Schema.Number),
});
export type SpecPartitionSheet = typeof SpecPartitionSheet.Type;

export const SpecPartitionMethod = Schema.Literals(["slotted", "diecut"]);

export const SpecPartition = Schema.Struct({
  /** "12 cell - 3 x 4". */
  cells: Schema.String,
  method: SpecPartitionMethod,
  /** All cut from one sheet (or die); false = each piece on its own. */
  together: Schema.Boolean,
  /** Round the die on each side, inches; 0 when slotted. */
  dieTrimIn: Schema.Number,
  pieces: Schema.Array(SpecPartitionPiece),
  sheets: Schema.Array(SpecPartitionSheet),
});
export type SpecPartition = typeof SpecPartition.Type;

/** "Slotted, pieces together on one sheet". */
export const partitionCutText = (p: SpecPartition): string =>
  `${p.method === "diecut" ? "Die cut" : "Slotted"}, ${
    p.pieces.length < 2
      ? "one piece"
      : p.together
        ? p.method === "diecut"
          ? "one die of whole partitions"
          : "pieces together on one sheet"
        : p.method === "diecut"
          ? "a die for each piece"
          : "a sheet for each piece"
  }${p.method === "diecut" && p.dieTrimIn > 0 ? `, ${p.dieTrimIn}" trim round the die` : ""}`;

/**
 * Partitions (or pieces) ÷ up, rounded up. A stock sheet's 5% spoilage is added where stock is
 * taken, not here.
 */
export const partitionSheetsFor = (
  p: SpecPartition,
  quantity: number,
): ReadonlyArray<{ readonly sheet: SpecPartitionSheet; readonly sheets: number }> =>
  p.sheets.map((sheet) => {
    const perUnit =
      sheet.key === "set" ? 1 : (p.pieces.find((x) => x.key === sheet.key)?.perUnit ?? 1);
    const need = quantity * perUnit;
    return {
      sheet,
      sheets: need > 0 && sheet.up > 0 ? Math.ceil(need / sheet.up - 1e-9) : 0,
    };
  });
