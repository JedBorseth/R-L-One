import { partitionNest, partitionSheetKeys, partitionSheetLabel } from "./PartitionSheets.ts";
import { fitsInRows, overDie, overLayout } from "./quoting/over-layout.ts";
import type { OverLayout } from "./quoting/types.ts";
import type { SpecDetail } from "./Spec.ts";

/** What of an item says how many its sheets give. */
export type ItemOnSheets = Pick<
  SpecDetail,
  | "blankWidth16ths"
  | "blankLength16ths"
  | "numberOutDeckle"
  | "numberOutChop"
  | "sheetDeckle16ths"
  | "sheetChop16ths"
  | "blank2Width16ths"
  | "blank2Length16ths"
  | "numberOutDeckle2"
  | "numberOutChop2"
  | "sheet2Deckle16ths"
  | "sheet2Chop16ths"
  | "dieWidth16ths"
  | "dieLength16ths"
  | "stockBoardPartId"
  | "partitionPieces"
>;

interface Sheet16ths {
  readonly deckle: number;
  readonly chop: number;
}

/**
 * The numbers a sheet on an item above what its sheets can hold, as a quote's are
 * (`quoting/over-layout.ts`). `stock` is its stock board's sheet, for an item with no sheet size
 * of its own.
 */
export const itemOverLayout = (
  item: ItemOnSheets,
  stock: Sheet16ths | null,
): ReadonlyArray<OverLayout> => {
  const p = item.partitionPieces;
  if (p !== null && p.sheets.length > 0) {
    return p.sheets.flatMap((s) => {
      const most = partitionNest(p, s.key, s.widthIn + 1 / 16, s.lengthIn + 1 / 16, true).up;
      return overLayout(
        s.key,
        s.label.toLowerCase(),
        s.up,
        s.widthIn > 0 && s.lengthIn > 0 ? most : null,
      );
    });
  }
  const inches = (w: number, l: number) => ({ w: w / 16, l: l / 16 });
  const own = { deckle: item.sheetDeckle16ths, chop: item.sheetChop16ths };
  const sheet = own.deckle > 0 && own.chop > 0 ? own : stock;
  const dieGoesOn =
    sheet !== null &&
    item.dieWidth16ths > 0 &&
    item.dieLength16ths > 0 &&
    item.dieWidth16ths <= sheet.deckle + 1 &&
    item.dieLength16ths <= sheet.chop + 1;
  const up = item.numberOutDeckle * item.numberOutChop;
  const blank = inches(item.blankWidth16ths, item.blankLength16ths);
  const on = inches(sheet?.deckle ?? 0, sheet?.chop ?? 0);
  return [
    ...(dieGoesOn
      ? overDie("sheet", "blanks", up, blank, on)
      : overLayout("sheet", "blanks", up, fitsInRows(blank, on))),
    ...overLayout(
      "sheet2",
      "second pieces",
      item.numberOutDeckle2 * item.numberOutChop2,
      fitsInRows(
        inches(item.blank2Width16ths, item.blank2Length16ths),
        inches(item.sheet2Deckle16ths, item.sheet2Chop16ths),
      ),
    ),
  ];
};

/**
 * What saving would ask about the sheet and number out being typed on an item: its first sheet,
 * which a partition's piece list takes up when it is saved. Null when it fits, or nobody can say.
 */
export const firstSheetOver = (item: ItemOnSheets): OverLayout | null => {
  const p = item.partitionPieces;
  const key = p === null ? undefined : partitionSheetKeys(p)[0];
  if (p === null || key === undefined) {
    return itemOverLayout(item, null).find((o) => o.key === "sheet") ?? null;
  }
  const sheet = {
    key,
    label: partitionSheetLabel(p, key),
    widthIn: item.sheetDeckle16ths / 16,
    lengthIn: item.sheetChop16ths / 16,
    up: item.numberOutDeckle * item.numberOutChop,
    stock: false,
    rollWidthIn: null,
    dieWidthIn: null,
    dieLengthIn: null,
  };
  return itemOverLayout({ ...item, partitionPieces: { ...p, sheets: [sheet] } }, null)[0] ?? null;
};
