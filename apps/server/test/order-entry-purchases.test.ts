import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { newItem } from "./records.ts";
import {
  asRoles,
  day,
  fixtures,
  insert,
  refusedAs,
  rpc,
  sql,
  suite,
  update,
  zz,
} from "./support.ts";

/**
 * What order entry buys with the order (OrderlineBOX Batch Order Entry PCKt030 and Create
 * Order PCKt001eb/ebp): the board required date, the jobs' board PO and a bought-in line's
 * supplier PO, raised in the order's own transaction.
 */

const DUE = day("2034-09-15");
const BOARD_ON = day("2034-09-01");

/** What is on order for an order line, or for its job. */
const poLines = (lineId: number) =>
  sql<{ poNo: number; quantity: number }>`
    SELECT po.po_no AS "poNo", po.type, po.supplier_code AS "supplierCode",
    po.sales_order_no AS "salesOrderNo", l.quantity::float8 AS quantity,
    l.price::float8 AS price, l.due_on::text AS "dueOn"
    FROM purchase_order_lines l JOIN purchase_orders po ON po.po_no = l.po_no
    WHERE l.sales_order_line_id = ${lineId}
    OR l.works_order_no IN (SELECT wo_no FROM works_orders WHERE sales_order_line_id = ${lineId})
  `;

/**
 * A customer with a spec on a board grade one supplier sells at $100/MSF (two out across the
 * deckle) and a bought-in spec two suppliers price.
 */
const setup = Effect.gen(function* () {
  const mill = yield* fixtures.supplier();
  const grade = `${zz("G")} ECT 32 C`;
  const materialId = yield* insert("materials", { grade, description: "Test board" });
  const supplierMaterialId = yield* fixtures.supplies(mill, materialId);
  const everyArea = { bandNo: 1, fromFt2: 0, toFt2: 9999999 };
  yield* insert("supplier_material_price_bands", {
    supplierMaterialId,
    ...everyArea,
    pricePerMsf: 100,
  });
  const made = yield* newItem({
    machines: 1,
    version: { supplierMaterialId, numberOutDeckle: 2, trimDeckle16ths: 16 },
  });
  const { customerCode } = made;
  const bought = yield* newItem({ customerCode, boughtIn: true });
  const cheap = yield* fixtures.supplier();
  const dear = yield* fixtures.supplier();
  for (const [supplierCode, price] of [
    [dear, 1.25],
    [cheap, 0.9],
  ] as const) {
    yield* insert("supplier_part_prices", { supplierCode, partId: bought.partId, price });
  }
  return { customerCode, mill, made, bought, cheap, dear };
});

const jobOf = (lineId: number) =>
  Effect.map(
    sql<{ woNo: number; boardRequiredOn: string | null }>`
      SELECT wo_no AS "woNo", board_required_on::text AS "boardRequiredOn"
      FROM works_orders WHERE sales_order_line_id = ${lineId}
    `,
    ([job]) => job!,
  );

