import { expect, layer } from "@effect/vitest";
import { type IsoDate, PurchasingRpcs, QueueRpcs, ToolingRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { QueueHandlers } from "../src/queues/handlers.ts";
import { Sequences } from "../src/shared/index.ts";
import { ToolingHandlers } from "../src/tooling/handlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * Dies and plates that need repair (Trello card 105): a flag on the tool, raised on every open
 * order line and job whose item uses it, on Tooling to order and the dashboard, until it is
 * marked repaired or a repair PO line for it comes back.
 */

const TestLive = testLayer(Layer.mergeAll(PurchasingHandlers, ToolingHandlers, QueueHandlers));

const today = new Date().toISOString().slice(0, 10) as IsoDate;

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/**
 * An open sales order with one line to make, for an item whose spec names die or plate
 * `number`; no job yet.
 */
const orderFor = (kind: "die" | "plate", number: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const customerCode = yield* fixtures.customer();
    const spec = yield* fixtures.spec(customerCode);
    yield* sql`
      UPDATE spec_versions SET ${sql.literal(kind === "die" ? "die_ref" : "print_ref")} = ${number}
      WHERE id = ${spec.specVersionId}
    `;
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po)
      VALUES (${orderNo}, ${customerCode}, 'PO-ZZ105')
    `;
    const [line] = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     price_unit_code, cost_price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_and_works', 1000, 1.5, 'EAC', 0.5,
              '2033-03-03'::date)
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    /** Makes the line's job. */
    const addJob = Effect.gen(function* () {
      const woNo = orderNo * 100 + 1;
      yield* sql`
        INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on)
        VALUES (${woNo}, ${line!.id}, ${partId}, 1000, '2033-03-01')
      `;
      return woNo;
    });
    return { orderNo, lineId: line!.id, spec, addJob };
  }).pipe(Effect.orDie);

layer(TestLive)("tooling repairs", (it) => {
  it.effect(
    "a die needing repair warns on its order and job, Tooling to order and the dashboard until it is repaired",
    () =>
      Effect.gen(function* () {
        const tooling = yield* RpcTest.makeClient(ToolingRpcs);
        const queues = yield* RpcTest.makeClient(QueueRpcs);
        const die = yield* tooling.createTooling({ kind: "die", number: zz("D") });
        const order = yield* orderFor("die", die.number);

        // Not flagged: nothing to warn about.
        expect(yield* tooling.listToolingRepairs({ salesOrderNo: order.orderNo })).toEqual([]);

        const flagged = yield* tooling.flagToolingRepair({ id: die.id, note: "Rule broken" });
        expect(flagged.repair).toMatchObject({
          note: "Rule broken",
          flaggedBy: "ZZ Test",
          repairedAt: null,
        });
        expect(flagged.repairs).toHaveLength(1);
        const listed = yield* tooling.listTooling({ kind: "die", needsRepair: true });
        expect(listed.map((t) => t.id)).toContain(die.id);
        const notFlagged = yield* tooling.listTooling({ kind: "die", needsRepair: false });
        expect(notFlagged.map((t) => t.id)).not.toContain(die.id);

        // The order line, before it has a job.
        const onOrder = yield* tooling.listToolingRepairs({ salesOrderNo: order.orderNo });
        expect(onOrder).toEqual([
          expect.objectContaining({
            toolingId: die.id,
            kind: "die",
            number: die.number,
            poNo: null,
            repair: expect.objectContaining({ note: "Rule broken" }),
            uses: [
              expect.objectContaining({
                salesOrderNo: order.orderNo,
                lineNo: 1,
                woNo: null,
                specNo: order.spec.specNo,
                dueOn: "2033-03-03",
              }),
            ],
          }),
        ]);
        const all = yield* tooling.listToolingRepairs({});
        expect(all.map((n) => n.toolingId)).toContain(die.id);
        expect((yield* queues.workQueues({ asOf: today })).toolingToRepair).toBeGreaterThan(0);

        // Once the line has its job, the job is what needs it.
        const woNo = yield* order.addJob;
        const [use] = (yield* tooling.listToolingRepairs({ salesOrderNo: order.orderNo }))[0]!.uses;
        expect(use).toMatchObject({ salesOrderNo: order.orderNo, lineNo: 1, woNo });
        expect(yield* tooling.listToolingRepairs({ woNo })).toHaveLength(1);
        const [board] = yield* queues.jobBoardStatus({ asOf: today, woNo });
        expect(board!.tooling).toContainEqual(
          expect.objectContaining({
            kind: "die",
            state: "repair",
            number: die.number,
            note: "Rule broken",
          }),
        );

        // Changing the note keeps the one flag.
        const renoted = yield* tooling.flagToolingRepair({ id: die.id, note: "Rule and nick" });
        expect(renoted.repair?.note).toBe("Rule and nick");
        expect(renoted.repairs).toHaveLength(1);

        // Repaired: every warning goes, the history stays.
        const repaired = yield* tooling.markToolingRepaired({
          id: die.id,
          note: "Rule replaced in-house",
        });
        expect(repaired.repair).toBeNull();
        expect(repaired.repairs).toEqual([
          expect.objectContaining({
            note: "Rule and nick",
            repairedBy: "ZZ Test",
            repairedNote: "Rule replaced in-house",
          }),
        ]);
        expect(repaired.repairs[0]!.repairedAt).toBeInstanceOf(Date);
        expect(yield* tooling.listToolingRepairs({ salesOrderNo: order.orderNo })).toEqual([]);
        expect(yield* tooling.listToolingRepairs({ woNo })).toEqual([]);
        const [after] = yield* queues.jobBoardStatus({ asOf: today, woNo });
        expect(after!.tooling.filter((t) => t.state === "repair")).toEqual([]);

        const again = yield* tooling.markToolingRepaired({ id: die.id }).pipe(Effect.flip);
        expect(again._tag).toBe("InvalidState");
      }),
  );

  it.effect("a repair PO line names the plates, and receiving it clears their flag", () =>
    Effect.gen(function* () {
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const tooling = yield* RpcTest.makeClient(ToolingRpcs);
      const supplier = yield* fixtures.supplier();
      const plate = yield* tooling.createTooling({
        kind: "plate",
        number: zz("P"),
        colours: ["Black"],
        maker: "ZZ Plate Maker",
      });
      const order = yield* orderFor("plate", plate.number);
      yield* tooling.flagToolingRepair({ id: plate.id, note: "Worn edge" });

      const po = yield* purchasing.createPurchaseOrder({
        type: "tooling",
        supplierCode: supplier as never,
        lines: [
          {
            quantity: 1,
            tooling: {
              kind: "plate",
              toolingId: plate.id,
              repair: true,
              specNos: [order.spec.specNo],
            },
          },
        ],
      });
      const line = po.lines[0]!;
      expect(line.description).toBe(`Repair print plates ${plate.number}`);
      expect(line.tooling).toMatchObject({ toolingId: plate.id, repair: true, colours: [] });

      // Changing the line without saying keeps it a repair.
      const changed = yield* purchasing.updatePurchaseOrderLine({
        id: line.id,
        tooling: { kind: "plate", toolingId: plate.id, specNos: [order.spec.specNo] },
      });
      expect(changed.tooling?.repair).toBe(true);

      const [need] = yield* tooling.listToolingRepairs({ salesOrderNo: order.orderNo });
      expect(need).toMatchObject({ poNo: po.poNo, poSentAt: null });

      // A repair asks only for the check and the condition: the plates' shelf is known.
      yield* purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: line.id, quantity: 1, tooling: { matches: true } }],
      });
      const back = yield* tooling.getTooling({ id: plate.id });
      expect(back.repair).toBeNull();
      expect(back.maker).toBe("ZZ Plate Maker");
      expect(back.colours).toEqual(["Black"]);
      expect(back.conditionNote).toBe(`Repaired on PO ${po.poNo} line 1`);
      expect(back.repairs[0]).toMatchObject({
        poNo: po.poNo,
        repairedBy: "ZZ Test",
        repairedNote: `Back from PO ${po.poNo} line 1`,
      });
      expect(yield* tooling.listToolingRepairs({ salesOrderNo: order.orderNo })).toEqual([]);
    }),
  );

  it.effect(
    "a repair must name its tool; a retired tool can't be flagged, retiring clears it",
    () =>
      Effect.gen(function* () {
        const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
        const tooling = yield* RpcTest.makeClient(ToolingRpcs);
        const supplier = yield* fixtures.supplier();
        const refused = yield* purchasing
          .createPurchaseOrder({
            type: "tooling",
            supplierCode: supplier as never,
            lines: [{ quantity: 1, tooling: { kind: "die", repair: true, number: zz("D") } }],
          })
          .pipe(Effect.flip);
        expect(refused._tag).toBe("ValidationFailed");

        const die = yield* tooling.createTooling({ kind: "die", number: zz("D") });
        yield* tooling.flagToolingRepair({ id: die.id, note: "Bent" });
        const retired = yield* tooling.retireTooling({ id: die.id, note: "Scrapped" });
        expect(retired.repair).toBeNull();
        expect(retired.repairs[0]).toMatchObject({ repairedNote: "Retired" });
        const flagRetired = yield* tooling
          .flagToolingRepair({ id: die.id, note: "Still bent" })
          .pipe(Effect.flip);
        expect(flagRetired._tag).toBe("InvalidState");
      }),
  );
});
