import { expect, layer } from "@effect/vitest";
import { type IsoDate, KitRpcs, OrderEntryRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { KitHandlers } from "../src/kits/handlers.ts";
import { OrderEntryHandlers } from "../src/sales/handlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/**
 * What order entry buys with the order (OrderlineBOX Batch Order Entry PCKt030 and Create
 * Order PCKt001eb/ebp): the board required date, the jobs' board PO and a bought-in line's
 * supplier PO, raised in the order's own transaction.
 */

const TestLive = testLayer(Layer.mergeAll(OrderEntryHandlers, KitHandlers));

const day = (s: string) => s as IsoDate;
const DUE = day("2034-09-15");
const BOARD_ON = day("2034-09-01");

const Ids = Schema.Array(Schema.Struct({ id: Schema.Int }));
const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Ids)),
    Effect.map((r) => r[0]!.id),
    Effect.orDie,
  );

const PoLine = Schema.Struct({
  poNo: Schema.Int,
  type: Schema.String,
  supplierCode: Schema.String,
  salesOrderNo: Schema.NullOr(Schema.Int),
  quantity: Schema.Number,
  price: Schema.Number,
  dueOn: Schema.String,
});
const poLines = (where: "wo" | "line", id: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
      SELECT po.po_no AS "poNo", po.type, po.supplier_code AS "supplierCode",
             po.sales_order_no AS "salesOrderNo", l.quantity::float8 AS quantity,
             l.price::float8 AS price, l.due_on::text AS "dueOn"
      FROM purchase_order_lines l JOIN purchase_orders po ON po.po_no = l.po_no
      WHERE ${where === "wo" ? sql`l.works_order_no = ${id}` : sql`l.sales_order_line_id = ${id}`}
    `.pipe(Effect.orDie);
    return yield* Schema.decodeUnknownEffect(Schema.Array(PoLine))(rows).pipe(Effect.orDie);
  });

/**
 * A customer with a spec on a board grade one supplier sells at $100/MSF (two out across the
 * deckle) and a bought-in spec two suppliers price.
 */
const setup = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const customerCode = yield* fixtures.customer(zz("BP"), { name: "ZZ Buys with order" });
  const mill = yield* fixtures.supplier();
  const materialId = yield* firstId(sql`
    INSERT INTO materials (grade, flute_code, description)
    VALUES (${`${zz("G")} ECT 32 C`}, NULL, 'Test board') RETURNING id
  `);
  const supplierMaterialId = yield* firstId(sql`
    INSERT INTO supplier_materials (material_id, supplier_code)
    VALUES (${materialId}, ${mill}) RETURNING id
  `);
  yield* sql`
    INSERT INTO supplier_material_price_bands
      (supplier_material_id, band_no, from_ft2, to_ft2, price_per_msf)
    VALUES (${supplierMaterialId}, 1, 0, 9999999, 100)
  `.pipe(Effect.orDie);
  const machine = yield* fixtures.machine();
  const made = yield* fixtures.spec(customerCode, { machines: [machine] });
  yield* sql`
    UPDATE spec_versions
    SET supplier_material_id = ${supplierMaterialId}, number_out_deckle = 2,
        trim_deckle_16ths = 16
    WHERE id = ${made.specVersionId}
  `.pipe(Effect.orDie);
  const bought = yield* fixtures.spec(customerCode, { boughtIn: true });
  const boughtPart = yield* fixtures.finishedPart(bought.specVersionId, customerCode);
  const cheap = yield* fixtures.supplier();
  const dear = yield* fixtures.supplier();
  yield* sql`
    INSERT INTO supplier_part_prices (supplier_code, part_id, price, unit_code, supplier_ref)
    VALUES (${dear}, ${boughtPart}, 1.25, 'EAC', 'D-1'), (${cheap}, ${boughtPart}, 0.9, 'EAC', 'C-1')
  `.pipe(Effect.orDie);
  return { customerCode, mill, made, bought, cheap, dear };
});

const JobRow = Schema.Struct({ woNo: Schema.Int, boardRequiredOn: Schema.NullOr(Schema.String) });
const jobOf = (lineId: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`
      SELECT wo_no AS "woNo", board_required_on::text AS "boardRequiredOn"
      FROM works_orders WHERE sales_order_line_id = ${lineId}
    `.pipe(Effect.orDie);
    return (yield* Schema.decodeUnknownEffect(Schema.Array(JobRow))(rows).pipe(Effect.orDie))[0];
  });

layer(TestLive)("buying with the order", (it) => {
  it.effect("raises the job's board PO and the bought-in line's PO with the order", () =>
    Effect.gen(function* () {
      const entry = yield* RpcTest.makeClient(OrderEntryRpcs);
      const s = yield* setup;
      const order = yield* entry.enterSalesOrder({
        customerCode: s.customerCode,
        customerPo: "ZZ-BUY-1",
        boardRequiredOn: BOARD_ON,
        lines: [
          { specNo: s.made.specNo, quantity: 1000, price: 1.5, dueOn: DUE, orderBoard: true },
          { specNo: s.bought.specNo, quantity: 500, price: 2, dueOn: DUE, buy: {} },
        ],
      });
      const [made, bought] = [...order.lines].sort((a, b) => a.lineNo - b.lineNo);
      expect(bought?.orderType).toBe("bought_in");

      const job = yield* jobOf(made!.id);
      expect(job?.boardRequiredOn).toBe(BOARD_ON);
      // 1,000 boxes two up: 500 sheets, from the spec's board supplier at its band price, due
      // on the board required date.
      const board = yield* poLines("wo", job!.woNo);
      expect(board).toEqual([
        expect.objectContaining({
          type: "board",
          supplierCode: s.mill,
          salesOrderNo: order.orderNo,
          quantity: 500,
          price: 100,
          dueOn: BOARD_ON,
        }),
      ]);
      // The cheapest supplier on file, at its price, for everything still to buy.
      const buy = yield* poLines("line", bought!.id);
      expect(buy).toEqual([
        expect.objectContaining({
          type: "back_to_back",
          supplierCode: s.cheap,
          salesOrderNo: order.orderNo,
          quantity: 500,
          price: 0.9,
          dueOn: DUE,
        }),
      ]);
    }),
  );

  it.effect("orders a job's board at the last price paid when none is on file", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const entry = yield* RpcTest.makeClient(OrderEntryRpcs);
      const s = yield* setup;
      yield* sql`
        DELETE FROM supplier_material_price_bands WHERE supplier_material_id IN
          (SELECT id FROM supplier_materials WHERE supplier_code = ${s.mill})
      `;
      const enter = (customerPo: string) =>
        entry
          .enterSalesOrder({
            customerCode: s.customerCode,
            customerPo,
            lines: [
              { specNo: s.made.specNo, quantity: 1000, price: 1.5, dueOn: DUE, orderBoard: true },
            ],
          })
          .pipe(
            Effect.flatMap((order) => jobOf(order.lines[0]!.id)),
            Effect.flatMap((job) => poLines("wo", job!.woNo)),
          );
      // Never bought: the PO is raised with no price, which the screen says.
      const [first] = yield* enter("ZZ-LAST-1");
      expect(first).toMatchObject({ quantity: 500, price: 0 });
      yield* sql`UPDATE purchase_order_lines SET price = 92 WHERE po_no = ${first!.poNo}`;
      const [second] = yield* enter("ZZ-LAST-2");
      expect(second).toMatchObject({ quantity: 500, price: 92 });
    }),
  );

  it.effect("orders a second component's sheet with the order, on the same board PO", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const entry = yield* RpcTest.makeClient(OrderEntryRpcs);
      const s = yield* setup;
      // A second blank of 12 1/2" x 18 3/4", 3 x 2 out (no style: one piece a box).
      yield* sql`
        UPDATE spec_versions
        SET blank2_width_16ths = 200, blank2_length_16ths = 300,
            number_out_deckle2 = 3, number_out_chop2 = 2
        WHERE id = ${s.made.specVersionId}
      `.pipe(Effect.orDie);
      const order = yield* entry.enterSalesOrder({
        customerCode: s.customerCode,
        boardRequiredOn: BOARD_ON,
        lines: [
          { specNo: s.made.specNo, quantity: 1000, price: 1.5, dueOn: DUE, orderBoard: true },
        ],
      });
      const job = yield* jobOf(order.lines[0]!.id);
      // 500 sheets for the box two up, 167 of the second blank's sheet six up, one PO.
      const board = yield* poLines("wo", job!.woNo);
      expect(board.map((l) => l.quantity).sort((a, b) => a - b)).toEqual([167, 500]);
      expect(new Set(board.map((l) => l.poNo)).size).toBe(1);
    }),
  );

  it.effect("buys from the supplier and at the price given; keeps the date without a PO", () =>
    Effect.gen(function* () {
      const entry = yield* RpcTest.makeClient(OrderEntryRpcs);
      const s = yield* setup;
      const order = yield* entry.enterSalesOrder({
        customerCode: s.customerCode,
        lines: [
          {
            specNo: s.made.specNo,
            quantity: 600,
            price: 1.5,
            priceReason: "ZZ agreed",
            dueOn: DUE,
            boardRequiredOn: BOARD_ON,
          },
          {
            specNo: s.bought.specNo,
            quantity: 200,
            price: 2,
            dueOn: DUE,
            buy: { supplierCode: s.dear as never, price: 1.1 },
          },
        ],
      });
      const [made, bought] = [...order.lines].sort((a, b) => a.lineNo - b.lineNo);
      const job = yield* jobOf(made!.id);
      expect(job?.boardRequiredOn).toBe(BOARD_ON);
      expect(yield* poLines("wo", job!.woNo)).toEqual([]);
      expect((yield* poLines("line", bought!.id)).map((l) => [l.supplierCode, l.price])).toEqual([
        [s.dear, 1.1],
      ]);
    }),
  );

  it.effect("refuses buying a made item, and buying without purchasing.edit", () =>
    Effect.gen(function* () {
      const entry = yield* RpcTest.makeClient(OrderEntryRpcs);
      const s = yield* setup;
      const notBoughtIn = yield* entry
        .enterSalesOrder({
          customerCode: s.customerCode,
          lines: [{ specNo: s.made.specNo, quantity: 100, price: 1.5, dueOn: DUE, buy: {} }],
        })
        .pipe(Effect.flip);
      expect(notBoughtIn).toMatchObject({ _tag: "OrderLineRefused", line: 1 });

      const sales = yield* entry
        .enterSalesOrder({
          customerCode: s.customerCode,
          lines: [
            { specNo: s.made.specNo, quantity: 100, price: 1.5, dueOn: DUE, orderBoard: true },
          ],
        })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(sales).toMatchObject({ _tag: "Forbidden", permission: "purchasing.edit" });
    }),
  );

  it.effect("sends a job for a board decision instead of ordering its board", () =>
    Effect.gen(function* () {
      const entry = yield* RpcTest.makeClient(OrderEntryRpcs);
      const sql = yield* SqlClient.SqlClient;
      const s = yield* setup;
      const both = yield* entry
        .enterSalesOrder({
          customerCode: s.customerCode,
          lines: [
            {
              specNo: s.made.specNo,
              quantity: 100,
              price: 1.5,
              dueOn: DUE,
              orderBoard: true,
              sendForBoardDecision: true,
            },
          ],
        })
        .pipe(Effect.flip);
      expect(both).toMatchObject({ _tag: "OrderLineRefused", line: 1 });

      const order = yield* entry.enterSalesOrder({
        customerCode: s.customerCode,
        lines: [
          {
            specNo: s.made.specNo,
            quantity: 1000,
            price: 1.5,
            dueOn: DUE,
            sendForBoardDecision: true,
          },
        ],
      });
      const job = yield* jobOf(order.lines[0]!.id);
      expect(yield* poLines("wo", job!.woNo)).toEqual([]);
      const rows = yield* sql`
        SELECT status FROM board_decisions WHERE wo_no = ${job!.woNo}
      `.pipe(Effect.orDie);
      expect(rows).toEqual([{ status: "awaiting_decision" }]);
    }),
  );

  it.effect("sends a kit's component jobs, which are the ones that need board", () =>
    Effect.gen(function* () {
      const entry = yield* RpcTest.makeClient(OrderEntryRpcs);
      const kits = yield* RpcTest.makeClient(KitRpcs);
      const sql = yield* SqlClient.SqlClient;
      const s = yield* setup;
      const kit = yield* fixtures.spec(s.customerCode, { status: "pending" });
      yield* kits.setSpecComponents({
        specNo: kit.specNo,
        components: [{ componentSpecNo: s.made.specNo, qtyPerKit: 2 }],
      });
      yield* sql`
        UPDATE spec_versions SET status = 'approved' WHERE id = ${kit.specVersionId}
      `.pipe(Effect.orDie);
      const order = yield* entry.enterSalesOrder({
        customerCode: s.customerCode,
        lines: [
          { specNo: kit.specNo, quantity: 100, price: 3, dueOn: DUE, sendForBoardDecision: true },
        ],
      });
      const kitJob = yield* jobOf(order.lines[0]!.id);
      const sent = yield* sql`
        SELECT w.kit_wo_no AS "kitJob" FROM board_decisions d
        JOIN works_orders w ON w.wo_no = d.wo_no
        WHERE w.wo_no = ${kitJob!.woNo} OR w.kit_wo_no = ${kitJob!.woNo}
      `.pipe(Effect.orDie);
      expect(sent).toEqual([{ kitJob: kitJob!.woNo }]);
    }),
  );
});
