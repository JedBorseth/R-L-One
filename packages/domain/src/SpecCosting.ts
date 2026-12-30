import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { InvalidState, NotFound, PositiveInt, ValidationFailed } from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";
import { QuoteTypeId } from "./Quote.ts";
import { SpecDetail } from "./Spec.ts";

/**
 * Costing a spec made without a quote (OrderlineBOX PCKt001 costs every spec): the spec's
 * design becomes the box quote engine's inputs, staff set the priced choices on the quote's
 * own form (board grade, liner and upgrades from the price books, print, gluing, extras,
 * margin), and costing writes the engine's blank, scores and price per break onto the spec
 * (docs/quoting.md, "Costing a spec"). The engine runs in the browser for the live price
 * table and again on the server when the costing is applied, as for quotes.
 */

/** A spec version's costing inputs, saved or worked out from its design. */
export class SpecCosting extends Schema.Class<SpecCosting>("SpecCosting")({
  specNo: ItemNo,
  versionNo: PositiveInt,
  quoteType: QuoteTypeId,
  /**
   * The engine's inputs (the quote type's own shape). Null for staff who may not see a
   * quote's workings (`seesQuoteWorkings`).
   */
  inputs: Schema.NullOr(Schema.Unknown),
  /** False until the version has been costed: the inputs are worked out from its design. */
  saved: Schema.Boolean,
  costedAt: Schema.NullOr(Schema.Date),
  costedBy: Schema.NullOr(Schema.String),
  /**
   * The caller may cost it: the latest version, pending or unapproved and never ordered, or,
   * with `prices.edit`, any version whose costing a change left out of date.
   */
  editable: Schema.Boolean,
  /** What the starting inputs could not read from the spec, for staff to set. */
  notes: Schema.Array(Schema.String),
}) {}

const SpecRef = {
  specNo: ItemNo,
  /** Defaults to the latest version. */
  versionNo: Schema.optionalKey(PositiveInt),
};

export class SpecCostingRpcs extends RpcGroup.make(
  /**
   * The inputs a spec version was last costed with, or a starting point worked out from its
   * style (FEFCO layout and flute), sizes, glue flap, board, print, route and breaks.
   */
  Rpc.make("getSpecCosting", {
    payload: {
      ...SpecRef,
      /** Work the inputs out from the design again, ignoring the saved ones. */
      fresh: Schema.optionalKey(Schema.Boolean),
    },
    success: SpecCosting,
    error: NotFound,
  }),
  /**
   * Costs an editable spec version on the quote engine and saves the inputs: the engine's
   * blank, scores and glue flap go on the spec (unless its style keys them: manual dimensions
   * keep the blank and scores, manual scores keep the scores), and its quantities become the
   * spec's breaks with the engine's cost per 1000 and price each. A pinned price is kept and
   * its markup worked out again; a break's minimum order value is kept. An approved or ordered
   * version is costed in place while a change has left its costing out of date
   * (`SpecDetail.outdated`), with `prices.edit`; its blank, scores and glue flap stay.
   */
  Rpc.make("costSpec", {
    payload: {
      ...SpecRef,
      quoteType: QuoteTypeId,
      inputs: Schema.Unknown,
    },
    success: SpecDetail,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
).middleware(Authentication) {}
