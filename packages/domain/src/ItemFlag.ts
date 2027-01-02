import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { AlreadyExists, FlagIds, NotFound, RowId, ValidationFailed } from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";
import { QuoteTypeId } from "./Quote.ts";

/**
 * Small coloured markers that say what kind of product an item is (Setup > Item flags; Trello card
 * 70; docs/departures.md, "Item flags"). Several flags may share a colour. An item takes the flags
 * of its type (the quote sheet it was quoted or costed on, else the FEFCO layout of its style) and
 * any extra flags given to the item itself. A quote takes the flags of its own type.
 */

/** Distinct hues that read on light and dark backgrounds. */
export const ITEM_FLAG_COLOURS = [
  "yellow",
  "orange",
  "red",
  "pink",
  "purple",
  "blue",
  "sky",
  "teal",
  "green",
  "lime",
  "brown",
  "grey",
] as const;
export const ItemFlagColour = Schema.Literals(ITEM_FLAG_COLOURS);
export type ItemFlagColour = typeof ItemFlagColour.Type;

export const ITEM_FLAG_COLOUR_LABELS: Record<ItemFlagColour, string> = {
  yellow: "Yellow",
  orange: "Orange",
  red: "Red",
  pink: "Pink",
  purple: "Purple",
  blue: "Blue",
  sky: "Sky",
  teal: "Teal",
  green: "Green",
  lime: "Lime",
  brown: "Brown",
  grey: "Grey",
};

/** On one type or one item. */
export const MAX_FLAGS_PER_ITEM = 6;

export const ItemFlagName = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(30));

export const ItemFlag = Schema.Struct({
  id: RowId,
  name: Schema.String,
  colour: ItemFlagColour,
});
export type ItemFlag = typeof ItemFlag.Type;

export const ItemTypeFlags = Schema.Struct({
  itemType: QuoteTypeId,
  flagIds: Schema.Array(RowId),
});

export const ItemFlagSetup = Schema.Struct({
  flags: Schema.Array(ItemFlag),
  /** Only the types that have a flag. */
  types: Schema.Array(ItemTypeFlags),
});
export type ItemFlagSetup = typeof ItemFlagSetup.Type;

const FlagIdList = Schema.Array(RowId).check(Schema.isMaxLength(MAX_FLAGS_PER_ITEM));

export const SaveItemFlagPayload = Schema.Struct({
  /** Omitted to add a flag. */
  id: Schema.optionalKey(RowId),
  name: ItemFlagName,
  colour: ItemFlagColour,
});
export type SaveItemFlagPayload = typeof SaveItemFlagPayload.Type;

export const SpecFlags = Schema.Struct({
  /** The quote sheet type the item is taken as; null when nothing says. */
  itemType: Schema.NullOr(QuoteTypeId),
  typeFlagIds: FlagIds,
  /** Beyond its type's. */
  extraFlagIds: FlagIds,
});

export class ItemFlagRpcs extends RpcGroup.make(
  Rpc.make("listItemFlags", {
    success: ItemFlagSetup,
  }),
  /** Names are unique, ignoring case. */
  Rpc.make("saveItemFlag", {
    payload: SaveItemFlagPayload,
    success: ItemFlag,
    error: Schema.Union([NotFound, AlreadyExists, ValidationFailed]),
  }),
  /** Removes a flag from the setup, every type and every item. */
  Rpc.make("deleteItemFlag", {
    payload: { id: RowId },
    success: Schema.Void,
    error: NotFound,
  }),
  Rpc.make("setItemTypeFlags", {
    payload: { itemType: QuoteTypeId, flagIds: FlagIdList },
    success: Schema.Void,
    error: NotFound,
  }),
  Rpc.make("getSpecFlags", {
    payload: { specNo: ItemNo },
    success: SpecFlags,
    error: NotFound,
  }),
  /** Its type's flags stay. */
  Rpc.make("setSpecFlags", {
    payload: { specNo: ItemNo, flagIds: FlagIdList },
    success: Schema.Void,
    error: NotFound,
  }),
).middleware(Authentication) {}
