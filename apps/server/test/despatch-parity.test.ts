import { expect } from "@effect/vitest";
import {
  callOff,
  deliveryAddress,
  intoStock,
  newItem,
  readyToShip,
  salesOrder,
  shipLines,
} from "./records.ts";
import {
  asRoles,
  day,
  deliveredAsShipped,
  fixtures,
  refusedAs,
  rpc,
  sql,
  suite,
  update,
  zz,
} from "./support.ts";

/**
 * Despatch parity with OrderlineBOX: pallets on the despatch (PCKt004, PCKt009), a manual BOL
 * number, moving the order to the despatch's address, the delivery requirements' filters,
 * columns and actions (SOPe017) and the line-level despatch history (SOPe018).
 */

suite("despatch parity", (it) => {
  it("records the pallet count, pallet groups and pallets per line", function* () {
    const { customerCode, lines } = yield* readyToShip([{ quantity: 1620 }, { quantity: 500 }], {
      stock: 3000,
    });
    const [first, second] = lines.map((line) => line.lineId) as [number, number];

    // Groups that do not hold what ships, or do not make the count, are refused.
    yield* shipLines(customerCode, [[first, 1620]], {
      palletGroups: [{ pallets: 3, quantity: 500 }],
    }).pipe(refusedAs("ValidationFailed", "hold 1500"));
    const palletGroups = [
      { pallets: 3, quantity: 500 },
      { pallets: 1, quantity: 120 },
    ];
    yield* shipLines(customerCode, [[first, 1620]], { palletCount: 3, palletGroups }).pipe(
      refusedAs("ValidationFailed", "make 4 pallets"),
    );

    const despatch = yield* shipLines(customerCode, [[first, 1620, { palletCount: 4 }]], {
      palletGroups,
    });
    expect(despatch).toMatchObject({
      palletCount: 4,
      palletGroups,
      lines: [{ palletCount: 4 }],
    });
    const [summary] = yield* rpc.listDespatches({ customerCode });
    expect(summary).toMatchObject({ palletCount: 4 });

    // Without a count or groups, the lines' pallets add up; with none, it is not recorded.
    const byLine = yield* shipLines(customerCode, [[second, 200, { palletCount: 2 }]]);
    expect(byLine.palletCount).toBe(2);
    expect(yield* shipLines(customerCode, [[second, 100]])).toMatchObject({
      palletCount: null,
      palletGroups: [],
      lines: [{ palletCount: null }],
    });
  });

  it("takes a BOL number keyed by hand, unused and below the series", function* () {
    const { customerCode, lineId } = yield* readyToShip([{ quantity: 100 }]);
    const keyed = (despatchNo: number) => shipLines(customerCode, [[lineId, 10]], { despatchNo });
    const manual = 100000 + Math.floor(Math.random() * 390000);

    yield* keyed(699000).pipe(refusedAs("ValidationFailed", "given automatically"));
    expect((yield* keyed(manual)).despatchNo).toBe(manual);
    yield* keyed(manual).pipe(
      refusedAs("ValidationFailed", { message: `BOL ${manual} is already used` }),
    );
  });

  it("moves the orders to the despatch's delivery address when asked", function* () {
    const { customerCode, partId } = yield* newItem();
    const depot = yield* deliveryAddress(customerCode, 1);
    const yard = yield* deliveryAddress(customerCode, 2);
    const home = yield* salesOrder(customerCode, [{ partId }, { partId }]);
    const toDepot = yield* salesOrder(customerCode, [{ partId }], { deliveryAddressId: depot });
    yield* intoStock(partId, 100);
    const both = [
      [home.lineId, 5],
      [toDepot.lineId, 5],
    ] as const;

    // Without moving, lines for different addresses are still refused.
    yield* shipLines(customerCode, both, { deliveryAddressId: yard }).pipe(
      refusedAs("ValidationFailed", "different delivery addresses"),
    );

    const moved = yield* shipLines(customerCode, both, {
      deliveryAddressId: yard,
      moveOrdersToAddress: true,
    });
    expect(moved.deliveryAddressId).toBe(yard);
    const orders = yield* sql`
      SELECT delivery_address_id AS "addressId" FROM sales_orders
      WHERE order_no IN (${home.orderNo}, ${toDepot.orderNo})
    `;
    expect(orders).toEqual([{ addressId: yard }, { addressId: yard }]);

    yield* shipLines(customerCode, [[home.lines[1]!.lineId, 5]], {
      moveOrdersToAddress: true,
    }).pipe(refusedAs("ValidationFailed", "Name the delivery address"));
  });

  it("filters delivery requirements by due-from date and delivery address, with their columns", function* () {
    const { customerCode, partId, specVersionId } = yield* newItem({
      customer: { postcode: "V1Z 0Z0" },
      version: { palletQty: 400, customerRef: "ZZ-REF-1" },
    });
    const depot = yield* deliveryAddress(customerCode, 1, { postcode: "V2Z 1Z1" });
    const home = yield* salesOrder(customerCode, [
      { partId, quantity: 1000, price: 3, dueOn: "2026-12-05" },
    ]);
    const toDepot = yield* salesOrder(
      customerCode,
      [{ partId, quantity: 400, price: 1, dueOn: "2026-12-20" }],
      { deliveryAddressId: depot },
    );

    const all = { customerCode, includeWithoutStock: true };
    expect(yield* rpc.listDespatchableLines(all)).toMatchObject([
      {
        salesOrderLineId: home.lineId,
        postcode: "V1Z 0Z0",
        customerRef: "ZZ-REF-1",
        palletsRequired: 3,
        outstandingValue: 3000,
        orderNoteCount: 0,
        palletTypeCode: null,
      },
      { postcode: "V2Z 1Z1", palletsRequired: 1, outstandingValue: 400 },
    ]);

    const atHome = [{ salesOrderLineId: home.lineId }];
    const atDepot = [{ salesOrderLineId: toDepot.lineId }];
    const later = { ...all, dueFrom: day("2026-12-10") };
    expect(yield* rpc.listDespatchableLines(later)).toMatchObject(atDepot);
    const to = (deliveryAddressId: number | null) =>
      rpc.listDespatchableLines({ ...all, deliveryAddressId });
    expect(yield* to(depot)).toMatchObject(atDepot);
    expect(yield* to(null)).toMatchObject(atHome);

    // No value without prices, no post code without contact details.
    const floor = yield* rpc.listDespatchableLines(all).pipe(asRoles(["shopfloor"]));
    expect(floor[0]).toMatchObject({ outstandingValue: null, postcode: "" });

    // The item's pallet type, which Create BOL weighs the pallets by.
    const code = zz("P").slice(0, 8);
    const palletTypeCode = yield* fixtures.referenceCode("pallet_type", code, { weightKg: 20 });
    yield* update("spec_versions", { id: specVersionId }, { palletTypeCode });
    expect((yield* rpc.listDespatchableLines(all))[0]).toMatchObject({
      palletTypeCode,
      // No weight without a board: the shipper is told why the BOL has none.
      unitWeightLb: null,
      noWeight: "no_board",
    });
  });

  it("reschedules several lines and call-offs in one go, and notes orders", function* () {
    const { customerCode, partId } = yield* newItem();
    const a = yield* salesOrder(customerCode, [{ partId, dueOn: "2026-12-02" }]);
    const b = yield* salesOrder(customerCode, [
      { partId, dueOn: "2026-12-03" },
      { partId, dueOn: "2026-12-04" },
    ]);
    const inParts = b.lines[1]!.lineId;
    const callOffId = yield* callOff(inParts, 1, "2026-12-04", 50);
    yield* callOff(inParts, 2, "2026-12-10", 50);

    const result = yield* rpc.rescheduleDeliveries({
      dueOn: day("2026-12-18"),
      targets: [
        { salesOrderLineId: a.lineId },
        { salesOrderLineId: b.lineId, callOffId: null },
        { salesOrderLineId: inParts, callOffId },
      ],
    });
    expect(result.moved).toBe(3);
    const dueDates = sql`
      SELECT due_on::text AS "dueOn" FROM sales_order_lines
      WHERE id IN (${a.lineId}, ${b.lineId}, ${inParts}) ORDER BY id
    `;
    const moved = [{ dueOn: "2026-12-18" }, { dueOn: "2026-12-18" }, { dueOn: "2026-12-04" }];
    expect(yield* dueDates).toEqual(moved);
    // The moved instalment is now the later one, renumbered in date order.
    const callOffs = yield* sql`
      SELECT id, seq, due_on::text AS "dueOn" FROM sales_order_call_offs
      WHERE sales_order_line_id = ${inParts} ORDER BY seq
    `;
    expect(callOffs).toMatchObject([
      { seq: 1, dueOn: "2026-12-10" },
      { id: callOffId, seq: 2, dueOn: "2026-12-18" },
    ]);

    // A call-off of another line, or a closed line, is refused and nothing moves.
    yield* rpc
      .rescheduleDeliveries({
        dueOn: day("2026-12-30"),
        targets: [{ salesOrderLineId: a.lineId }, { salesOrderLineId: b.lineId, callOffId }],
      })
      .pipe(refusedAs("ValidationFailed"));
    yield* update("sales_order_lines", { id: b.lineId }, { status: "complete" });
    yield* rpc
      .rescheduleDeliveries({
        dueOn: day("2026-12-30"),
        targets: [{ salesOrderLineId: b.lineId }],
      })
      .pipe(refusedAs("InvalidState"));
    expect(yield* dueDates).toEqual(moved);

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
    yield* sql`INSERT INTO flutes (code) VALUES ('ZZF') ON CONFLICT (code) DO NOTHING`;
    const [style] = yield* sql<{ id: number }>`
      INSERT INTO styles (style_no, flute_code) VALUES ('ZZ0201', 'ZZF')
      ON CONFLICT (style_no, flute_code) DO UPDATE SET live = true
      RETURNING id
    `;
    const inDollars = { currencyCode: "USD", exchangeRate: 1.25 };
    const { customerCode, orderNo, lines } = yield* readyToShip(
      [
        { quantity: 100, price: 2, dueOn: "2026-12-05" },
        { quantity: 100, price: 2, dueOn: "2026-12-10" },
      ],
      { version: { styleId: style!.id, customerRef: "ZZ-REF-1" }, order: inDollars },
    );
    const [first, second] = lines.map((line) => line.lineId) as [number, number];
    // The values of both lists say which dollars they are.
    const [toShip] = yield* rpc.listDespatchableLines({ orderNo });
    expect(toShip).toMatchObject({ outstandingValue: 200, ...inDollars });
    const despatch = yield* shipLines(
      customerCode,
      [
        [first, 100],
        [second, 50],
      ],
      { despatchDate: day("2026-12-08"), netWeight: 300 },
    );
    const onTime = yield* shipLines(customerCode, [[second, 50]], {
      despatchDate: day("2026-12-10"),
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
      orderNo,
      customerPo: "PO-ZZ1",
      customerRef: "ZZ-REF-1",
      dueOn: "2026-12-05",
      despatchDate: "2026-12-08",
      quantity: 100,
      styleNo: "ZZ0201",
      boughtIn: false,
      ...inDollars,
    });

    expect(yield* rpc.listDespatchHistory({ customerCode, lateOnly: true })).toMatchObject([
      { lineNo: 1 },
    ]);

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
    const days = { from: day("2026-12-09"), to: day("2026-12-10") };
    expect(yield* rpc.listDespatchHistory({ customerCode, ...days })).toHaveLength(1);
    expect(yield* rpc.listDespatchHistory({ despatchNo: onTime.despatchNo })).toHaveLength(1);

    // Bought-in items only.
    const bought = yield* readyToShip([{}], { boughtIn: true });
    yield* shipLines(bought.customerCode, [[bought.lineId, 10]]);
    const boughtIn = { customerCode: bought.customerCode, boughtInOnly: true };
    expect(yield* rpc.listDespatchHistory(boughtIn)).toMatchObject([{ boughtIn: true }]);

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
