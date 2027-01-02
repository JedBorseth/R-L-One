import { expect } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { QueueHandlers } from "../src/queues/handlers.ts";
import { ToolingHandlers } from "../src/tooling/handlers.ts";
import { asRoles, fixtures, layer, refusedAs, rpc, sql, testLayer, zz } from "./support.ts";

/**
 * Tooling POs (Trello card 69): dies and plates bought on a PO of their own, proposed by won
 * quotes on Tooling to order, put in the register and on their items when they arrive, with
 * their cost next to what the customer is charged.
 */

const TestLive = testLayer(Layer.mergeAll(PurchasingHandlers, ToolingHandlers, QueueHandlers));

const today = new Date().toISOString().slice(0, 10) as IsoDate;

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeIds),
    Effect.map((r) => r[0]!.id),
    Effect.orDie,
  );

/** A customer's item and a die or plate proposal for it, as converting a quote makes one. */
const proposal = (kind: "die" | "plate", charge: number, colours: ReadonlyArray<string> = []) =>
  Effect.gen(function* () {
    const customer = yield* fixtures.customer();
    const spec = yield* fixtures.spec(customer);
    const needId = yield* firstId(sql`
      INSERT INTO tooling_needs (kind, spec_id, colours, charge)
      VALUES (${kind}, ${spec.specId}, ${[...colours]}, ${charge})
      RETURNING id
    `);
    return { customer, spec, needId };
  });

/** The die or print reference on an item's latest version. */
const refsOf = (specId: number) =>
  Effect.gen(function* () {
    const rows = yield* sql<{ dieRef: string; printRef: string }>`
      SELECT v.die_ref AS "dieRef", v.print_ref AS "printRef"
      FROM specs s JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
      WHERE s.id = ${specId}
    `;
    return rows[0]!;
  });

