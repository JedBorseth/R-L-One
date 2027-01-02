import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { AccountCode, NotFound, UnknownReference, ValidationFailed } from "./Common.ts";
import { dieCutTypes } from "./literals.ts";

/**
 * Die-cut sheet sizes (Trello card 101; docs/sheet-sizes.md), named the same on the item, the die,
 * the job sheet and the board PO. **Blank**: one flat piece, for weight and packing. **Die size**:
 * the die's overall cut size, all pieces included; typed in (or taken from the die record), never
 * worked out from the blank, as a nested die is not a multiple of it. **Press sheet**: die size
 * plus trim, the sheet the machine runs. **Order sheet**: what is bought, holding one or more press
 * sheets. Width runs across the flutes' way (the blank's width) and length along; the two never
 * swap to make a sheet fit.
 */

/**
 * `full` trims both ways; `partial` trims none, one or both sides; `features` is a box with die-cut
 * hand holes or vents, which runs on its blank with no trim.
 */
export const DieCutType = Schema.Literals(dieCutTypes);
export type DieCutType = typeof DieCutType.Type;

export const dieCutTypeLabel: Record<DieCutType, string> = {
  full: "Full die cut",
  partial: "Partial die cut",
  features: "Box with die-cut features",
};

export type TrimSides = "both" | "width" | "length" | "none";

export const trimSidesLabel: Record<TrimSides, string> = {
  both: "Width and length",
  width: "Width only",
  length: "Length only",
  none: "No trim",
};

export interface SheetDims {
  readonly width16ths: number;
  readonly length16ths: number;
}

/** A full die cut trims both ways, the others none. */
export const startingTrimSides = (type: DieCutType): TrimSides =>
  type === "full" ? "both" : "none";

export const trimSidesOf = (trim: SheetDims): TrimSides =>
  trim.width16ths > 0
    ? trim.length16ths > 0
      ? "both"
      : "width"
    : trim.length16ths > 0
      ? "length"
      : "none";

/**
 * A side kept on keeps its amount (or takes `amount16ths` when it had none), a side turned off is
 * 0.
 */
export const trimFor = (sides: TrimSides, current: SheetDims, amount16ths: number): SheetDims => {
  const on = (side: "width" | "length") => sides === "both" || sides === side;
  return {
    width16ths: on("width") ? current.width16ths || amount16ths : 0,
    length16ths: on("length") ? current.length16ths || amount16ths : 0,
  };
};

export const pressSheetFromDie = (die: SheetDims, trim: SheetDims): SheetDims => ({
  width16ths: die.width16ths + trim.width16ths,
  length16ths: die.length16ths + trim.length16ths,
});

/** Null when the trim is larger. */
export const dieFromPressSheet = (press: SheetDims, trim: SheetDims): SheetDims | null => {
  const width16ths = press.width16ths - trim.width16ths;
  const length16ths = press.length16ths - trim.length16ths;
  return width16ths > 0 && length16ths > 0 ? { width16ths, length16ths } : null;
};

/** How press sheets sit on an order sheet, with its extra trim. */
export interface OrderLayout {
  readonly across: number;
  readonly along: number;
  readonly trimWidth16ths: number;
  readonly trimLength16ths: number;
}

export const ONE_PRESS_SHEET: OrderLayout = {
  across: 1,
  along: 1,
  trimWidth16ths: 0,
  trimLength16ths: 0,
};

export const pressSheetsPerOrderSheet = (layout: OrderLayout): number =>
  Math.max(1, layout.across) * Math.max(1, layout.along);

/** Width to width. */
export const orderSheetOf = (press: SheetDims, layout: OrderLayout): SheetDims => ({
  width16ths: press.width16ths * Math.max(1, layout.across) + layout.trimWidth16ths,
  length16ths: press.length16ths * Math.max(1, layout.along) + layout.trimLength16ths,
});

/**
 * `numberUp` is blanks per press sheet. No overs or spoilage allowance: 10,000 blanks on a 4-up
 * die, 4 press sheets an order sheet, is 625.
 */
