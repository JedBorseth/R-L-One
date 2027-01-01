import { expect, layer } from "@effect/vitest";
import { EstimatingRpcs, SpecCostingRpcs, SpecRpcs } from "@rl-one/domain";
import { makeQuotingContext, QUOTE_ENGINES, runSpecCosting } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { EstimatingHandlers } from "../src/estimating/handlers.ts";
import { SpecCostingHandlers } from "../src/specs/costing-handlers.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { asRoles, countStatements, fixtures, testLayer, zz } from "./support.ts";

const estimating = RpcTest.makeClient(EstimatingRpcs);
const specs = RpcTest.makeClient(SpecRpcs);
const costing = RpcTest.makeClient(SpecCostingRpcs);
const code6 = () => zz().slice(0, 6);

/** The flute the allowance chart knows as B (1/8" per panel, 1/8" caliper). */
const fluteB = Effect.gen(function* () {
  const rpc = yield* estimating;
  yield* rpc.upsertFlute({ code: "B" });
  return "B";
});

/** The quoting context the server costs with, read from the database (no price books). */
const serverContext = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const settings = yield* sql<{ value: unknown }>`SELECT value FROM quoting_settings WHERE id = 1`;
  const rates = yield* sql<{ ratesKey: string; value: unknown }>`
    SELECT rates_key AS "ratesKey", value FROM quoting_rates
  `;
  return makeQuotingContext(
    {
      settings: (settings[0]?.value ?? {}) as Record<string, unknown>,
      rates: Object.fromEntries(rates.map((r) => [r.ratesKey, r.value])),
      books: [],
    },
    "2026-12-15",
  );
}).pipe(Effect.orDie);

