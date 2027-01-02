import { expect } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import {
  asRoles,
  deliveredAsShipped,
  fixtures,
  layer,
  refusedAs,
  rpc,
  sql,
  testLayer,
  zz,
} from "./support.ts";

/**
 * Despatch parity with OrderlineBOX: pallets on the despatch (PCKt004, PCKt009), a manual BOL
 * number, moving the order to the despatch's address, the delivery requirements' filters,
 * columns and actions (SOPe017) and the line-level despatch history (SOPe018).
 */

const Rows = <S extends Schema.Top>(schema: S) => Schema.decodeUnknownEffect(Schema.Array(schema));
const decodeIds = Rows(Schema.Struct({ id: Schema.Int }));
const date = (value: string) => value as IsoDate;

/** A customer with a finished part whose spec has `palletQty` per pallet and a box style. */
const customerWithPart = (
  options: { palletQty?: number; styleNo?: string; boughtIn?: boolean } = {},
) =>
  Effect.gen(function* () {
    const customerCode = yield* fixtures.customer(zz("C"));
    yield* sql`UPDATE customers SET postcode = 'V1Z 0Z0' WHERE code = ${customerCode}`;
    const { specVersionId } = yield* fixtures.spec(customerCode, {
      ...(options.boughtIn ? { boughtIn: true } : {}),
    });
    yield* sql`
      UPDATE spec_versions SET pallet_qty = ${options.palletQty ?? 0}, customer_ref = 'ZZ-REF-1'
      WHERE id = ${specVersionId}
    `;
    if (options.styleNo) {
      yield* sql`INSERT INTO flutes (code) VALUES ('ZZF') ON CONFLICT (code) DO NOTHING`;
      const [style] = yield* sql`
        INSERT INTO styles (style_no, flute_code) VALUES (${options.styleNo}, 'ZZF')
        ON CONFLICT (style_no, flute_code) DO UPDATE SET live = true
        RETURNING id
      `.pipe(Effect.flatMap(decodeIds));
      yield* sql`UPDATE spec_versions SET style_id = ${style!.id} WHERE id = ${specVersionId}`;
    }
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    return { customerCode, partId };
  }).pipe(Effect.orDie);

const salesOrder = (
  customerCode: string,
  lines: ReadonlyArray<{ partId: number; quantity: number; price?: number; dueOn?: string }>,
  deliveryAddressId: number | null = null,
) =>
  Effect.gen(function* () {
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po, delivery_address_id)
      VALUES (${orderNo}, ${customerCode}, 'PO-ZZ1', ${deliveryAddressId})
    `;
    const ids: Array<number> = [];
    for (const [index, line] of lines.entries()) {
      const [row] = yield* sql`
        INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                       price_unit_code, cost_price, due_on)
        VALUES (${orderNo}, ${index + 1}, ${line.partId}, 'sales_and_works', ${line.quantity},
                ${line.price ?? 2}, 'EAC', 0.5, ${line.dueOn ?? "2026-12-01"}::date)
        RETURNING id
      `.pipe(Effect.flatMap(decodeIds));
      ids.push(row!.id);
    }
    return { orderNo, lineIds: ids };
  }).pipe(Effect.orDie);

const deliveryAddress = (customerCode: string, number: number, name: string, postcode: string) =>
  Effect.gen(function* () {
    const [row] = yield* sql`
      INSERT INTO delivery_addresses (customer_code, number, name, address_lines, city, region,
                                      postcode)
      VALUES (${customerCode}, ${number}, ${name}, ${["1 ZZ Road"]}, 'Testville', 'BC', ${postcode})
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    return row!.id;
  }).pipe(Effect.orDie);

const pallet = (partId: number, quantity: number) =>
  Effect.gen(function* () {
    return yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity,
      unitCost: 0.4,
      reference: "test stock",
      worksOrderNo: null,
    });
  });

