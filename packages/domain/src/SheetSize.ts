import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { AccountCode, NotFound, UnknownReference, ValidationFailed } from "./Common.ts";
import { dieCutTypes } from "./literals.ts";

/**
 * Die-cut sheet sizes (Trello card 101; docs/sheet-sizes.md). Four sizes, named the same on the
 * item, the die, the job sheet and the board PO:
 *
 * - **Blank**: one flat piece, for weight and packing.
 * - **Die size**: the die's overall cut size, all pieces included, with its number up. Typed
 *   in (or taken from the die record), never worked out from the blank: a nested die is not a
 *   multiple of the blank.
 * - **Press sheet**: die size plus trim, the sheet the machine runs.
 * - **Order sheet**: what is bought, holding one or more press sheets across and along.
 *
 * Sizes are sixteenths of an inch. Width runs across the flutes' way (the blank's width) and
 * length along; the two never swap to make a sheet fit.
 */

/**
 * How an item is die cut: `full` trims both ways; `partial` trims none, one or both sides;
 * `features` is a box with die-cut hand holes or vents, which runs on its blank with no trim.
 */
export const DieCutType = Schema.Literals(dieCutTypes);
export type DieCutType = typeof DieCutType.Type;

export const dieCutTypeLabel: Record<DieCutType, string> = {
  full: "Full die cut",
  partial: "Partial die cut",
  features: "Box with die-cut features",
};

/** Which sides of the press sheet carry trim. */
export type TrimSides = "both" | "width" | "length" | "none";

export const trimSidesLabel: Record<TrimSides, string> = {
  both: "Width and length",
  width: "Width only",
  length: "Length only",
  none: "No trim",
};

/** A width × length, sixteenths. */
export interface SheetDims {
  readonly width16ths: number;
  readonly length16ths: number;
}

/** The trim a die-cut type starts with: a full die cut trims both ways, the others none. */
export const startingTrimSides = (type: DieCutType): TrimSides =>
  type === "full" ? "both" : "none";

/** The sides `trim` covers. */
export const trimSidesOf = (trim: SheetDims): TrimSides =>
  trim.width16ths > 0
    ? trim.length16ths > 0
      ? "both"
      : "width"
    : trim.length16ths > 0
      ? "length"
      : "none";

/**
 * The trim for `sides`: a side kept on keeps its amount (or takes `amount16ths` when it had
 * none), a side turned off is 0.
 */
export const trimFor = (sides: TrimSides, current: SheetDims, amount16ths: number): SheetDims => {
  const on = (side: "width" | "length") => sides === "both" || sides === side;
  return {
    width16ths: on("width") ? current.width16ths || amount16ths : 0,
    length16ths: on("length") ? current.length16ths || amount16ths : 0,
  };
};

/** Die size plus trim, each way: the press sheet. */
export const pressSheetFromDie = (die: SheetDims, trim: SheetDims): SheetDims => ({
  width16ths: die.width16ths + trim.width16ths,
  length16ths: die.length16ths + trim.length16ths,
});

/** The press sheet less trim, each way: the die size. Null when the trim is larger. */
export const dieFromPressSheet = (press: SheetDims, trim: SheetDims): SheetDims | null => {
  const width16ths = press.width16ths - trim.width16ths;
  const length16ths = press.length16ths - trim.length16ths;
  return width16ths > 0 && length16ths > 0 ? { width16ths, length16ths } : null;
};

/** How press sheets sit on an order sheet: so many across and along, plus extra trim. */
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

/** Press sheets on one order sheet. */
export const pressSheetsPerOrderSheet = (layout: OrderLayout): number =>
  Math.max(1, layout.across) * Math.max(1, layout.along);

/** The order sheet: the press sheet times the layout, width to width, plus its extra trim. */
export const orderSheetOf = (press: SheetDims, layout: OrderLayout): SheetDims => ({
  width16ths: press.width16ths * Math.max(1, layout.across) + layout.trimWidth16ths,
  length16ths: press.length16ths * Math.max(1, layout.along) + layout.trimLength16ths,
});

/**
 * Order sheets a quantity of blanks needs: blanks over the number up (blanks per press sheet)
 * over the press sheets per order sheet, rounded up. No overs or spoilage allowance: 10,000
 * blanks on a 4-up die, 4 press sheets an order sheet, is 625.
 */
export const orderSheetsNeeded = (
  blanks: number,
  numberUp: number,
  perOrderSheet: number,
): number =>
  blanks > 0 ? Math.ceil(blanks / (Math.max(1, numberUp) * Math.max(1, perOrderSheet))) : 0;

/** A board supplier's smallest and largest sheet (Setup > Supplier sheet limits). */
export class SupplierSheetLimit extends Schema.Class<SupplierSheetLimit>("SupplierSheetLimit")({
  supplierCode: AccountCode,
  supplierName: Schema.String,
  minWidth16ths: Schema.Int,
  minLength16ths: Schema.Int,
  maxWidth16ths: Schema.Int,
  maxLength16ths: Schema.Int,
  /** Who last changed it, and when (ISO timestamp); null when nobody is recorded. */
  updatedBy: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
}) {}