export const orderSheetsNeeded = (
  blanks: number,
  numberUp: number,
  perOrderSheet: number,
): number =>
  blanks > 0 ? Math.ceil(blanks / (Math.max(1, numberUp) * Math.max(1, perOrderSheet))) : 0;

/** Setup > Supplier sheet limits. */
export class SupplierSheetLimit extends Schema.Class<SupplierSheetLimit>("SupplierSheetLimit")({
  supplierCode: AccountCode,
  supplierName: Schema.String,
  minWidth16ths: Schema.Int,
  minLength16ths: Schema.Int,
  maxWidth16ths: Schema.Int,
  maxLength16ths: Schema.Int,
  /** ISO timestamp; who is null when nobody is recorded. */
  updatedBy: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
}) {}

export interface SheetLimitMiss {
  readonly side: "width" | "length";
  readonly bound: "min" | "max";
  readonly limit16ths: number;
}

type Limits = Pick<
  SupplierSheetLimit,
  "minWidth16ths" | "minLength16ths" | "maxWidth16ths" | "maxLength16ths"
>;

/** Width to width and length to length, never turned round. */
export const sheetLimitMisses = (
  sheet: SheetDims,
  limit: Limits,
): ReadonlyArray<SheetLimitMiss> => {
  const misses: Array<SheetLimitMiss> = [];
  const sides = [
    ["width", sheet.width16ths, limit.minWidth16ths, limit.maxWidth16ths],
    ["length", sheet.length16ths, limit.minLength16ths, limit.maxLength16ths],
  ] as const;
  for (const [side, size, min, max] of sides) {
    if (size < min) misses.push({ side, bound: "min", limit16ths: min });
    if (size > max) misses.push({ side, bound: "max", limit16ths: max });
  }
  return misses;
};

interface SupplierCheck {
  readonly supplierCode: string;
  readonly supplierName: string;
  readonly misses: ReadonlyArray<SheetLimitMiss>;
}

/** A sheet checked against every supplier with limits. */
export interface SheetCheck {
  /** Null when the chosen supplier has no limits recorded (or none is chosen). */
  readonly chosen: SupplierCheck | null;
  /** In the order given. */
  readonly canMake: ReadonlyArray<Omit<SupplierCheck, "misses">>;
  readonly cannotMake: ReadonlyArray<SupplierCheck>;
}

export const checkSheet = (
  sheet: SheetDims,
  limits: ReadonlyArray<SupplierSheetLimit>,
  supplierCode: string | null,
): SheetCheck => {
  const all = limits.map((l) => ({
    supplierCode: l.supplierCode as string,
    supplierName: l.supplierName,
    misses: sheetLimitMisses(sheet, l),
  }));
  return {
    chosen: all.find((l) => l.supplierCode === supplierCode) ?? null,
    canMake: all
      .filter((l) => l.misses.length === 0)
      .map(({ supplierCode, supplierName }) => ({ supplierCode, supplierName })),
    cannotMake: all.filter((l) => l.misses.length > 0),
  };
};

/** Like `too short (minimum length 30")`, in decimal inches. */
export const sheetLimitMissText = (miss: SheetLimitMiss): string =>
  `${miss.bound === "min" ? (miss.side === "width" ? "too narrow" : "too short") : miss.side === "width" ? "too wide" : "too long"} (${miss.bound === "min" ? "minimum" : "maximum"} ${miss.side} ${miss.limit16ths / 16}")`;

export interface OrderLayoutSuggestion {
  readonly across: number;
  readonly along: number;
  readonly sheet: SheetDims;
  readonly perOrderSheet: number;
  /** From the nearer target (40 × 48 or 48 × 40), width plus length. */
  readonly distance16ths: number;
  /** Suppliers with limits; empty when no limits are recorded. */
  readonly canMake: ReadonlyArray<string>;
}

/**
 * Nearest the target first, either way round (40 × 48 ships easily). Leaves out layouts no supplier
 * with limits can make, and any wider or longer than twice the larger target side. One press sheet
 * per order sheet is always offered, last when it is not the nearest. At most `max`.
 */