layer(testLayer(DespatchHandlers))("despatch parity", (it) => {
  it("records the pallet count, pallet groups and pallets per line", function* () {
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [
      { partId, quantity: 1620 },
      { partId, quantity: 500 },
    ]);
    yield* pallet(partId, 3000);

    // Groups that do not hold what ships, or do not make the count, are refused.
    yield* rpc
      .createDespatch({
        customerCode,
        palletGroups: [{ pallets: 3, quantity: 500 }],
        lines: [{ salesOrderLineId: order.lineIds[0]!, quantity: 1620 }],
      })
      .pipe(refusedAs("ValidationFailed", "hold 1500"));
    const miscounted = yield* rpc
      .createDespatch({
        customerCode,
        palletCount: 3,
        palletGroups: [
          { pallets: 3, quantity: 500 },
          { pallets: 1, quantity: 120 },
        ],
        lines: [{ salesOrderLineId: order.lineIds[0]!, quantity: 1620 }],
      })
      .pipe(Effect.flip);
    expect(miscounted.message).toContain("make 4 pallets");

    const despatch = yield* rpc.createDespatch({
      customerCode,
      palletGroups: [
        { pallets: 3, quantity: 500 },
        { pallets: 1, quantity: 120 },
      ],
      lines: [{ salesOrderLineId: order.lineIds[0]!, quantity: 1620, palletCount: 4 }],
    });
    expect(despatch.palletCount).toBe(4);
    expect(despatch.palletGroups).toEqual([
      { pallets: 3, quantity: 500 },
      { pallets: 1, quantity: 120 },
    ]);
    expect(despatch.lines[0]!.palletCount).toBe(4);
    const [summary] = yield* rpc.listDespatches({ customerCode });
    expect(summary).toMatchObject({ palletCount: 4 });

    // Without a count or groups, the lines' pallets add up; with none, it is not recorded.
    const byLine = yield* rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: order.lineIds[1]!, quantity: 200, palletCount: 2 }],
    });
    expect(byLine.palletCount).toBe(2);
    const none = yield* rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: order.lineIds[1]!, quantity: 100 }],
    });
    expect(none.palletCount).toBeNull();
    expect(none.palletGroups).toEqual([]);
    expect(none.lines[0]!.palletCount).toBeNull();
  });

  it("takes a BOL number keyed by hand, unused and below the series", function* () {
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [{ partId, quantity: 100 }]);
    yield* pallet(partId, 100);
    const manual = 100000 + Math.floor(Math.random() * 390000);

    const ahead = yield* rpc
      .createDespatch({
        customerCode,
        despatchNo: 699000,
        lines: [{ salesOrderLineId: order.lineIds[0]!, quantity: 10 }],
      })
      .pipe(Effect.flip);
    expect(ahead.message).toContain("given automatically");

    const keyed = yield* rpc.createDespatch({
      customerCode,
      despatchNo: manual,
      lines: [{ salesOrderLineId: order.lineIds[0]!, quantity: 10 }],
    });
    expect(keyed.despatchNo).toBe(manual);
    const taken = yield* rpc
      .createDespatch({
        customerCode,
        despatchNo: manual,
        lines: [{ salesOrderLineId: order.lineIds[0]!, quantity: 10 }],
      })
      .pipe(Effect.flip);
    expect(taken.message).toBe(`BOL ${manual} is already used`);
  });

  it("moves the orders to the despatch's delivery address when asked", function* () {
    const sql = yield* SqlClient.SqlClient;
    const { customerCode, partId } = yield* customerWithPart();
    const depot = yield* deliveryAddress(customerCode, 1, "ZZ Depot", "V2Z 1Z1");
    const yard = yield* deliveryAddress(customerCode, 2, "ZZ Yard", "V3Z 2Z2");
    const home = yield* salesOrder(customerCode, [
      { partId, quantity: 10 },
      { partId, quantity: 10 },
    ]);
    const toDepot = yield* salesOrder(customerCode, [{ partId, quantity: 10 }], depot);
    yield* pallet(partId, 100);

    // Without moving, lines for different addresses are still refused.
    const mixed = yield* rpc
      .createDespatch({
        customerCode,
        deliveryAddressId: yard,
        lines: [
          { salesOrderLineId: home.lineIds[0]!, quantity: 5 },
          { salesOrderLineId: toDepot.lineIds[0]!, quantity: 5 },
        ],
      })
      .pipe(Effect.flip);
    expect(mixed.message).toContain("different delivery addresses");

    const moved = yield* rpc.createDespatch({
      customerCode,
      deliveryAddressId: yard,
      moveOrdersToAddress: true,
      lines: [
        { salesOrderLineId: home.lineIds[0]!, quantity: 5 },
        { salesOrderLineId: toDepot.lineIds[0]!, quantity: 5 },
      ],
    });
    expect(moved.deliveryAddressId).toBe(yard);
    const orders = yield* sql`
        SELECT order_no AS id, delivery_address_id AS "addressId" FROM sales_orders
        WHERE order_no IN ${sql.in([home.orderNo, toDepot.orderNo])} ORDER BY order_no
      `.pipe(
      Effect.flatMap(Rows(Schema.Struct({ id: Schema.Int, addressId: Schema.NullOr(Schema.Int) }))),
    );
    expect(orders.map((o) => o.addressId)).toEqual([yard, yard]);

    const unnamed = yield* rpc
      .createDespatch({
        customerCode,
        moveOrdersToAddress: true,
        lines: [{ salesOrderLineId: home.lineIds[1]!, quantity: 5 }],
      })
      .pipe(Effect.flip);
    expect(unnamed.message).toContain("Name the delivery address");
  });

  it("filters delivery requirements by due-from date and delivery address, with their columns", function* () {
    const { customerCode, partId } = yield* customerWithPart({ palletQty: 400 });
    const depot = yield* deliveryAddress(customerCode, 1, "ZZ Depot", "V2Z 1Z1");
    const home = yield* salesOrder(customerCode, [
      { partId, quantity: 1000, price: 3, dueOn: "2026-12-05" },
    ]);
    const toDepot = yield* salesOrder(
      customerCode,
      [{ partId, quantity: 400, price: 1, dueOn: "2026-12-20" }],
      depot,
    );

    const all = yield* rpc.listDespatchableLines({
      customerCode,
      includeWithoutStock: true,
    });
    expect(all).toHaveLength(2);
    expect(all[0]).toMatchObject({
      salesOrderLineId: home.lineIds[0],
      postcode: "V1Z 0Z0",
      customerRef: "ZZ-REF-1",
      palletsRequired: 3,
      outstandingValue: 3000,
      orderNoteCount: 0,
      palletTypeCode: null,
    });
    expect(all[1]).toMatchObject({
      postcode: "V2Z 1Z1",
      palletsRequired: 1,
      outstandingValue: 400,
    });

    const later = yield* rpc.listDespatchableLines({
      customerCode,
      includeWithoutStock: true,
      dueFrom: date("2026-12-10"),
    });
    expect(later.map((l) => l.salesOrderLineId)).toEqual([toDepot.lineIds[0]]);
    const atDepot = yield* rpc.listDespatchableLines({
      customerCode,
      includeWithoutStock: true,
      deliveryAddressId: depot,
    });
    expect(atDepot.map((l) => l.salesOrderLineId)).toEqual([toDepot.lineIds[0]]);
    const atAccount = yield* rpc.listDespatchableLines({
      customerCode,
      includeWithoutStock: true,
      deliveryAddressId: null,
    });
    expect(atAccount.map((l) => l.salesOrderLineId)).toEqual([home.lineIds[0]]);

    // No value without prices, no post code without contact details.
    const floor = yield* rpc
      .listDespatchableLines({ customerCode, includeWithoutStock: true })
      .pipe(asRoles(["shopfloor"]));
    expect(floor[0]).toMatchObject({ outstandingValue: null, postcode: "" });

    // The item's pallet type, which Create BOL weighs the pallets by.
    const palletType = yield* fixtures.referenceCode("pallet_type", zz("P").slice(0, 8), {
      weightKg: 20,
    });
    yield* sql`
          UPDATE spec_versions v SET pallet_type_code = ${palletType}
          FROM parts p WHERE p.id = ${partId} AND v.id = p.spec_version_id
        `;
    const typed = yield* rpc.listDespatchableLines({
      customerCode,
      includeWithoutStock: true,
    });
    expect(typed[0]!.palletTypeCode).toBe(palletType);

    // No weight without a board: the shipper is told why the BOL has none.
    expect(typed[0]).toMatchObject({ unitWeightLb: null, noWeight: "no_board" });
  });

  it("reschedules several lines and call-offs in one go, and notes orders", function* () {
    const sql = yield* SqlClient.SqlClient;
    const { customerCode, partId } = yield* customerWithPart();
    const a = yield* salesOrder(customerCode, [{ partId, quantity: 100, dueOn: "2026-12-02" }]);
    const b = yield* salesOrder(customerCode, [
      { partId, quantity: 100, dueOn: "2026-12-03" },
      { partId, quantity: 100, dueOn: "2026-12-04" },
    ]);
    const [callOff] = yield* sql`
        INSERT INTO sales_order_call_offs (sales_order_line_id, seq, due_on, quantity)
        VALUES (${b.lineIds[1]!}, 1, '2026-12-04', 50), (${b.lineIds[1]!}, 2, '2026-12-10', 50)
        RETURNING id
      `.pipe(Effect.flatMap(decodeIds));

    const result = yield* rpc.rescheduleDeliveries({
      dueOn: date("2026-12-18"),
      targets: [
        { salesOrderLineId: a.lineIds[0]! },
        { salesOrderLineId: b.lineIds[0]!, callOffId: null },
        { salesOrderLineId: b.lineIds[1]!, callOffId: callOff!.id },
      ],
    });
    expect(result.moved).toBe(3);
    const lines = yield* sql`
        SELECT id, due_on::text AS "dueOn" FROM sales_order_lines
        WHERE id IN ${sql.in([a.lineIds[0]!, b.lineIds[0]!, b.lineIds[1]!])} ORDER BY id
      `.pipe(Effect.flatMap(Rows(Schema.Struct({ id: Schema.Int, dueOn: Schema.String }))));
    expect(lines.map((l) => l.dueOn)).toEqual(["2026-12-18", "2026-12-18", "2026-12-04"]);
    // The moved instalment is now the later one, renumbered in date order.
    const callOffs = yield* sql`
        SELECT id, seq, due_on::text AS "dueOn" FROM sales_order_call_offs
        WHERE sales_order_line_id = ${b.lineIds[1]!} ORDER BY seq
      `.pipe(
      Effect.flatMap(
        Rows(Schema.Struct({ id: Schema.Int, seq: Schema.Int, dueOn: Schema.String })),
      ),
    );
    expect(callOffs.map((c) => [c.seq, c.dueOn])).toEqual([
      [1, "2026-12-10"],
      [2, "2026-12-18"],
    ]);
    expect(callOffs[1]!.id).toBe(callOff!.id);

    // A call-off of another line, or a closed line, is refused and nothing moves.
    yield* rpc
      .rescheduleDeliveries({
        dueOn: date("2026-12-30"),
        targets: [
          { salesOrderLineId: a.lineIds[0]! },
          { salesOrderLineId: b.lineIds[0]!, callOffId: callOff!.id },
        ],
      })
      .pipe(refusedAs("ValidationFailed"));
    yield* sql`UPDATE sales_order_lines SET status = 'complete' WHERE id = ${b.lineIds[0]!}`;
    yield* rpc
      .rescheduleDeliveries({
        dueOn: date("2026-12-30"),
        targets: [{ salesOrderLineId: b.lineIds[0]! }],
      })
      .pipe(refusedAs("InvalidState"));
    const [still] = yield* sql`
        SELECT due_on::text AS "dueOn" FROM sales_order_lines WHERE id = ${a.lineIds[0]!}
      `.pipe(Effect.flatMap(Rows(Schema.Struct({ dueOn: Schema.String }))));
    expect(still!.dueOn).toBe("2026-12-18");

    // Notes: added from the list, counted on its rows.
    yield* rpc
      .addOrderNote({ orderNo: a.orderNo, note: "   " })
      .pipe(refusedAs("ValidationFailed"));
    const note = yield* rpc.addOrderNote({ orderNo: a.orderNo, note: " Call before 8 " });
    expect(note).toMatchObject({ orderNo: a.orderNo, note: "Call before 8" });
    expect(yield* rpc.listOrderNotes({ orderNo: a.orderNo })).toHaveLength(1);
    const rows = yield* rpc.listDespatchableLines({ customerCode, includeWithoutStock: true });
    expect(rows.find((r) => r.orderNo === a.orderNo)?.orderNoteCount).toBe(1);
    yield* rpc.addOrderNote({ orderNo: 1, note: "x" }).pipe(refusedAs("NotFound"));
  });

  it("lists the despatch history line by line, early, on time or late", function* () {
    const { customerCode, partId } = yield* customerWithPart({ styleNo: "ZZ0201" });
    const bought = yield* customerWithPart({ boughtIn: true });
    const order = yield* salesOrder(customerCode, [
      { partId, quantity: 100, price: 2, dueOn: "2026-12-05" },
      { partId, quantity: 100, price: 2, dueOn: "2026-12-10" },
    ]);
    yield* sql`
        UPDATE sales_orders SET currency_code = 'USD', exchange_rate = 1.25
        WHERE order_no = ${order.orderNo}
      `;
    yield* pallet(partId, 300);
    // The values of both lists say which dollars they are.
    const [toShip] = yield* rpc.listDespatchableLines({ orderNo: order.orderNo });
    expect(toShip).toMatchObject({
      outstandingValue: 200,
      currencyCode: "USD",
      exchangeRate: 1.25,
    });
    const despatch = yield* rpc.createDespatch({
      customerCode,
      despatchDate: date("2026-12-08"),
      netWeight: 300,
      lines: [
        { salesOrderLineId: order.lineIds[0]!, quantity: 100 },
        { salesOrderLineId: order.lineIds[1]!, quantity: 50 },
      ],
    });
    const onTime = yield* rpc.createDespatch({
      customerCode,
      despatchDate: date("2026-12-10"),
      lines: [{ salesOrderLineId: order.lineIds[1]!, quantity: 50 }],
    });

    yield* deliveredAsShipped(customerCode);

    const history = yield* rpc.listDespatchHistory({ customerCode, sort: "order" });
    expect(
      history.map((h) => [h.despatchNo, h.lineNo, h.timing, h.daysLate, h.value, h.weight]),
    ).toEqual([
      [despatch.despatchNo, 1, "late", 3, 200, 200],
      [despatch.despatchNo, 2, "early", -2, 100, 100],
      [onTime.despatchNo, 2, "on_time", 0, 100, null],
    ]);
    expect(history[0]).toMatchObject({
      orderNo: order.orderNo,
      customerPo: "PO-ZZ1",
      customerRef: "ZZ-REF-1",
      dueOn: "2026-12-05",
      despatchDate: "2026-12-08",
      quantity: 100,
      styleNo: "ZZ0201",
      boughtIn: false,
      currencyCode: "USD",
      exchangeRate: 1.25,
    });

    const late = yield* rpc.listDespatchHistory({ customerCode, lateOnly: true });
    expect(late.map((h) => h.lineNo)).toEqual([1]);

    // The counts over the list cover every line, however few a page holds.
    const firstPage = yield* rpc.pageDespatchHistory({ customerCode, limit: 1 });
    expect(firstPage.rows).toHaveLength(1);
    expect(firstPage.next).not.toBeNull();
    expect(yield* rpc.despatchTimingCounts({ customerCode })).toEqual({
      early: 1,
      onTime: 1,
      late: 1,
      notDelivered: 0,
      // The second line counts once, by its last load.
      share: { onTime: 1, counted: 2, carriedOver: 0, started: true },
    });
    expect(yield* rpc.despatchTimingCounts({ customerCode, lateOnly: true })).toEqual({
      early: 0,
      onTime: 0,
      late: 1,
      notDelivered: 0,
      share: null,
    });
    expect(yield* rpc.listDespatchHistory({ customerCode, styleNo: "zz0201" })).toHaveLength(3);
    expect(yield* rpc.listDespatchHistory({ customerCode, styleNo: "ZZNONE" })).toEqual([]);
    expect(yield* rpc.listDespatchHistory({ customerCode, boughtInOnly: true })).toEqual([]);
    expect(
      yield* rpc.listDespatchHistory({
        customerCode,
        from: date("2026-12-09"),
        to: date("2026-12-10"),
      }),
    ).toHaveLength(1);
    expect(yield* rpc.listDespatchHistory({ despatchNo: onTime.despatchNo })).toHaveLength(1);

    // Bought-in items only.
    const boughtOrder = yield* salesOrder(bought.customerCode, [
      { partId: bought.partId, quantity: 10 },
    ]);
    yield* pallet(bought.partId, 10);
    yield* rpc.createDespatch({
      customerCode: bought.customerCode,
      lines: [{ salesOrderLineId: boughtOrder.lineIds[0]!, quantity: 10 }],
    });
    const boughtIn = yield* rpc.listDespatchHistory({
      customerCode: bought.customerCode,
      boughtInOnly: true,
    });
    expect(boughtIn.map((h) => h.boughtIn)).toEqual([true]);

    // Cancelled despatches only on request; no values without prices.
    yield* rpc.cancelDespatch({ despatchNo: onTime.despatchNo, reason: "ZZ test" });
    expect(yield* rpc.listDespatchHistory({ customerCode })).toHaveLength(2);
    expect(yield* rpc.listDespatchHistory({ customerCode, includeCancelled: true })).toHaveLength(
      3,
    );
    const floor = yield* rpc.listDespatchHistory({ customerCode }).pipe(asRoles(["shopfloor"]));
    expect(floor.every((h) => h.value === null)).toBe(true);
  });
});
