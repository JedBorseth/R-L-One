import { expect } from "@effect/vitest";
import { makeQuotingContext, QUOTE_ENGINES, runSpecCosting } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { raiseVersion, setBreaks, setSpecStatus } from "./quoting-records.ts";
import { asRoles, countStatements, fixtures, refusedAs, rpc, sql, suite, zz } from "./support.ts";

const code6 = () => zz().slice(0, 6);

/** The flute the allowance chart knows as B (1/8" per panel, 1/8" caliper). */
const fluteB = Effect.as(rpc.upsertFlute({ code: "B" }), "B");

const newFlute = (more: Omit<Parameters<typeof rpc.upsertFlute>[0], "code"> = {}) =>
  Effect.map(rpc.upsertFlute({ code: code6(), ...more }), (flute) => flute.code);

/** A style in this flute, with a number of its own. */
const styleIn = (
  fluteCode: string,
  more: Omit<Parameters<typeof rpc.createStyle>[0], "styleNo" | "fluteCode"> = {},
) => rpc.createStyle({ styleNo: code6(), fluteCode, ...more });

/** An item in this style, 12 x 10 x 8 inside, for a new customer. */
const itemIn = (
  style: { readonly id: number },
  more: Partial<Parameters<typeof rpc.createSpec>[0]> = {},
) =>
  Effect.gen(function* () {
    const size = { length16ths: 192, width16ths: 160, depth16ths: 128 };
    const customerCode = yield* fixtures.customer();
    return yield* rpc.createSpec({ customerCode, styleId: style.id, ...size, ...more });
  });

/** The quoting context the server costs with, read from the database (no price books). */
const serverContext = Effect.gen(function* () {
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
});