suite("buying with the order", (it) => {
  it("raises the job's board PO and the bought-in line's PO with the order", function* () {
    const s = yield* setup;
    const order = yield* rpc.enterSalesOrder({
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
    expect((yield* jobOf(made!.id)).boardRequiredOn).toBe(BOARD_ON);
    // 1,000 boxes two up: 500 sheets, from the spec's board supplier at its band price, due
    // on the board required date.
    expect(yield* poLines(made!.id)).toMatchObject([
      {
        type: "board",
        supplierCode: s.mill,
        salesOrderNo: order.orderNo,
        quantity: 500,
        price: 100,
        dueOn: BOARD_ON,
      },
    ]);
    // The cheapest supplier on file, at its price, for everything still to buy.
    expect(yield* poLines(bought!.id)).toMatchObject([
      {
        type: "back_to_back",
        supplierCode: s.cheap,
        salesOrderNo: order.orderNo,
        quantity: 500,
        price: 0.9,
        dueOn: DUE,
      },
    ]);
  });

  it("orders a job's board at the last price paid when none is on file", function* () {
    const s = yield* setup;
    yield* sql`
      DELETE FROM supplier_material_price_bands WHERE supplier_material_id IN
        (SELECT id FROM supplier_materials WHERE supplier_code = ${s.mill})
    `;
    const enter = (customerPo: string) =>
      rpc
        .enterSalesOrder({
          customerCode: s.customerCode,
          customerPo,
          lines: [
            { specNo: s.made.specNo, quantity: 1000, price: 1.5, dueOn: DUE, orderBoard: true },
          ],
        })
        .pipe(Effect.flatMap((order) => poLines(order.lines[0]!.id)));
    // Never bought: the PO is raised with no price, which the screen says.
    const [first] = yield* enter("ZZ-LAST-1");
    expect(first).toMatchObject({ quantity: 500, price: 0 });
    yield* update("purchase_order_lines", { poNo: first!.poNo }, { price: 92 });
    const [second] = yield* enter("ZZ-LAST-2");
    expect(second).toMatchObject({ quantity: 500, price: 92 });
  });

  it("orders a second component's sheet with the order, on the same board PO", function* () {
    const s = yield* setup;
    // A second blank of 12 1/2" x 18 3/4", 3 x 2 out (no style: one piece a box).
    yield* sql`
      UPDATE spec_versions
      SET blank2_width_16ths = 200, blank2_length_16ths = 300,
      number_out_deckle2 = 3, number_out_chop2 = 2
      WHERE id = ${s.made.specVersionId}
    `;
    const order = yield* rpc.enterSalesOrder({
      customerCode: s.customerCode,
      boardRequiredOn: BOARD_ON,
      lines: [{ specNo: s.made.specNo, quantity: 1000, price: 1.5, dueOn: DUE, orderBoard: true }],
    });
    // 500 sheets for the box two up, 167 of the second blank's sheet six up, one PO.
    const board = yield* poLines(order.lines[0]!.id);
    expect(board.map((l) => l.quantity).sort((a, b) => a - b)).toEqual([167, 500]);
    expect(new Set(board.map((l) => l.poNo)).size).toBe(1);
  });

  it("buys from the supplier and at the price given; keeps the date without a PO", function* () {
    const s = yield* setup;
    const order = yield* rpc.enterSalesOrder({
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
          buy: { supplierCode: s.dear, price: 1.1 },
        },
      ],
    });
    const [made, bought] = [...order.lines].sort((a, b) => a.lineNo - b.lineNo);
    expect((yield* jobOf(made!.id)).boardRequiredOn).toBe(BOARD_ON);
    expect(yield* poLines(made!.id)).toEqual([]);
    expect(yield* poLines(bought!.id)).toMatchObject([{ supplierCode: s.dear, price: 1.1 }]);
  });

  it("refuses buying a made item, and buying without purchasing.edit", function* () {
    const s = yield* setup;
    const { customerCode } = s;
    const line = { specNo: s.made.specNo, quantity: 100, price: 1.5, dueOn: DUE };
    yield* rpc
      .enterSalesOrder({ customerCode, lines: [{ ...line, buy: {} }] })
      .pipe(refusedAs("OrderLineRefused", { line: 1 }));
    yield* rpc
      .enterSalesOrder({ customerCode, lines: [{ ...line, orderBoard: true }] })
      .pipe(asRoles(["sales"]), refusedAs("Forbidden", { permission: "purchasing.edit" }));
  });

  it("sends a job for a board decision instead of ordering its board", function* () {
    const s = yield* setup;
    const { customerCode } = s;
    const line = {
      specNo: s.made.specNo,
      quantity: 1000,
      price: 1.5,
      dueOn: DUE,
      sendForBoardDecision: true,
    };
    yield* rpc
      .enterSalesOrder({ customerCode, lines: [{ ...line, orderBoard: true }] })
      .pipe(refusedAs("OrderLineRefused", { line: 1 }));

    const order = yield* rpc.enterSalesOrder({ customerCode, lines: [line] });
    const lineId = order.lines[0]!.id;
    expect(yield* poLines(lineId)).toEqual([]);
    const { woNo } = yield* jobOf(lineId);
    const rows = yield* sql`SELECT status FROM board_decisions WHERE wo_no = ${woNo}`;
    expect(rows).toEqual([{ status: "awaiting_decision" }]);
  });

  it("sends a kit's component jobs, which are the ones that need board", function* () {
    const s = yield* setup;
    const kit = yield* fixtures.spec(s.customerCode, { status: "pending" });
    yield* rpc.setSpecComponents({
      specNo: kit.specNo,
      components: [{ componentSpecNo: s.made.specNo, qtyPerKit: 2 }],
    });
    yield* update("spec_versions", { id: kit.specVersionId }, { status: "approved" });
    const order = yield* rpc.enterSalesOrder({
      customerCode: s.customerCode,
      lines: [
        { specNo: kit.specNo, quantity: 100, price: 3, dueOn: DUE, sendForBoardDecision: true },
      ],
    });
    const { woNo: kitJob } = yield* jobOf(order.lines[0]!.id);
    const sent = yield* sql`
      SELECT w.kit_wo_no AS "kitJob" FROM board_decisions d
      JOIN works_orders w ON w.wo_no = d.wo_no
      WHERE w.wo_no = ${kitJob} OR w.kit_wo_no = ${kitJob}
    `;
    expect(sent).toEqual([{ kitJob }]);
  });
});