/** One limit a sheet misses. */
export interface SheetLimitMiss {
  readonly side: "width" | "length";
  readonly bound: "min" | "max";
  readonly limit16ths: number;
}

type Limits = Pick<
  SupplierSheetLimit,
  "minWidth16ths" | "minLength16ths" | "maxWidth16ths" | "maxLength16ths"
>;

/** The limits `sheet` misses, width to width and length to length (never turned round). */
export const sheetLimitMisses = (
  sheet: SheetDims,
  limit: Limits,
): ReadonlyArray<SheetLimitMiss> => {
  const misses: Array<SheetLimitMiss> = [];
  if (sheet.width16ths < limit.minWidth16ths) {
    misses.push({ side: "width", bound: "min", limit16ths: limit.minWidth16ths });
  }
  if (sheet.width16ths > limit.maxWidth16ths) {
    misses.push({ side: "width", bound: "max", limit16ths: limit.maxWidth16ths });
  }
  if (sheet.length16ths < limit.minLength16ths) {
    misses.push({ side: "length", bound: "min", limit16ths: limit.minLength16ths });
  }
  if (sheet.length16ths > limit.maxLength16ths) {
    misses.push({ side: "length", bound: "max", limit16ths: limit.maxLength16ths });
  }
  return misses;
};

/** A sheet checked against every supplier with limits. */
export interface SheetCheck {
  /** The chosen supplier's misses; null when it has no limits recorded (or none is chosen). */
  readonly chosen: {
    readonly supplierCode: string;
    readonly supplierName: string;
    readonly misses: ReadonlyArray<SheetLimitMiss>;
  } | null;
  /** Suppliers whose limits the sheet meets, in the order given. */
  readonly canMake: ReadonlyArray<{ readonly supplierCode: string; readonly supplierName: string }>;
  /** Suppliers it misses, with what it misses. */
  readonly cannotMake: ReadonlyArray<{
    readonly supplierCode: string;
    readonly supplierName: string;
    readonly misses: ReadonlyArray<SheetLimitMiss>;
  }>;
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

/** "too short: B's minimum length is 30"" in words, sizes in decimal inches. */
export const sheetLimitMissText = (miss: SheetLimitMiss): string =>
  `${miss.bound === "min" ? (miss.side === "width" ? "too narrow" : "too short") : miss.side === "width" ? "too wide" : "too long"} (${miss.bound === "min" ? "minimum" : "maximum"} ${miss.side} ${miss.limit16ths / 16}")`;

/** A way to lay press sheets out on an order sheet, as `suggestOrderLayouts` offers it. */
export interface OrderLayoutSuggestion {
  readonly across: number;
  readonly along: number;
  readonly sheet: SheetDims;
  readonly perOrderSheet: number;
  /** How far it is from the nearer target (40 × 48 or 48 × 40), sixteenths, width plus length. */
  readonly distance16ths: number;
  /** Suppliers with limits that can make it; empty when no limits are recorded. */
  readonly canMake: ReadonlyArray<string>;
}

/**
 * Ways to put press sheets on one order sheet, nearest the target first: so many across and
 * along (width to width, never turned round), aiming at the target (40 × 48) or its other
 * way round (48 × 40), because that ships easily. Leaves out layouts no supplier with limits
 * can make, and any wider or longer than twice the larger target side. One press sheet per
 * order sheet is always offered, last when it is not the nearest. At most `max`.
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

/**
 * Setup > Supplier sheet limits: each board supplier's limits, the order sheet size to aim for
 * and the trim a full die cut starts with.
 */
export class SheetSizeSetup extends Schema.Class<SheetSizeSetup>("SheetSizeSetup")({
  limits: Schema.Array(SupplierSheetLimit),
  /** The order sheet to aim for (40 × 48; 48 × 40 is the same target turned). */
  targetWidth16ths: Schema.Int,
  targetLength16ths: Schema.Int,
  /** The trim each way a full die cut starts with (1"). */
  dieTrim16ths: Schema.Int,
  updatedBy: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
}) {}

/** Sixteenths of an inch, at most 300". */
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
  /** The supplier sheet limits, the target order sheet and the starting die trim. */
  Rpc.make("getSheetSizeSetup", { success: SheetSizeSetup }),
  /** Adds a supplier's limits, or changes them. Records who changed them and when. */
  Rpc.make("saveSupplierSheetLimit", {
    payload: SaveSupplierSheetLimitPayload,
    success: SheetSizeSetup,
    error: Schema.Union([UnknownReference, ValidationFailed]),
  }),
  /** Takes a supplier off the limits. */
  Rpc.make("removeSupplierSheetLimit", {
    payload: { supplierCode: AccountCode },
    success: SheetSizeSetup,
    error: NotFound,
  }),
  /** Changes the target order sheet or the starting die trim. */
  Rpc.make("saveSheetSizeSettings", {
    payload: SaveSheetSizeSettingsPayload,
    success: SheetSizeSetup,
    error: ValidationFailed,
  }),
).middleware(Authentication) {}