suite("styles, flutes and spec costing", (it) => {
  const test = it.rolledBack;

  it("keeps a flute's board flutes, take-up and end cell difference", function* () {
    const code = code6();
    const typed = {
      boardFlutes: ["B", "C"],
      takeUp: 1.43,
      cellDiffFrom16ths: 2,
      cellDiffTo16ths: 4,
    };
    const flute = yield* rpc.upsertFlute({ ...typed, code, glueFlap16ths: 26 });
    expect(flute).toMatchObject(typed);
    const kept = yield* rpc.upsertFlute({ code, stackHeight: 150 });
    expect(kept).toMatchObject({ boardFlutes: ["B", "C"], takeUp: 1.43, stackHeight: 150 });
  });

  // Undone: a live style that says "RSC" is one another file's converted quote would take.
  test("stores a style's flags, components and route conditions, and clones it", function* () {
    const machine = yield* fixtures.machine();
    const centre = yield* fixtures.referenceCode("cost_centre", "ZZC");
    const glued = {
      joinCondition: "glued",
      printColours: 2,
      handHoles: true,
      componentNo: 1,
      stockBoard: "no",
      dieCut: "yes",
      caseMaker: "no",
    } as const;
    const typed = {
      dimsMode: "manual_scores",
      blankLayout: "rsc",
      flatPct: 50,
      printScores: true,
      reverseSlits: true,
      stackFactorPct: 90,
    } as const;
    const style = yield* rpc.createStyle({
      ...typed,
      styleNo: "2201",
      fluteCode: yield* newFlute(),
      description: "ZZ two-piece RSC",
      multiDepth: true,
      divisions: true,
      buffers: true,
      pads: true,
      slits: true,
      components: [{ description: "Half box", quantity: 2 }],
      route: [
        { seq: 10, machineCode: machine, costCentreCode: centre },
        { seq: 20, machineCode: machine, ...glued },
      ],
    });
    expect(style).toMatchObject({
      ...typed,
      manualDimensions: false,
      components: [{ componentNo: 1, description: "Half box", quantity: 2 }],
    });
    expect(style.route[0]).toMatchObject({
      costCentreCode: centre,
      joinCondition: "any",
      printColours: null,
      componentNo: null,
      stockBoard: "any",
    });
    expect(style.route[1]).toMatchObject(glued);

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

    const other = yield* newFlute();
    const again = { id: style.id, styleNo: "2201", fluteCode: other };
    const clone = yield* rpc.cloneStyle(again);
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
    yield* rpc.cloneStyle(again).pipe(refusedAs("AlreadyExists"));
    yield* rpc.cloneStyle({ ...again, id: 999_999_999 }).pipe(refusedAs("NotFound"));
  });

  it("gives a new spec its style's glue flap, blank, scores and matching route", function* () {
    const flute = yield* fluteB;
    const machine = yield* fixtures.machine();
    const style = yield* styleIn(flute, {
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
    // An inside 12 x 10 x 8 RSC in B flute with a 1 5/8" glue tab: panels 12 1/8 and
    // 10 1/8, depth 8 1/4, flaps half the width panel (5 1/16): the blank is 18 3/8" by
    // 46" (the closing panel 1/8" short).
    const tabbed = { glueFlap16ths: 26, closure: "glue" } as const;
    const spec = yield* itemIn(style, tabbed);
    expect(spec).toMatchObject({
      blankWidth16ths: 294,
      blankLength16ths: 736,
      millScores16ths: [81, 132, 81],
      crossScores16ths: [26, 162, 194, 162, 192],
    });
    expect(spec.route.map((op) => op.seq)).toEqual([10, 20, 40]);

    // Hand holes of any kind bring in the hand-hole step.
    const holed = yield* itemIn(style, { ...tabbed, handHoles: "cut_and_creased" });
    expect(holed.handHoles).toBe("cut_and_creased");
    expect(holed.route.map((op) => op.seq)).toEqual([10, 20, 40, 60]);

    // A keyed blank is kept; the route is the one given.
    const blank = { blankWidth16ths: 300, blankLength16ths: 740 };
    const keyed = yield* itemIn(style, { ...blank, route: [{ seq: 10, machineCode: machine }] });
    expect(keyed).toMatchObject({ ...blank, millScores16ths: [] });
    expect(keyed.route.map((op) => op.seq)).toEqual([10]);

    // Manual scores: the blank is worked out, the scores are keyed.
    const scored = yield* styleIn(flute, { blankLayout: "rsc", dimsMode: "manual_scores" });
    const manual = yield* itemIn(scored, { glueFlap16ths: 26 });
    expect(manual).toMatchObject({
      blankWidth16ths: 294,
      blankLength16ths: 736,
      millScores16ths: [],
    });
  });

  it("defaults a new spec's glue flap from its flute", function* () {
    const flute = yield* newFlute({ glueFlap16ths: 28 });
    const tabbed = yield* styleIn(flute, { flapRequired: true });
    const flat = yield* styleIn(flute, { blankLayout: "pad" });
    const customerCode = yield* fixtures.customer();
    const flap = (styleId: number, given: { glueFlap16ths?: number } = {}) =>
      Effect.map(rpc.createSpec({ customerCode, styleId, ...given }), (spec) => spec.glueFlap16ths);
    expect(yield* flap(tabbed.id)).toBe(28);
    expect(yield* flap(tabbed.id, { glueFlap16ths: 24 })).toBe(24);
    expect(yield* flap(flat.id)).toBe(0);
  });

  it("costs a spec made without a quote on the box quote engine", function* () {
    const style = yield* styleIn(yield* fluteB, { blankLayout: "rsc" });
    const spec = yield* itemIn(style, { glueFlap16ths: 26 });
    const { specNo } = spec;
    yield* setBreaks(spec, [
      { quantity: 500, totalCostPer1000: 1, markupPct: 10 },
      { quantity: 1000, priceEach: 9.99, priceFixed: true, minOrderValue: 50 },
    ]);

    // The item, whether it is ordered or costed, its style, the quoting setup and its board.
    const { value: seeded, statements } = yield* countStatements(rpc.getSpecCosting({ specNo }));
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
    const cost = (inputs: object) => rpc.costSpec({ specNo, quoteType: "slotted", inputs });
    const seededInputs = seeded.inputs as Record<string, unknown>;
    const unlisted = {
      ...seededInputs,
      board: { ...(seededInputs.board as Record<string, unknown>), grade: "ECT9997" },
    };
    yield* cost(unlisted).pipe(refusedAs("ValidationFailed", "The material has no price"));

    // The board priced by hand at a made-up $100/MSF.
    const inputs = {
      ...seededInputs,
      msfOverride: 100,
      columns: { mode: "qty", values: [500, 1000, 2500] },
    };
    // Costed and read on the same settings and rates: `withQuoting`, in another file, saves
    // the company's box rates for a moment.
    const sql = yield* SqlClient.SqlClient;
    const [costed, context] = yield* sql`
      LOCK TABLE quoting_settings, quoting_rates IN SHARE MODE
    `.pipe(Effect.andThen(Effect.all([cost(inputs), serverContext])), sql.withTransaction);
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
      rpc.getSpecCosting({ specNo }),
    );
    expect(savedStatements).toBe(2);
    expect(saved).toMatchObject({ saved: true, quoteType: "slotted" });
    expect(saved.inputs).toMatchObject({ msfOverride: 100 });
    expect(saved.costedAt).not.toBeNull();
    const fresh = yield* rpc.getSpecCosting({ specNo, fresh: true });
    expect(fresh.saved).toBe(false);

    // A new version carries the costing.
    yield* setSpecStatus(spec, "approved");
    yield* cost(inputs).pipe(refusedAs("InvalidState"));
    expect((yield* rpc.getSpecCosting({ specNo })).editable).toBe(false);
    const raised = yield* raiseVersion(spec, "ZZ");
    const carried = yield* rpc.getSpecCosting({ specNo, versionNo: raised.versionNo });
    expect(carried).toMatchObject({ saved: true, editable: true });

    // Staff who may not see a quote's workings get no inputs.
    const hidden = yield* rpc.getSpecCosting({ specNo }).pipe(asRoles(["shopfloor"]));
    expect(hidden.inputs).toBeNull();
  });

  it("costs a style with no layout from its keyed blank", function* () {
    const blank = { blankWidth16ths: 320, blankLength16ths: 800 };
    const { specNo } = yield* itemIn(yield* styleIn(yield* fluteB), blank);
    const seeded = yield* rpc.getSpecCosting({ specNo });
    expect(seeded.quoteType).toBe("specialty");
    expect(seeded.inputs).toMatchObject({ boxType: "manual", L: 50, W: 20 });
    const costed = yield* rpc.costSpec({
      specNo,
      quoteType: "specialty",
      inputs: { ...(seeded.inputs as object), msfOverride: 100 },
    });
    // A keyed blank stays as it was.
    expect(costed).toMatchObject(blank);
    expect(costed.qtyBreaks.length).toBeGreaterThan(0);
    yield* rpc
      .costSpec({ specNo, quoteType: "partition", inputs: {} })
      .pipe(refusedAs("ValidationFailed"));
  });
});