export const suggestOrderLayouts = (
  press: SheetDims,
  options: {
    readonly target: SheetDims;
    readonly trim?: SheetDims;
    readonly limits?: ReadonlyArray<SupplierSheetLimit>;
    readonly max?: number;
  },
): ReadonlyArray<OrderLayoutSuggestion> => {
  if (!(press.width16ths > 0 && press.length16ths > 0)) return [];
  const trim = options.trim ?? { width16ths: 0, length16ths: 0 };
  const limits = options.limits ?? [];
  const { width16ths: tw, length16ths: tl } = options.target;
  const cap = 2 * Math.max(tw, tl);
  const targets: ReadonlyArray<SheetDims> = [options.target, { width16ths: tl, length16ths: tw }];
  const all: Array<OrderLayoutSuggestion> = [];
  for (let across = 1; across <= 20; across++) {
    for (let along = 1; along <= 20; along++) {
      const sheet = orderSheetOf(press, {
        across,
        along,
        trimWidth16ths: trim.width16ths,
        trimLength16ths: trim.length16ths,
      });
      const one = across === 1 && along === 1;
      if (!one && (sheet.width16ths > cap || sheet.length16ths > cap)) continue;
      const canMake = limits
        .filter((l) => sheetLimitMisses(sheet, l).length === 0)
        .map((l) => l.supplierCode as string);
      if (!one && limits.length > 0 && canMake.length === 0) continue;
      const distance16ths = Math.min(
        ...targets.map(
          (t) =>
            Math.abs(sheet.width16ths - t.width16ths) + Math.abs(sheet.length16ths - t.length16ths),
        ),
      );
      all.push({ across, along, sheet, perOrderSheet: across * along, distance16ths, canMake });
    }
  }
  all.sort(
    (a, b) =>
      a.distance16ths - b.distance16ths || a.perOrderSheet - b.perOrderSheet || a.across - b.across,
  );
  const max = Math.max(1, options.max ?? 4);
  const top = all.slice(0, max);
  if (!top.some((s) => s.perOrderSheet === 1)) {
    const one = all.find((s) => s.perOrderSheet === 1);
    if (one) return [...top.slice(0, max - 1), one];
  }
  return top;
};

/** Setup > Supplier sheet limits. */
export class SheetSizeSetup extends Schema.Class<SheetSizeSetup>("SheetSizeSetup")({
  limits: Schema.Array(SupplierSheetLimit),
  /** The order sheet to aim for (40 × 48; 48 × 40 is the same target turned). */
  targetWidth16ths: Schema.Int,
  targetLength16ths: Schema.Int,
  /** Each way, for a full die cut to start with (1"). */
  dieTrim16ths: Schema.Int,
  updatedBy: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
}) {}

/** At most 300". */
const Size16ths = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(4800),
);

export const SaveSupplierSheetLimitPayload = Schema.Struct({
  supplierCode: AccountCode,
  minWidth16ths: Size16ths,
  minLength16ths: Size16ths,
  maxWidth16ths: Size16ths,
  maxLength16ths: Size16ths,
});
export type SaveSupplierSheetLimitPayload = typeof SaveSupplierSheetLimitPayload.Type;

export const SaveSheetSizeSettingsPayload = Schema.Struct({
  targetWidth16ths: Size16ths,
  targetLength16ths: Size16ths,
  dieTrim16ths: Size16ths,
});
export type SaveSheetSizeSettingsPayload = typeof SaveSheetSizeSettingsPayload.Type;

export class SheetSizeRpcs extends RpcGroup.make(
  Rpc.make("getSheetSizeSetup", { success: SheetSizeSetup }),
  /** Records who changed them and when. */
  Rpc.make("saveSupplierSheetLimit", {
    payload: SaveSupplierSheetLimitPayload,
    success: SheetSizeSetup,
    error: Schema.Union([UnknownReference, ValidationFailed]),
  }),
  Rpc.make("removeSupplierSheetLimit", {
    payload: { supplierCode: AccountCode },
    success: SheetSizeSetup,
    error: NotFound,
  }),
  Rpc.make("saveSheetSizeSettings", {
    payload: SaveSheetSizeSettingsPayload,
    success: SheetSizeSetup,
    error: ValidationFailed,
  }),
).middleware(Authentication) {}