layer(testLayer(Layer.mergeAll(EstimatingHandlers, SpecHandlers, SpecCostingHandlers)))(
  "styles, flutes and spec costing",
  (it) => {
    it.effect("keeps a flute's board flutes, take-up and end cell difference", () =>
      Effect.gen(function* () {
        const rpc = yield* estimating;
        const code = code6();
        const flute = yield* rpc.upsertFlute({
          code,
          glueFlap16ths: 26,
          boardFlutes: ["B", "C"],
          takeUp: 1.43,
          cellDiffFrom16ths: 2,
          cellDiffTo16ths: 4,
        });
        expect(flute).toMatchObject({
          boardFlutes: ["B", "C"],
          takeUp: 1.43,
          cellDiffFrom16ths: 2,
          cellDiffTo16ths: 4,
        });
        const kept = yield* rpc.upsertFlute({ code, stackHeight: 150 });
        expect(kept).toMatchObject({ boardFlutes: ["B", "C"], takeUp: 1.43, stackHeight: 150 });
      }),
    );

    it.effect("stores a style's flags, components and route conditions, and clones it", () =>
      Effect.gen(function* () {
        const rpc = yield* estimating;
        const flute = code6();
        yield* rpc.upsertFlute({ code: flute });
        const machine = yield* fixtures.machine();
        const centre = yield* fixtures.referenceCode("cost_centre", "ZZC");
        const style = yield* rpc.createStyle({
          styleNo: "2201",
          fluteCode: flute,
          description: "ZZ two-piece RSC",
          dimsMode: "manual_scores",
          blankLayout: "rsc",
          flatPct: 50,
          printScores: true,
          multiDepth: true,
          divisions: true,
          buffers: true,
          pads: true,
          slits: true,
          reverseSlits: true,
          stackFactorPct: 90,
          components: [{ description: "Half box", quantity: 2 }],
          route: [
            { seq: 10, machineCode: machine, costCentreCode: centre },
            {
              seq: 20,
              machineCode: machine,
              joinCondition: "glued",
              printColours: 2,
              handHoles: true,
              componentNo: 1,
              stockBoard: "no",
              dieCut: "yes",
              caseMaker: "no",
            },
          ],
        });
        expect(style).toMatchObject({
          dimsMode: "manual_scores",
          manualDimensions: false,
          blankLayout: "rsc",
          flatPct: 50,
          printScores: true,
          reverseSlits: true,
          stackFactorPct: 90,
          components: [{ componentNo: 1, description: "Half box", quantity: 2 }],
        });
        expect(style.route[0]).toMatchObject({
          costCentreCode: centre,
          joinCondition: "any",
          printColours: null,
          componentNo: null,
          stockBoard: "any",
        });
        expect(style.route[1]).toMatchObject({
          joinCondition: "glued",
          printColours: 2,
          handHoles: true,
          componentNo: 1,
          stockBoard: "no",
          dieCut: "yes",
          caseMaker: "no",
        });

        // The old boolean still sets the mode, and the mode sets it.
        const manual = yield* rpc.updateStyle({ id: style.id, manualDimensions: true });
        expect(manual).toMatchObject({ dimsMode: "manual", manualDimensions: true });
        const two = yield* rpc.updateStyle({
          id: style.id,
          dimsMode: "calculated",
          components: [
            { description: "Body", quantity: 1 },
            { description: "Lid", quantity: 1 },
          ],
        });
        expect(two.manualDimensions).toBe(false);
        expect(two.components.map((c) => [c.componentNo, c.description])).toEqual([
          [1, "Body"],
          [2, "Lid"],
        ]);

        const other = code6();
        yield* rpc.upsertFlute({ code: other });
        const clone = yield* rpc.cloneStyle({ id: style.id, styleNo: "2201", fluteCode: other });
        expect(clone.id).not.toBe(style.id);
        expect(clone).toMatchObject({
          styleNo: "2201",
          fluteCode: other,
          description: "ZZ two-piece RSC",
          blankLayout: "rsc",
          live: true,
          stackFactorPct: 90,
        });
        expect(clone.components).toHaveLength(2);
        expect(clone.route.map((op) => [op.seq, op.joinCondition, op.costCentreCode])).toEqual([
          [10, "any", centre],
          [20, "glued", null],
        ]);
        const taken = yield* rpc
          .cloneStyle({ id: style.id, styleNo: "2201", fluteCode: other })
          .pipe(Effect.flip);
        expect(taken._tag).toBe("AlreadyExists");
        const missing = yield* rpc
          .cloneStyle({ id: 999_999_999, styleNo: "1", fluteCode: other })
          .pipe(Effect.flip);
        expect(missing._tag).toBe("NotFound");
      }),
    );

    it.effect("gives a new spec its style's glue flap, blank, scores and matching route", () =>
      Effect.gen(function* () {
        const est = yield* estimating;
        const rpc = yield* specs;
        const flute = yield* fluteB;
        const machine = yield* fixtures.machine();
        const style = yield* est.createStyle({
          styleNo: code6(),
          fluteCode: flute,
          blankLayout: "rsc",
          route: [
            { seq: 10, machineCode: machine },
            { seq: 20, machineCode: machine, printColours: 0 },
            { seq: 30, machineCode: machine, dieCut: "yes" },
            { seq: 40, machineCode: machine, joinCondition: "glued" },
            { seq: 50, machineCode: machine, componentNo: 2 },
            { seq: 60, machineCode: machine, handHoles: true },
            { seq: 70, machineCode: machine, printColours: 1 },
          ],
        });
        const customer = yield* fixtures.customer();
        // An inside 12 x 10 x 8 RSC in B flute with a 1 5/8" glue tab: panels 12 1/8 and
        // 10 1/8, depth 8 1/4, flaps half the width panel (5 1/16): the blank is 18 3/8" by
        // 46" (the closing panel 1/8" short).
        const spec = yield* rpc.createSpec({
          customerCode: customer,
          styleId: style.id,
          length16ths: 192,
          width16ths: 160,
          depth16ths: 128,
          glueFlap16ths: 26,
          closure: "glue",
        });
        expect(spec).toMatchObject({
          blankWidth16ths: 294,
          blankLength16ths: 736,
          millScores16ths: [81, 132, 81],
          crossScores16ths: [26, 162, 194, 162, 192],
        });
        expect(spec.route.map((op) => op.seq)).toEqual([10, 20, 40]);

        // Hand holes of any kind bring in the hand-hole step.
        const holed = yield* rpc.createSpec({
          customerCode: customer,
          styleId: style.id,
          length16ths: 192,
          width16ths: 160,
          depth16ths: 128,
          glueFlap16ths: 26,
          closure: "glue",
          handHoles: "cut_and_creased",
        });
        expect(holed.handHoles).toBe("cut_and_creased");
        expect(holed.route.map((op) => op.seq)).toEqual([10, 20, 40, 60]);

        // A keyed blank is kept; the route is the one given.
        const keyed = yield* rpc.createSpec({
          customerCode: customer,
          styleId: style.id,
          length16ths: 192,
          width16ths: 160,
          depth16ths: 128,
          blankWidth16ths: 300,
          blankLength16ths: 740,
          route: [{ seq: 10, machineCode: machine }],
        });
        expect(keyed).toMatchObject({ blankWidth16ths: 300, blankLength16ths: 740 });
        expect(keyed.millScores16ths).toEqual([]);
        expect(keyed.route.map((op) => op.seq)).toEqual([10]);

        // Manual scores: the blank is worked out, the scores are keyed.
        const scored = yield* est.createStyle({
          styleNo: code6(),
          fluteCode: flute,
          blankLayout: "rsc",
          dimsMode: "manual_scores",
        });
        const manual = yield* rpc.createSpec({
          customerCode: customer,
          styleId: scored.id,
          length16ths: 192,
          width16ths: 160,
          depth16ths: 128,
          glueFlap16ths: 26,
        });
        expect(manual).toMatchObject({ blankWidth16ths: 294, blankLength16ths: 736 });
        expect(manual.millScores16ths).toEqual([]);
      }),
    );

    it.effect("defaults a new spec's glue flap from its flute", () =>
      Effect.gen(function* () {
        const est = yield* estimating;
        const rpc = yield* specs;
        const flute = code6();
        yield* est.upsertFlute({ code: flute, glueFlap16ths: 28 });
        const tabbed = yield* est.createStyle({
          styleNo: code6(),
          fluteCode: flute,
          flapRequired: true,
        });
        const flat = yield* est.createStyle({
          styleNo: code6(),
          fluteCode: flute,
          blankLayout: "pad",
        });
        const customer = yield* fixtures.customer();
        const box = yield* rpc.createSpec({ customerCode: customer, styleId: tabbed.id });
        expect(box.glueFlap16ths).toBe(28);
        const given = yield* rpc.createSpec({
          customerCode: customer,
          styleId: tabbed.id,
          glueFlap16ths: 24,
        });
        expect(given.glueFlap16ths).toBe(24);
        const pad = yield* rpc.createSpec({ customerCode: customer, styleId: flat.id });
        expect(pad.glueFlap16ths).toBe(0);
      }),
    );

    it.effect("costs a spec made without a quote on the box quote engine", () =>
      Effect.gen(function* () {
        const est = yield* estimating;
        const rpc = yield* specs;
        const cost = yield* costing;
        const flute = yield* fluteB;
        const style = yield* est.createStyle({
          styleNo: code6(),
          fluteCode: flute,
          blankLayout: "rsc",
        });
        const customer = yield* fixtures.customer();
        const spec = yield* rpc.createSpec({
          customerCode: customer,
          styleId: style.id,
          length16ths: 192,
          width16ths: 160,
          depth16ths: 128,
          glueFlap16ths: 26,
        });
        yield* rpc.setSpecQtyBreaks({
          specNo: spec.specNo,
          breaks: [
            { quantity: 500, totalCostPer1000: 1, markupPct: 10 },
            { quantity: 1000, priceEach: 9.99, priceFixed: true, minOrderValue: 50 },
          ],
        });

        // The item, whether it is ordered or costed, its style, the quoting setup and its board.
        const { value: seeded, statements } = yield* countStatements(
          cost.getSpecCosting({ specNo: spec.specNo }),
        );
        expect(statements).toBe(5);
        expect(seeded).toMatchObject({ quoteType: "slotted", saved: false, editable: true });
        expect(seeded.inputs).toMatchObject({
          style: "slotted",
          flaps: "RSC",
          L: 12,
          W: 10,
          D: 8,
          glueTab: 1.625,
          board: { flute: "B", wall: "SW" },
          columns: { mode: "qty", values: [500, 1000] },
        });
        expect(seeded.notes.some((n) => n.includes("no board"))).toBe(true);

        // With no price for the board the cost would leave it out: nothing goes on the item.
        // (A grade no book lists: a book's wall price holds for any flute, B included.)
        const seededInputs = seeded.inputs as Record<string, unknown>;
        const unlisted = {
          ...seededInputs,
          board: { ...(seededInputs.board as Record<string, unknown>), grade: "ECT9997" },
        };
        const unpriced = yield* cost
          .costSpec({ specNo: spec.specNo, quoteType: "slotted", inputs: unlisted })
          .pipe(Effect.flip);
        expect(unpriced._tag).toBe("ValidationFailed");
        expect(String((unpriced as { message?: string }).message)).toContain(
          "The material has no price",
        );

        // The board priced by hand at a made-up $100/MSF.
        const inputs = {
          ...(seeded.inputs as Record<string, unknown>),
          msfOverride: 100,
          columns: { mode: "qty", values: [500, 1000, 2500] },
        };
        // Costed and read on the same settings and rates: `withQuoting`, in another file, saves
        // the company's box rates for a moment.
        const sql = yield* SqlClient.SqlClient;
        const [costed, context] = yield* sql`
          LOCK TABLE quoting_settings, quoting_rates IN SHARE MODE
        `.pipe(
          Effect.andThen(
            Effect.all([
              cost.costSpec({ specNo: spec.specNo, quoteType: "slotted", inputs }),
              serverContext,
            ]),
          ),
          sql.withTransaction,
        );
        const expected = runSpecCosting(QUOTE_ENGINES.slotted, inputs, context);
        expect(costed.qtyBreaks.map((b) => b.quantity)).toEqual([500, 1000, 2500]);
        const [b500, b1000, b2500] = costed.qtyBreaks;
        expect(b500).toMatchObject({
          totalCostPer1000: expected.breaks[0]?.costPer1000,
          priceEach: expected.breaks[0]?.priceEach,
          priceFixed: false,
        });
        expect(b500!.totalCostPer1000!).toBeGreaterThan(0);
        expect(b500!.priceEach!).toBeGreaterThan(b500!.totalCostPer1000! / 1000);
        // The pinned price and the minimum order value stay; the markup follows the cost.
        expect(b1000).toMatchObject({ priceEach: 9.99, priceFixed: true, minOrderValue: 50 });
        expect(b1000!.totalCostPer1000).toBe(expected.breaks[1]?.costPer1000);
        expect(b2500!.priceEach).toBe(expected.breaks[2]?.priceEach);
        expect(costed).toMatchObject({ blankWidth16ths: 294, blankLength16ths: 736 });

        const { value: saved, statements: savedStatements } = yield* countStatements(
          cost.getSpecCosting({ specNo: spec.specNo }),
        );
        expect(savedStatements).toBe(2);
        expect(saved).toMatchObject({ saved: true, quoteType: "slotted" });
        expect(saved.inputs).toMatchObject({ msfOverride: 100 });
        expect(saved.costedAt).not.toBeNull();
        const fresh = yield* cost.getSpecCosting({ specNo: spec.specNo, fresh: true });
        expect(fresh.saved).toBe(false);

        // A new version carries the costing.
        yield* rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
        const frozen = yield* cost
          .costSpec({ specNo: spec.specNo, quoteType: "slotted", inputs })
          .pipe(Effect.flip);
        expect(frozen._tag).toBe("InvalidState");
        expect((yield* cost.getSpecCosting({ specNo: spec.specNo })).editable).toBe(false);
        const raised = yield* rpc.raiseSpecVersion({ specNo: spec.specNo, versionReason: "ZZ" });
        const carried = yield* cost.getSpecCosting({
          specNo: spec.specNo,
          versionNo: raised.versionNo,
        });
        expect(carried).toMatchObject({ saved: true, editable: true });

        // Staff who may not see a quote's workings get no inputs.
        const hidden = yield* cost
          .getSpecCosting({ specNo: spec.specNo })
          .pipe(asRoles(["shopfloor"]));
        expect(hidden.inputs).toBeNull();
      }),
    );

    it.effect("costs a style with no layout from its keyed blank", () =>
      Effect.gen(function* () {
        const est = yield* estimating;
        const rpc = yield* specs;
        const cost = yield* costing;
        const flute = yield* fluteB;
        const style = yield* est.createStyle({ styleNo: code6(), fluteCode: flute });
        const customer = yield* fixtures.customer();
        const spec = yield* rpc.createSpec({
          customerCode: customer,
          styleId: style.id,
          length16ths: 192,
          width16ths: 160,
          depth16ths: 128,
          blankWidth16ths: 320,
          blankLength16ths: 800,
        });
        const seeded = yield* cost.getSpecCosting({ specNo: spec.specNo });
        expect(seeded.quoteType).toBe("specialty");
        expect(seeded.inputs).toMatchObject({ boxType: "manual", L: 50, W: 20 });
        const costed = yield* cost.costSpec({
          specNo: spec.specNo,
          quoteType: "specialty",
          inputs: { ...(seeded.inputs as object), msfOverride: 100 },
        });
        // A keyed blank stays as it was.
        expect(costed).toMatchObject({ blankWidth16ths: 320, blankLength16ths: 800 });
        expect(costed.qtyBreaks.length).toBeGreaterThan(0);
        const notBox = yield* cost
          .costSpec({ specNo: spec.specNo, quoteType: "partition", inputs: {} })
          .pipe(Effect.flip);
        expect(notBox._tag).toBe("ValidationFailed");
      }),
    );
  },
);
