import {
  type AiConversionInput,
  type CurrentUser,
  type InvalidState,
  type NotFound,
  QuoteTypeId,
  SpecCosting,
  type SpecDesignPatch,
  type SpecDetail,
  type SpecQtyBreakInput,
  type SpecRouteOpInput,
  StyleBlankLayout,
  StyleDimsMode,
  StyleRouteOp,
  styleRouteApplies,
  ValidationFailed,
} from "@rl-one/domain";
import {
  atTodaysRates,
  type BaseInputs,
  costingAsItemIs,
  costingSetsBlank,
  type ItemRebuildFacts,
  type QuotingContext,
  rebuildTypeOf,
  runSpecCosting,
  type SpecCostingFacts,
  seedItemRebuild,
  seedSpecCosting,
  unpricedBoardMessage,
} from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { decodeRows } from "../estimating/sqlSupport.ts";
import { QuoteEngines } from "../quoting/QuoteEngines.ts";
import { QuotingSetupRepo } from "../quoting/QuotingSetupRepo.ts";
import { actorId } from "../shared/Actor.ts";
import { SpecRepo, type SpecWithoutHistory } from "./SpecRepo.ts";

type SpecRef = { readonly specNo: string; readonly versionNo?: number };

/** An item as the quote it can be rebuilt from. */
export interface ItemAsQuote {
  /** What it was costed as, else what its style and words say it is. */
  readonly quoteType: QuoteTypeId;
  /** The inputs of a quote of `type`, and what whoever checks it has to look at. */
  readonly seed: (type: QuoteTypeId) => Effect.Effect<{
    readonly inputs: BaseInputs;
    readonly notes: ReadonlyArray<string>;
    /** Filled in from the item's sizes and board, not from a costing somebody saved. */
    readonly fresh: boolean;
  }>;
}

/** What `createSpec` is given. */
export type CreateSpecInput = SpecDesignPatch & {
  readonly customerCode: string;
  readonly route?: ReadonlyArray<SpecRouteOpInput>;
  readonly aiConversion?: AiConversionInput;
};

/** A style as costing and new specs need it. */
const StyleFacts = Schema.Struct({
  id: Schema.Int,
  fluteCode: Schema.String,
  flapRequired: Schema.Boolean,
  dimsMode: StyleDimsMode,
  blankLayout: Schema.NullOr(StyleBlankLayout),
  glueFlap16ths: Schema.Int,
  components: Schema.Int,
});
type StyleFacts = typeof StyleFacts.Type;

const BoardFacts = Schema.Struct({
  grade: Schema.NullOr(Schema.String),
  gradeFlute: Schema.NullOr(Schema.String),
  bookCode: Schema.NullOr(Schema.String),
});

/** Whether a version was ordered, and its saved costing: null type and date when it has none. */
const VersionCosting = Schema.Struct({
  quoteType: Schema.NullOr(Schema.String),
  inputs: Schema.Unknown,
  costedAt: Schema.NullOr(Schema.Date),
  costedBy: Schema.NullOr(Schema.String),
});

const TABBED: ReadonlyArray<string> = ["rsc", "hsc", "fol", "sleeve"];

/** Layouts whose blank the engine works out from L x W x D (die cut and keyed blanks: none). */
const CALCULATED: ReadonlyArray<string> = ["rsc", "hsc", "fol", "sleeve", "tray", "wrap", "pad"];

const isQuoteType = Schema.is(QuoteTypeId);

const inches = (sixteenths: number) => sixteenths / 16;

/**
 * Costing specs on the quote engine (docs/quoting.md, "Costing a spec"), and what a new spec
 * takes from its style: the glue flap from the flute, the blank and scores from the engine,
 * and the style's route filtered by its row conditions.
 */
