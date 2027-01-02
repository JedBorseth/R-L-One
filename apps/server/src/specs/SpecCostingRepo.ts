import {
  QuoteTypeId,
  SpecCosting,
  type SpecCostingRpcs,
  type SpecQtyBreakInput,
  type SpecRouteOpInput,
  type SpecRpcs,
  StyleBlankLayout,
  StyleDimsMode,
  styleRouteApplies,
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
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import { styleRouteOf } from "../estimating/EstimatingRepo.ts";
import { QuoteEngines } from "../quoting/QuoteEngines.ts";
import { QuotingSetupRepo } from "../quoting/QuotingSetupRepo.ts";
import { actorId } from "../shared/Actor.ts";
import { atOnce } from "../shared/atOnce.ts";
import type { Payloads } from "../shared/payload.ts";
import { invalid } from "../shared/refusals.ts";
import { atomic, rowsAs } from "../shared/rows.ts";
import { SpecRepo, type SpecWithoutHistory } from "./SpecRepo.ts";

type Sent = Payloads<typeof SpecRpcs> & Payloads<typeof SpecCostingRpcs>;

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

const StyleFacts = Schema.Struct({
  id: Schema.Int,
  fluteCode: Schema.String,
  flapRequired: Schema.Boolean,
  dimsMode: StyleDimsMode,
  blankLayout: Schema.NullOr(StyleBlankLayout),
  glueFlap16ths: Schema.Int,
  components: Schema.Int,
});

const BoardFacts = Schema.Struct({
  grade: Schema.NullOr(Schema.String),
  gradeFlute: Schema.NullOr(Schema.String),
  bookCode: Schema.NullOr(Schema.String),
});

/** Null type and date when it has no costing. */
const VersionCosting = Schema.Struct({
  versionNo: Schema.Int,
  quoteType: Schema.NullOr(Schema.String),
  inputs: Schema.Unknown,
  costedAt: Schema.NullOr(Schema.Date),
  costedBy: Schema.NullOr(Schema.String),
});

const TABBED: ReadonlyArray<string> = ["rsc", "hsc", "fol", "sleeve"];

/** Layouts whose blank the engine works out from L x W x D (die cut and keyed blanks: none). */
const CALCULATED: ReadonlyArray<string> = ["rsc", "hsc", "fol", "sleeve", "tray", "wrap", "pad"];

const isQuoteType = Schema.is(QuoteTypeId);

const readStyles = rowsAs(StyleFacts);
const readBoards = rowsAs(BoardFacts);
const readVersionCostings = rowsAs(VersionCosting);

const inches = (sixteenths: number | undefined) => (sixteenths ?? 0) / 16;

type Geometry = NonNullable<ReturnType<typeof runSpecCosting>["geometry"]>;
const hasBlank = (g: Geometry) => g.blankWidth16ths > 0 && g.blankLength16ths > 0;
const scoresOf = (g: Geometry) =>
  g.millScores16ths.length + g.crossScores16ths.length > 0 &&
  Struct.pick(g, ["millScores16ths", "crossScores16ths"]);

const ofStyleAndBoard = (
  style: typeof StyleFacts.Type | undefined,
  board: typeof BoardFacts.Type,
) => ({
  ...board,
  blankLayout: style?.blankLayout ?? null,
  dimsMode: style?.dimsMode ?? ("manual" as const),
  fluteCode: style?.fluteCode ?? null,
});

/** docs/quoting.md, "Costing a spec". */
export class SpecCostingRepo extends Context.Service<SpecCostingRepo>()(
  "rl-one/specs/SpecCostingRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const specs = yield* SpecRepo;
      const setup = yield* QuotingSetupRepo;
      const engines = yield* QuoteEngines;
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
          : sql`
              SELECT st.id, st.flute_code AS "fluteCode", st.flap_required AS "flapRequired",
                     st.dims_mode AS "dimsMode", st.blank_layout AS "blankLayout",
                     f.glue_flap_16ths AS "glueFlap16ths",
                     (SELECT count(*)::int FROM style_components c WHERE c.style_id = st.id)
                       AS components
              FROM styles st JOIN flutes f ON f.code = st.flute_code
              WHERE st.id = ${id}
            `.pipe(
              readStyles,
              Effect.map((rows) => rows[0]),
            );

      const boardOf = (
        supplierMaterialId: number | null | undefined,
        stockBoardPartId: number | null | undefined,
      ) =>
        sql`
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
        `.pipe(
          readBoards,
          Effect.map((rows) => rows[0] ?? { grade: null, gradeFlute: null, bookCode: null }),
        );

      const factsOf = Effect.fn("SpecCostingRepo.factsOf")(function* (spec: SpecWithoutHistory) {
        const [style, board] = yield* atOnce([
          styleOf(spec.styleId),
          boardOf(spec.supplierMaterialId, spec.stockBoardPartId),
        ]);
        return {
          ...ofStyleAndBoard(style, board),
          lengthIn: inches(spec.length16ths),
          widthIn: inches(spec.width16ths),
          depthIn: inches(spec.depth16ths),
          glueFlapIn: inches(spec.glueFlap16ths || (style?.glueFlap16ths ?? 0)),
          blankWidthIn: inches(spec.blankWidth16ths),
          blankLengthIn: inches(spec.blankLength16ths),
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

      const versionCosting = (ref: Sent["getSpec"]) =>
        sql`
          SELECT v.version_no AS "versionNo", c.quote_type AS "quoteType", c.inputs,
                 c.costed_at AS "costedAt", u.name AS "costedBy"
          FROM spec_versions v
          JOIN specs s ON s.id = v.spec_id
          LEFT JOIN spec_costings c ON c.spec_version_id = v.id
          LEFT JOIN auth_user u ON u.id = c.costed_by
          WHERE s.item_no = ${ref.specNo}
            AND v.version_no = coalesce(${ref.versionNo ?? null}::int, s.latest_version)
        `.pipe(
          readVersionCostings,
          Effect.map((rows) => rows[0]),
        );

      const context = Effect.map(setup.context(), ({ ctx }) => ctx);

      /** `inPlace` (staff with `prices.edit`): `editable` once a change left the costing out of date. */
      const get = Effect.fn("SpecCostingRepo.get")(function* (
        ref: Sent["getSpecCosting"],
        inPlace = false,
      ) {
        const [spec, asked] = yield* atOnce([specs.getWithoutHistory(ref), versionCosting(ref)]);
        // The item is found by a number it had before as well, which its costing is not.
        const saved = asked?.versionNo === spec.versionNo ? asked : yield* versionCosting(spec);
        const item = {
          specNo: spec.specNo,
          versionNo: spec.versionNo,
          editable: editable(spec, inPlace),
        };
        if (!ref.fresh && saved && isQuoteType(saved.quoteType)) {
          const engine = registry[saved.quoteType];
          return new SpecCosting({
            ...item,
            quoteType: saved.quoteType,
            inputs: engine.atTodaysRates
              ? atTodaysRates(engine, saved.inputs, yield* context)
              : saved.inputs,
            saved: true,
            costedAt: saved.costedAt,
            costedBy: saved.costedBy,
            notes: [],
          });
        }
        const [ctx, facts] = yield* atOnce([context, factsOf(spec)]);
        const seed = seedSpecCosting(facts, registry, ctx);
        return new SpecCosting({
          ...item,
          quoteType: seed.quoteType,
          inputs: seed.inputs,
          saved: false,
          costedAt: null,
          costedBy: null,
          notes: [
            ...(spec.styleId === null
              ? ["The item has no style: its blank is costed as keyed."]
              : []),
            ...seed.notes,
          ],
        });
      });

      const run = (type: QuoteTypeId, raw: unknown, ctx: QuotingContext) =>
        Effect.try({
          try: () => runSpecCosting(registry[type], raw, ctx),
          catch: (error) => invalid(`The engine could not cost this item: ${String(error)}`),
        });

      const cost = Effect.fn("SpecCostingRepo.cost")(function* (
        ref: Sent["costSpec"],
        inPlace = false,
      ) {
        const ctx = yield* context;
        const costing = yield* run(ref.quoteType, ref.inputs, ctx);
        if (costing.breaks.length === 0) {
          return yield* invalid("Give at least one quantity to cost");
        }
        if (costing.breaks.length > 10) {
          return yield* invalid("An item has at most 10 quantity breaks");
        }
        // A price that leaves the board out never goes on an item.
        const unpriced = unpricedBoardMessage(costing.result);
        if (unpriced !== null) return yield* invalid(unpriced);
        const inputs = registry[ref.quoteType].normalize(ref.inputs, ctx);
        const by = yield* actorId;
        return yield* Effect.gen(function* () {
          const spec = yield* specs.get(ref);
          // Costed again only when a change left its costing out of date; keeps the blank and
          // scores staff gave it.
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
            return yield* invalid(
              `This item is costed as a box, not as a ${registry[ref.quoteType].title.toLowerCase()} quote`,
            );
          }
          const style = yield* styleOf(spec.styleId);
          const mode = style?.dimsMode ?? "manual";
          // Written only when this costing changes them: recosting what is saved leaves the item's
          // as they are, among them a pad turned on its sheet and scores typed on the item.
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
              ...(hasBlank(g) && Struct.pick(g, ["blankWidth16ths", "blankLength16ths"])),
              ...(mode === "calculated" && scoresOf(g)),
              ...(g.glueFlap16ths > 0 && { glueFlap16ths: g.glueFlap16ths }),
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
              ...(was && { minOrderValue: was.minOrderValue }),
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
              `;
          return yield* specs.markChecked(ref, "costing");
        }).pipe(atomic(sql), Effect.catchTag("UnknownReference", Effect.die));
      });

      /** docs/quoting.md, "Rebuild an item". */
      const rebuild = Effect.fn("SpecCostingRepo.rebuild")(function* (spec: SpecWithoutHistory) {
        const [facts, inner, [own], saved] = yield* atOnce([
          factsOf(spec),
          boardOf(spec.innerSupplierMaterialId, spec.innerStockBoardPartId),
          sql<{
            styleNo: string | null;
            styleText: string | null;
            deckle: number | null;
            chop: number | null;
          }>`
            SELECT (SELECT style_no FROM styles WHERE id = ${spec.styleId}) AS "styleNo",
                   (SELECT description FROM styles WHERE id = ${spec.styleId}) AS "styleText",
                   (SELECT deckle_16ths FROM parts WHERE id = ${spec.stockBoardPartId}) AS deckle,
                   (SELECT chop_16ths FROM parts WHERE id = ${spec.stockBoardPartId}) AS chop
          `.pipe(Effect.orDie),
          versionCosting(spec),
        ]);
        // An old item on a stock board seldom has its sheet written down: it is the board's.
        const stock = { w: own?.deckle ?? 0, l: own?.chop ?? 0 };
        const sheet =
          spec.sheetDeckle16ths > 0 && spec.sheetChop16ths > 0
            ? { w: spec.sheetDeckle16ths, l: spec.sheetChop16ths }
            : stock;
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
              // Its own costing says more than its sizes do, unless the item changed since.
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
                  notes: [
                    ...now.notes,
                    ...(outdated.length === 0
                      ? []
                      : [
                          `Filled in from the item's costing, but the item changed since (${outdated.join(", ")}): check those.`,
                        ]),
                  ],
                  fresh: false,
                };
              }
              return { ...seedItemRebuild(type, known, registry, ctx), fresh: true };
            }),
        } satisfies ItemAsQuote;
      });

      const fillNew = Effect.fn("SpecCostingRepo.fillNew")(function* (input: Sent["createSpec"]) {
        const style = yield* styleOf(input.styleId);
        if (!style) return input;
        let out = input;
        const tabbed = style.flapRequired || TABBED.includes(style.blankLayout ?? "");
        if (out.glueFlap16ths === undefined && tabbed && style.glueFlap16ths > 0) {
          out = { ...out, glueFlap16ths: style.glueFlap16ths };
        }
        if (out.route === undefined) {
          const rows = yield* styleRouteOf(sql, style.id);
          const facts = {
            joint: out.joint ?? "internal",
            closure: out.closure ?? "none",
            printed: out.printed ?? false,
            colourCount: out.colours?.length ?? 0,
            dieCut: out.dieCut ?? false,
            stockBoard: out.stockBoardPartId != null,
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
        const board = yield* boardOf(out.supplierMaterialId, out.stockBoardPartId);
        const facts: SpecCostingFacts = {
          ...ofStyleAndBoard(style, board),
          lengthIn: inches(out.length16ths),
          widthIn: inches(out.width16ths),
          depthIn: inches(out.depth16ths),
          glueFlapIn: inches(out.glueFlap16ths),
          blankWidthIn: 0,
          blankLengthIn: 0,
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
        if (!g || !hasBlank(g)) return out;
        return {
          ...out,
          ...Struct.pick(g, ["blankWidth16ths", "blankLength16ths"]),
          ...(style.dimsMode === "calculated" &&
            out.millScores16ths === undefined &&
            out.crossScores16ths === undefined &&
            scoresOf(g)),
        };
      });

      return { get, cost, rebuild, fillNew };
    }),
  },
) {
  static readonly layer = Layer.effect(SpecCostingRepo, SpecCostingRepo.make);

  static readonly live = SpecCostingRepo.layer.pipe(
    Layer.provide(QuotingSetupRepo.layer),
    Layer.provide(QuoteEngines.layer),
  );
}