layer(TestLive)("tooling purchase orders", (it) => {
  it("a won quote's die goes on Tooling to order, a tooling PO buys it and receiving puts it in the register and on the item", function* () {
    const supplier = yield* fixtures.supplier();
    const { spec, needId } = yield* proposal("die", 300);

    const toOrder = yield* rpc.listToolingNeeds({ specNo: spec.specNo });
    expect(toOrder).toEqual([
      expect.objectContaining({ id: needId, kind: "die", state: "to_order", charge: 300 }),
    ]);
    expect((yield* rpc.workQueues({ asOf: today })).toolingToOrder).toBeGreaterThan(0);

    const number = zz("D");
    const po = yield* rpc.createPurchaseOrder({
      type: "tooling",
      supplierCode: supplier as never,
      lines: [{ quantity: 1, price: 250, tooling: { kind: "die", needIds: [needId], number } }],
    });
    expect(po.type).toBe("tooling");
    expect(po.category).toBe("sundries");
    const line = po.lines[0]!;
    expect(line.description).toBe(`New cutting die ${number}`);
    expect(line.tooling).toMatchObject({
      kind: "die",
      toolingId: null,
      number,
      specNos: [spec.specNo],
      needIds: [needId],
      charge: 300,
    });
    expect(yield* rpc.listToolingNeeds({ specNo: spec.specNo })).toEqual([]);
    const ordered = yield* rpc.listToolingNeeds({ specNo: spec.specNo, state: "ordered" });
    expect(ordered[0]).toMatchObject({ poNo: po.poNo, poSentAt: null });
    expect((yield* rpc.workQueues({ asOf: today })).toolingPosNotSent).toBeGreaterThan(0);

    yield* rpc.receiveGoods({
      poNo: po.poNo,
      lines: [
        {
          poLineId: line.id,
          quantity: 1,
          tooling: { location: "ZZ Shelf 1", matches: true },
        },
      ],
    });
    const [die] = yield* rpc.listTooling({ kind: "die", search: number });
    expect(die).toMatchObject({
      number,
      condition: "good",
      description: `New cutting die ${number}`,
      specNos: [spec.specNo],
      cost: 250,
      charge: 300,
    });
    expect(die!.purchases).toEqual([
      expect.objectContaining({ poNo: po.poNo, status: "complete", cost: 250, charge: 300 }),
    ]);
    expect((yield* refsOf(spec.specId)).dieRef).toBe(number);
    const received = yield* rpc.getPurchaseOrder({ poNo: po.poNo });
    expect(received.lines[0]!.tooling?.toolingId).toBe(die!.id);
  });

  it("a new die's line takes the number its item has, unless a die in use has it", function* () {
    const supplier = yield* fixtures.supplier();
    const buy = (needId: number) =>
      rpc
        .createPurchaseOrder({
          type: "tooling",
          supplierCode: supplier as never,
          lines: [{ quantity: 1, tooling: { kind: "die", needIds: [needId] } }],
        })
        .pipe(Effect.map((po) => po.lines[0]!));
    const number = zz("D");
    const named = yield* proposal("die", 300);
    yield* sql`UPDATE spec_versions SET die_ref = ${number} WHERE id = ${named.spec.specVersionId}`;
    const line = yield* buy(named.needId);
    expect(line.description).toBe(`New cutting die ${number}`);
    expect(line.tooling?.number).toBe(number);

    // The item names a die on the shelf: the new one's number is still to come.
    const old = zz("D");
    yield* sql`INSERT INTO tooling (kind, number) VALUES ('die', ${old})`;
    const inUse = yield* proposal("die", 300);
    yield* sql`UPDATE spec_versions SET die_ref = ${old} WHERE id = ${inUse.spec.specVersionId}`;
    expect((yield* buy(inUse.needId)).tooling?.number).toBe("");
  });

  it("a replacement renews the die it names; plates carry their colours", function* () {
    const supplier = yield* fixtures.supplier();
    const customer = yield* fixtures.customer();
    const spec = yield* fixtures.spec(customer);
    const old = yield* rpc.createTooling({ kind: "die", number: zz("D") });
    yield* rpc.updateTooling({ id: old.id, condition: "worn", conditionNote: "Dull rule" });

    const plateNumber = zz("P");
    const po = yield* rpc.createPurchaseOrder({
      type: "tooling",
      supplierCode: supplier as never,
      lines: [
        {
          quantity: 1,
          tooling: { kind: "die", toolingId: old.id, specNos: [spec.specNo], dieType: "rotary" },
        },
        {
          quantity: 1,
          tooling: {
            kind: "plate",
            number: plateNumber,
            colours: ["Black", "ZZ Red"],
            specNos: [spec.specNo],
          },
        },
      ],
    });
    expect(po.lines[0]!.description).toBe("Replacement cutting die");
    expect(po.lines[1]!.description).toBe(`New print plates ${plateNumber} (Black, ZZ Red)`);
    yield* rpc.receiveGoods({
      poNo: po.poNo,
      lines: po.lines.map((l) => ({
        poLineId: l.id,
        quantity: 1,
        tooling: { location: "ZZ Rack 2", matches: true },
      })),
    });

    const renewed = yield* rpc.getTooling({ id: old.id });
    expect(renewed).toMatchObject({
      condition: "good",
      dieType: "rotary",
      location: "ZZ Rack 2",
    });
    expect(renewed.conditionNote).toContain(`PO ${po.poNo}`);
    const [plate] = yield* rpc.listTooling({ kind: "plate", search: plateNumber });
    expect(plate).toMatchObject({ colours: ["Black", "ZZ Red"], specNos: [spec.specNo] });
    expect(yield* refsOf(spec.specId)).toEqual({ dieRef: old.number, printRef: plateNumber });
  });

  it("refuses what a tooling line cannot be", function* () {
    const supplier = (yield* fixtures.supplier()) as never;
    const inUse = yield* rpc.createTooling({ kind: "die", number: zz("D") });
    const { needId } = yield* proposal("plate", 0, ["Black"]);

    yield* rpc
      .createPurchaseOrder({
        type: "sundry",
        supplierCode: supplier,
        lines: [{ quantity: 1, description: "ZZ", tooling: { kind: "die" } }],
      })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .createPurchaseOrder({ type: "tooling", supplierCode: supplier, lines: [{ quantity: 1 }] })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .createPurchaseOrder({
        type: "tooling",
        supplierCode: supplier,
        lines: [{ quantity: 1, tooling: { kind: "die", number: inUse.number.toLowerCase() } }],
      })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .createPurchaseOrder({
        type: "tooling",
        supplierCode: supplier,
        lines: [{ quantity: 1, tooling: { kind: "die", needIds: [needId] } }],
      })
      .pipe(refusedAs("ValidationFailed"));

    // A new die with no number yet can be ordered, but not received until it has one.
    const po = yield* rpc.createPurchaseOrder({
      type: "tooling",
      supplierCode: supplier,
      lines: [{ quantity: 1, tooling: { kind: "plate", needIds: [needId] } }],
    });
    const line = po.lines[0]!;
    expect(line.tooling?.colours).toEqual(["Black"]);
    yield* rpc
      .createPurchaseOrder({
        type: "tooling",
        supplierCode: supplier,
        lines: [{ quantity: 1, tooling: { kind: "plate", needIds: [needId] } }],
      })
      .pipe(refusedAs("InvalidState"));
    yield* rpc
      .receiveGoods({
        poNo: po.poNo,
        lines: [
          { poLineId: line.id, quantity: 1, tooling: { location: "ZZ Shelf", matches: true } },
        ],
      })
      .pipe(refusedAs("ValidationFailed"));
    // Nor without the receiver's check.
    yield* rpc
      .receiveGoods({ poNo: po.poNo, lines: [{ poLineId: line.id, quantity: 1 }] })
      .pipe(refusedAs("ValidationFailed"));

    // Cancelling the line puts the plates back to order; dismissing takes them off.
    yield* rpc.cancelPurchaseOrderLine({ id: line.id });
    const back = yield* rpc.listToolingNeeds({});
    expect(back.some((n) => n.id === needId)).toBe(true);
    const dismissed = yield* rpc.dismissToolingNeed({ id: needId, note: "Old plates do" });
    expect(dismissed).toMatchObject({ state: "dismissed", dismissNote: "Old plates do" });
    const restored = yield* rpc.restoreToolingNeed({ id: needId });
    expect(restored.state).toBe("to_order");
  });

  it("a job shows its die to order, then on order", function* () {
    const supplier = yield* fixtures.supplier();
    const { customer, spec, needId } = yield* proposal("die", 0);
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customer);
    const woNo = yield* firstId(sql`
        INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
        VALUES (next_number('sales_order'), ${partId}, 1000, current_date + 14)
        RETURNING wo_no AS id
      `);
    const statusOf = () =>
      rpc.jobBoardStatus({ asOf: today, woNo: woNo as never }).pipe(Effect.map((r) => r[0]!));
    expect((yield* statusOf()).tooling).toEqual([
      { kind: "die", state: "to_order", poNo: null, dueOn: null, number: null, note: null },
    ]);
    const po = yield* rpc.createPurchaseOrder({
      type: "tooling",
      supplierCode: supplier as never,
      lines: [
        {
          quantity: 1,
          dueOn: "2099-01-31" as IsoDate,
          tooling: { kind: "die", needIds: [needId], number: zz("D") },
        },
      ],
    });
    expect((yield* statusOf()).tooling).toEqual([
      {
        kind: "die",
        state: "on_order",
        poNo: po.poNo,
        dueOn: "2099-01-31",
        number: null,
        note: null,
      },
    ]);
  });

  it("blanks tooling cost and charge for staff without costs", function* () {
    const supplier = yield* fixtures.supplier();
    const { spec, needId } = yield* proposal("die", 120);
    const po = yield* rpc.createPurchaseOrder({
      type: "tooling",
      supplierCode: supplier as never,
      lines: [{ quantity: 1, price: 90, tooling: { kind: "die", needIds: [needId] } }],
    });
    const seen = yield* rpc.getPurchaseOrder({ poNo: po.poNo }).pipe(asRoles(["production"]));
    expect(seen.lines[0]!.tooling?.charge).toBeNull();
    const needs = yield* rpc
      .listToolingNeeds({ specNo: spec.specNo, state: "ordered" })
      .pipe(asRoles(["readonly"]));
    expect(needs.map((n) => n.charge)).toEqual([null]);
    const buyer = yield* rpc
      .listToolingNeeds({ specNo: spec.specNo, state: "ordered" })
      .pipe(asRoles(["purchasing"]));
    expect(buyer.map((n) => n.charge)).toEqual([120]);
  });

  it("a proposal suggests the supplier its item's last die or plate came from", function* () {
    const plateMaker = yield* fixtures.supplier();
    const { spec, needId } = yield* proposal("plate", 90, ["Black"]);

    yield* rpc.createPurchaseOrder({
      type: "tooling",
      supplierCode: plateMaker as never,
      lines: [{ quantity: 1, tooling: { kind: "plate", needIds: [needId], colours: ["Black"] } }],
    });
    yield* sql`
        INSERT INTO tooling_needs (kind, spec_id, colours, charge)
        VALUES ('plate', ${spec.specId}, ${["Red"]}, 80)
      `;

    const [next] = yield* rpc.listToolingNeeds({ specNo: spec.specNo });
    expect(next).toMatchObject({ kind: "plate", suggestedSupplierCode: plateMaker });
    expect(next!.suggestedSupplierName).toEqual(expect.any(String));
  });
});