export class SpecCostingRepo extends Context.Service<
  SpecCostingRepo,
  {
    /** `inPlace` (staff with `prices.edit`): `editable` once a change left the costing out of date. */
    readonly get: (
      ref: SpecRef & { readonly fresh?: boolean },
      inPlace?: boolean,
    ) => Effect.Effect<SpecCosting, NotFound>;
    readonly cost: (
      ref: SpecRef & { readonly quoteType: QuoteTypeId; readonly inputs: unknown },
      inPlace?: boolean,
    ) => Effect.Effect<SpecDetail, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    /** How an item reads as a quote to rebuild it from (docs/quoting.md, "Rebuild an item"). */
    readonly rebuild: (spec: SpecWithoutHistory) => Effect.Effect<ItemAsQuote>;
    /** Fills a new spec's glue flap, blank, scores and route from its style. */
    readonly fillNew: (input: CreateSpecInput) => Effect.Effect<CreateSpecInput>;
  }
>()("rl-one/specs/SpecCostingRepo") {
  static readonly layer = Layer.effect(
    SpecCostingRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const specs = yield* SpecRepo;
      const setup = yield* QuotingSetupRepo;
      const engines = yield* QuoteEngines;
      const decodeStyles = decodeRows(StyleFacts);
      const decodeBoards = decodeRows(BoardFacts);
      const decodeVersionCostings = decodeRows(VersionCosting);
      const decodeRoute = decodeRows(StyleRouteOp);

      const registry = {
        slotted: engines.engine("slotted"),
        pad: engines.engine("pad"),
        tray: engines.engine("tray"),
        wrap: engines.engine("wrap"),
        specialty: engines.engine("specialty"),
        diecut: engines.engine("diecut"),
        partition: engines.engine("partition"),
        sheeter: engines.engine("sheeter"),
        lamination: engines.engine("lamination"),
        custom_lamination: engines.engine("custom_lamination"),
        kitting: engines.engine("kitting"),
        custom: engines.engine("custom"),
      } satisfies Record<QuoteTypeId, unknown>;

      const styleOf = (id: number | null | undefined) =>
        id == null
          ? Effect.succeed(undefined)
          : decodeStyles(sql`
              SELECT st.id, st.flute_code AS "fluteCode", st.flap_required AS "flapRequired",
                     st.dims_mode AS "dimsMode", st.blank_layout AS "blankLayout",
                     f.glue_flap_16ths AS "glueFlap16ths",
                     (SELECT count(*)::int FROM style_components c WHERE c.style_id = st.id)
                       AS components
              FROM styles st JOIN flutes f ON f.code = st.flute_code
              WHERE st.id = ${id}
            `).pipe(Effect.map((rows) => rows[0]));

      /** The board's grade and flute, and the price book of its supplier. */
      const boardOf = (supplierMaterialId: number | null, stockBoardPartId: number | null) =>
        decodeBoards(sql`
          SELECT m.grade, m.flute_code AS "gradeFlute",
                 (SELECT b.code FROM board_price_books b
                  WHERE b.active AND b.supplier_code = sm.supplier_code
                  ORDER BY b.code LIMIT 1) AS "bookCode"
          FROM supplier_materials sm JOIN materials m ON m.id = sm.material_id
          WHERE sm.id = ${supplierMaterialId ?? 0}
          UNION ALL
          SELECT m.grade, m.flute_code AS "gradeFlute", NULL AS "bookCode"
          FROM parts p JOIN materials m ON m.id = p.material_id
          WHERE p.id = ${stockBoardPartId ?? 0}
        `).pipe(Effect.map((rows) => rows[0] ?? { grade: null, gradeFlute: null, bookCode: null }));

      const factsOf = Effect.fn("SpecCostingRepo.factsOf")(function* (
        spec: SpecWithoutHistory,
        style: StyleFacts | undefined,
      ) {
        const board = yield* boardOf(spec.supplierMaterialId, spec.stockBoardPartId);
        return {
          blankLayout: style?.blankLayout ?? null,
          dimsMode: style?.dimsMode ?? "manual",
          lengthIn: inches(spec.length16ths),
          widthIn: inches(spec.width16ths),
          depthIn: inches(spec.depth16ths),
          glueFlapIn: inches(spec.glueFlap16ths || (style?.glueFlap16ths ?? 0)),
          blankWidthIn: inches(spec.blankWidth16ths),
          blankLengthIn: inches(spec.blankLength16ths),
          fluteCode: style?.fluteCode ?? null,
          grade: board.grade,
          gradeFlute: board.gradeFlute,
          bookCode: board.bookCode,
          printed: spec.printed,
          colours: spec.colours.length,
          colourNames: spec.colours,
          dieRef: spec.dieRef,
          numberUp: spec.numberOutDeckle * spec.numberOutChop,
          numberOut: [spec.numberOutDeckle, spec.numberOutChop],
          dieSize: {
            widthIn: inches(spec.dieWidth16ths),
            lengthIn: inches(spec.dieLength16ths),
            trimWidthIn: inches(spec.trimDeckle16ths),
            trimLengthIn: inches(spec.trimChop16ths),
          },
          sheetWidthIn: inches(spec.sheetDeckle16ths),
          sheetLengthIn: inches(spec.sheetChop16ths),
          routeMachineCodes: spec.route.map((op) => op.machineCode),
          quantities: spec.qtyBreaks.map((b) => b.quantity),
        } satisfies SpecCostingFacts;
      });

      const editable = (spec: SpecWithoutHistory, inPlace: boolean) =>
        !spec.archived &&
        ((spec.versionNo === spec.latestVersion &&
          (spec.status === "pending" || spec.status === "unapproved") &&
          !spec.inUse.ordered) ||
          (inPlace && spec.outdated.costing.length > 0));

      const versionCosting = (spec: SpecWithoutHistory) =>
        decodeVersionCostings(sql`
          SELECT c.quote_type AS "quoteType", c.inputs, c.costed_at AS "costedAt",
                 u.name AS "costedBy"
          FROM spec_versions v
          JOIN specs s ON s.id = v.spec_id
          LEFT JOIN spec_costings c ON c.spec_version_id = v.id
          LEFT JOIN auth_user u ON u.id = c.costed_by
          WHERE s.item_no = ${spec.specNo} AND v.version_no = ${spec.versionNo}
        `).pipe(Effect.map((rows) => rows[0]));

      const context = Effect.map(setup.context(), ({ ctx }) => ctx);

      const get = Effect.fn("SpecCostingRepo.get")(function* (
        ref: SpecRef & { readonly fresh?: boolean },
        inPlace = false,
      ) {
        const spec = yield* specs.getWithoutHistory(ref);
        const saved = yield* versionCosting(spec);
        const isEditable = editable(spec, inPlace);
        if (!ref.fresh && saved && isQuoteType(saved.quoteType)) {
          return new SpecCosting({
            specNo: spec.specNo,
            versionNo: spec.versionNo,
            quoteType: saved.quoteType,
            // Costed at today's rates, those it copied from Setup too.
            inputs: registry[saved.quoteType].atTodaysRates
              ? atTodaysRates(registry[saved.quoteType], saved.inputs, yield* context)
              : saved.inputs,
            saved: true,
            costedAt: saved.costedAt,
            costedBy: saved.costedBy,
            editable: isEditable,
            notes: [],
          });
        }
        const style = yield* styleOf(spec.styleId);
        const ctx = yield* context;
        const facts = yield* factsOf(spec, style);
        const seed = seedSpecCosting(facts, registry, ctx);
        const notes = style
          ? seed.notes
          : ["The item has no style: its blank is costed as keyed.", ...seed.notes];
        return new SpecCosting({
          specNo: spec.specNo,
          versionNo: spec.versionNo,
          quoteType: seed.quoteType,
          inputs: seed.inputs,
          saved: false,
          costedAt: null,
          costedBy: null,
          editable: isEditable,
          notes,
        });
      });

      const run = (type: QuoteTypeId, raw: unknown, ctx: QuotingContext) =>
        Effect.try({
          try: () => runSpecCosting(registry[type], raw, ctx),
          catch: (error) =>
            new ValidationFailed({
              message: `The engine could not cost this item: ${String(error)}`,
            }),
        });

      const cost = Effect.fn("SpecCostingRepo.cost")(function* (
        ref: SpecRef & { readonly quoteType: QuoteTypeId; readonly inputs: unknown },
        inPlace = false,
      ) {
        const ctx = yield* context;
        const costing = yield* run(ref.quoteType, ref.inputs, ctx);
        if (costing.breaks.length === 0) {
          return yield* new ValidationFailed({ message: "Give at least one quantity to cost" });
        }
        if (costing.breaks.length > 10) {
          return yield* new ValidationFailed({ message: "An item has at most 10 quantity breaks" });
        }
        // A price that leaves the board out never goes on an item.
        const unpriced = unpricedBoardMessage(costing.result);
        if (unpriced !== null) return yield* new ValidationFailed({ message: unpriced });
        const inputs: BaseInputs = registry[ref.quoteType].normalize(ref.inputs, ctx);
        const by = yield* actorId;
        return yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const spec = yield* specs.get(ref);
              // An approved or ordered version is costed again only when a change left its
              // costing out of date, and keeps the blank and scores staff gave it.
              const frozen =
                spec.versionNo !== spec.latestVersion ||
                spec.inUse.ordered ||
                spec.status === "approved" ||
                spec.status === "live";
              const kept = inPlace && frozen && spec.outdated.costing.length > 0;
              const found = yield* kept ? specs.findUnarchived(ref) : specs.findEditable(ref);
              const saved = yield* versionCosting(spec);
              // An item is one of the other types only by coming from such a quote.
              if (!costingSetsBlank(ref.quoteType) && saved?.quoteType !== ref.quoteType) {
                return yield* new ValidationFailed({
                  message: `This item is costed as a box, not as a ${registry[ref.quoteType].title.toLowerCase()} quote`,
                });
              }
              const style = yield* styleOf(spec.styleId);
              const mode = style?.dimsMode ?? "manual";
              // Only a box type works out the item's blank and scores. They are written when this
              // costing changes them: recosting what is saved leaves the item's as they are,
              // among them a pad turned on its sheet and scores typed on the item.
              const g = costingSetsBlank(ref.quoteType) ? costing.geometry : null;
              const before =
                g !== null && saved?.quoteType === ref.quoteType
                  ? yield* run(ref.quoteType, saved.inputs, ctx).pipe(
                      Effect.map((r) => r.geometry),
                      Effect.catchTag("ValidationFailed", () => Effect.succeed(null)),
                    )
                  : null;
              const same = JSON.stringify(before) === JSON.stringify(g);
              if (g && !same && mode !== "manual" && !frozen) {
                yield* specs.update({
                  ...ref,
                  ...(g.blankWidth16ths > 0 && g.blankLength16ths > 0
                    ? { blankWidth16ths: g.blankWidth16ths, blankLength16ths: g.blankLength16ths }
                    : {}),
                  ...(mode === "calculated" &&
                  g.millScores16ths.length + g.crossScores16ths.length > 0
                    ? { millScores16ths: g.millScores16ths, crossScores16ths: g.crossScores16ths }
                    : {}),
                  ...(g.glueFlap16ths > 0 ? { glueFlap16ths: g.glueFlap16ths } : {}),
                });
              }
              const current = new Map(spec.qtyBreaks.map((b) => [b.quantity, b]));
              const breaks: Array<SpecQtyBreakInput> = costing.breaks.map((b) => {
                const was = current.get(b.quantity);
                const pinned = was?.priceFixed === true && was.priceEach !== null;
                return {
                  quantity: b.quantity,
                  totalCostPer1000: b.costPer1000,
                  priceEach: pinned ? (was.priceEach ?? b.priceEach) : b.priceEach,
                  priceFixed: pinned,
                  ...(was ? { minOrderValue: was.minOrderValue } : {}),
                };
              });
              yield* specs.setQtyBreaks(ref, breaks, kept);
              yield* sql`
                INSERT INTO spec_costings (spec_version_id, quote_type, inputs, costed_at, costed_by)
                VALUES (${found.versionId}, ${ref.quoteType}, ${JSON.stringify(inputs)}::jsonb,
                        now(), ${by})
                ON CONFLICT (spec_version_id) DO UPDATE
                SET quote_type = excluded.quote_type, inputs = excluded.inputs,
                    costed_at = excluded.costed_at, costed_by = excluded.costed_by
              `.pipe(Effect.orDie);
              return yield* specs.markChecked(ref, "costing");
            }),
          )
          .pipe(
            Effect.catchTag("SqlError", Effect.die),
            Effect.catchTag("UnknownReference", Effect.die),
          );
      });

      const rebuild = Effect.fn("SpecCostingRepo.rebuild")(function* (spec: SpecWithoutHistory) {
        const facts = yield* factsOf(spec, yield* styleOf(spec.styleId));
        const inner = yield* boardOf(spec.innerSupplierMaterialId, spec.innerStockBoardPartId);
        const [own] = yield* sql<{
          styleNo: string | null;
          styleText: string | null;
          deckle: number | null;
          chop: number | null;
        }>`
          SELECT (SELECT style_no FROM styles WHERE id = ${spec.styleId}) AS "styleNo",
                 (SELECT description FROM styles WHERE id = ${spec.styleId}) AS "styleText",
                 (SELECT deckle_16ths FROM parts WHERE id = ${spec.stockBoardPartId}) AS deckle,
                 (SELECT chop_16ths FROM parts WHERE id = ${spec.stockBoardPartId}) AS chop
        `.pipe(Effect.orDie);
        // An old item on a stock board seldom has its sheet written down: it is the board's.
        const stock = { w: own?.deckle ?? 0, l: own?.chop ?? 0 };
        const sheet =
          spec.sheetDeckle16ths > 0 && spec.sheetChop16ths > 0
            ? { w: spec.sheetDeckle16ths, l: spec.sheetChop16ths }
            : stock;
        const saved = yield* versionCosting(spec);
        const known: ItemRebuildFacts = {
          ...facts,
          sheetWidthIn: inches(sheet.w),
          sheetLengthIn: inches(sheet.l),
          sheetFromStock: stock.w > 0 && stock.l > 0 && sheet.w === stock.w && sheet.l === stock.l,
          words: [spec.description, spec.customerRef, spec.altRef],
          description: spec.description,
          styleNo: own?.styleNo ?? null,
          styleText: own?.styleText ?? "",
          dieCut: spec.dieCut,
          innerSleeve: spec.innerSleeve,
          innerGrade: inner.grade,
          innerFlute: inner.gradeFlute,
          partition: spec.partitionPieces,
          handHoles: spec.handHoles !== "none",
          palletQty: spec.palletQty,
          bundleQty: spec.bundled ? spec.bundleQty : 0,
        };
        const costedAs = saved && isQuoteType(saved.quoteType) ? saved.quoteType : null;
        const outdated = spec.outdated.costing;
        return {
          quoteType: rebuildTypeOf(known, costedAs),
          seed: (type) =>
            Effect.map(context, (ctx) => {
              // Its own costing says more than its sizes do, unless the item changed since: a
              // box is then filled in from the item as it is, and the rest say what to check.
              if (type === costedAs && (outdated.length === 0 || !costingSetsBlank(type))) {
                // Hand changes made since are the item's: they are taken from it, and said.
                const now = costingAsItemIs(
                  type,
                  registry[type].normalize(atTodaysRates(registry[type], saved!.inputs, ctx), ctx),
                  known,
                  registry,
                  ctx,
                );
                return {
                  inputs: now.inputs,
                  notes:
                    outdated.length === 0
                      ? now.notes
                      : [
                          ...now.notes,
                          `Filled in from the item's costing, but the item changed since (${outdated.join(", ")}): check those.`,
                        ],
                  fresh: false,
                };
              }
              return { ...seedItemRebuild(type, known, registry, ctx), fresh: true };
            }),
        } satisfies ItemAsQuote;
      });

      const fillNew = Effect.fn("SpecCostingRepo.fillNew")(function* (input: CreateSpecInput) {
        const style = yield* styleOf(input.styleId);
        if (!style) return input;
        let out: CreateSpecInput = input;
        const tabbed = style.flapRequired || TABBED.includes(style.blankLayout ?? "");
        if (out.glueFlap16ths === undefined && tabbed && style.glueFlap16ths > 0) {
          out = { ...out, glueFlap16ths: style.glueFlap16ths };
        }
        if (out.route === undefined) {
          const rows = yield* decodeRoute(sql`
            SELECT seq, machine_code AS "machineCode", operation_code AS "operationCode",
                   cost_centre_code AS "costCentreCode", setup_minutes AS "setupMinutes",
                   run_speed::float8 AS "runSpeed", operators,
                   outside_process_code AS "outsideProcessCode",
                   join_condition AS "joinCondition", print_colours AS "printColours",
                   hand_holes AS "handHoles", component_no AS "componentNo",
                   stock_board AS "stockBoard", die_cut AS "dieCut", case_maker AS "caseMaker"
            FROM style_route_ops WHERE style_id = ${style.id} ORDER BY seq
          `);
          const facts = {
            joint: out.joint ?? "internal",
            closure: out.closure ?? "none",
            printed: out.printed ?? false,
            colourCount: out.colours?.length ?? 0,
            dieCut: out.dieCut ?? false,
            stockBoard: out.stockBoardPartId != null,
            // Any hand holes: full cut, cut and creased or slits.
            handHoles: (out.handHoles ?? "none") !== "none",
            components: Math.max(1, style.components),
          };
          const route: Array<SpecRouteOpInput> = rows
            .filter((op) => styleRouteApplies(op, facts))
            .map((op) => ({
              seq: op.seq,
              machineCode: op.machineCode,
              operationCode: op.operationCode,
              setupMinutes: op.setupMinutes,
              runSpeed: op.runSpeed,
              operators: op.operators,
              outsideProcessCode: op.outsideProcessCode,
            }));
          out = { ...out, route };
        }
        const sized = (out.length16ths ?? 0) > 0 && (out.width16ths ?? 0) > 0;
        const keyed = out.blankWidth16ths !== undefined || out.blankLength16ths !== undefined;
        if (
          keyed ||
          !sized ||
          style.dimsMode === "manual" ||
          !CALCULATED.includes(style.blankLayout ?? "")
        ) {
          return out;
        }
        const ctx = yield* context;
        const board = yield* boardOf(out.supplierMaterialId ?? null, out.stockBoardPartId ?? null);
        const facts: SpecCostingFacts = {
          blankLayout: style.blankLayout,
          dimsMode: style.dimsMode,
          lengthIn: inches(out.length16ths ?? 0),
          widthIn: inches(out.width16ths ?? 0),
          depthIn: inches(out.depth16ths ?? 0),
          glueFlapIn: inches(out.glueFlap16ths ?? 0),
          blankWidthIn: 0,
          blankLengthIn: 0,
          fluteCode: style.fluteCode,
          grade: board.grade,
          gradeFlute: board.gradeFlute,
          bookCode: board.bookCode,
          printed: out.printed ?? false,
          colours: out.colours?.length ?? 0,
          dieRef: out.dieRef ?? "",
          numberUp: (out.numberOutDeckle ?? 1) * (out.numberOutChop ?? 1),
          sheetWidthIn: 0,
          sheetLengthIn: 0,
          routeMachineCodes: [],
          quantities: [1000],
        };
        const seed = seedSpecCosting(facts, registry, ctx);
        const costing = yield* run(seed.quoteType, seed.inputs, ctx).pipe(Effect.option);
        const g = costing._tag === "Some" ? costing.value.geometry : null;
        if (!g || g.blankWidth16ths <= 0 || g.blankLength16ths <= 0) return out;
        return {
          ...out,
          blankWidth16ths: g.blankWidth16ths,
          blankLength16ths: g.blankLength16ths,
          ...(style.dimsMode === "calculated" &&
          out.millScores16ths === undefined &&
          out.crossScores16ths === undefined &&
          g.millScores16ths.length + g.crossScores16ths.length > 0
            ? { millScores16ths: g.millScores16ths, crossScores16ths: g.crossScores16ths }
            : {}),
        };
      });

      return SpecCostingRepo.of({ get, cost, rebuild, fillNew });
    }),
  );

  /** With the quoting setup and engines it reads; needs `SpecRepo` and `SqlClient`. */
  static readonly live = SpecCostingRepo.layer.pipe(
    Layer.provide(QuotingSetupRepo.layer),
    Layer.provide(QuoteEngines.layer),
  );
}
