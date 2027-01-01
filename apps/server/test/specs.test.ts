import { expect, layer } from "@effect/vitest";
import type { IsoDate, SpecDetail, SpecPartition } from "@rl-one/domain";
import { SalesOrderRpcs, SpecRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { ItemNumbers } from "../src/shared/index.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { asRoles, fixtures, rolledBack, testLayer, testUser, zz } from "./support.ts";

const client = RpcTest.makeClient(SpecRpcs);

const one = <A>(rows: ReadonlyArray<A>) => rows[0]!;

/** A flute, a style of it with a two-operation standard route on a fresh machine. */
const styleWithRoute = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const machine = yield* fixtures.machine();
  const flute = zz().slice(0, 6);
  yield* sql`INSERT INTO flutes (code) VALUES (${flute})`;
  const style = one(
    yield* sql<{ id: number }>`
      INSERT INTO styles (style_no, flute_code, description) VALUES ('201', ${flute}, 'RSC')
      RETURNING id
    `,
  );
  yield* sql`
    INSERT INTO style_route_ops (style_id, seq, machine_code, setup_minutes, run_speed, operators)
    VALUES (${style.id}, 10, ${machine}, 15, 900, 1), (${style.id}, 20, ${machine}, 30, 1000, 2)
  `;
  return { styleId: style.id, machine };
}).pipe(Effect.orDie);

const deliveryAddress = (customerCode: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: number }>`
      INSERT INTO delivery_addresses (customer_code, number, name) VALUES (${customerCode}, 1, 'Dock')
      RETURNING id
    `;
    return one(rows).id;
  }).pipe(Effect.orDie);

/** An order for a spec version's part, dated `orderDate`, with one line of `status`. */
const orderFor = (
  customerCode: string,
  partId: number,
  orderDate: string,
  status: "open" | "complete" = "complete",
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [order] = yield* sql<{ orderNo: number }>`
      INSERT INTO sales_orders (order_no, customer_code, order_date, status)
      VALUES (next_number('sales_order'), ${customerCode}, ${orderDate}::date, ${status})
      RETURNING order_no AS "orderNo"
    `;
    yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     due_on, status)
      VALUES (${order!.orderNo}, 1, ${partId}, 'sales_only', 500, 2, ${orderDate}::date,
              ${status})
    `;
    return order!.orderNo;
  }).pipe(Effect.orDie);

/** A free pallet of `quantity` of a part. */
const stockOf = (partId: number, quantity: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO pallets (part_id, quantity) VALUES (${partId}, ${quantity})`;
  }).pipe(Effect.orDie);

/** Five capitals no other test has: item letters of its own (ZZ and three more). */
const zzLetters = () =>
  zz()
    .replace(/[^A-Z]/g, "")
    .padEnd(10, "Q")
    .slice(0, 5);

/** Backdates a spec's creation. */
const createdOn = (specId: number, date: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE specs SET created_at = ${date}::date WHERE id = ${specId}`;
  }).pipe(Effect.orDie);

layer(testLayer(Layer.mergeAll(SpecHandlers, SalesOrderHandlers)))("item RPCs", (it) => {
  it.effect("keeps each component's blank and scores, for a style that has the components", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const customerCode = yield* fixtures.customer();
      const { styleId } = yield* styleWithRoute;
      // A body, a lid and a pad.
      yield* sql`
        INSERT INTO style_components (style_id, component_no, description, quantity)
        VALUES (${styleId}, 1, 'Body', 1), (${styleId}, 2, 'Lid', 1), (${styleId}, 3, 'Pad', 2)
      `;
      const spec = yield* rpc.createSpec({
        customerCode,
        styleId,
        length16ths: 192,
        width16ths: 160,
        depth16ths: 128,
        blankWidth16ths: 294,
        blankLength16ths: 736,
        millScores16ths: [81, 132, 81],
        crossScores16ths: [26, 162, 194, 162, 192],
        blank2Width16ths: 224,
        blank2Length16ths: 256,
        numberOutDeckle2: 2,
        numberOutChop2: 3,
        component2MillScores16ths: [32, 160, 32],
        component2CrossScores16ths: [32, 192, 32],
      });
      expect(spec).toMatchObject({
        blank2Width16ths: 224,
        blank2Length16ths: 256,
        numberOutDeckle2: 2,
        numberOutChop2: 3,
        component2MillScores16ths: [32, 160, 32],
        component2CrossScores16ths: [32, 192, 32],
        component3MillScores16ths: [],
        component3CrossScores16ths: [],
      });
      const scored = yield* rpc.updateSpecVersion({
        specNo: spec.specNo,
        component3MillScores16ths: [8, 176, 8],
        component3CrossScores16ths: [192],
      });
      expect(scored.component3MillScores16ths).toEqual([8, 176, 8]);
      expect(scored.component2MillScores16ths).toEqual([32, 160, 32]);

      // A new version carries them.
      const raised = yield* rpc.raiseSpecVersion({ specNo: spec.specNo, versionReason: "Lid" });
      expect(raised).toMatchObject({
        versionNo: 2,
        blank2Width16ths: 224,
        numberOutChop2: 3,
        component3CrossScores16ths: [192],
      });

      // A style of one component has none of them.
      const plain = yield* rpc.createSpec({ customerCode, length16ths: 192 });
      const refused = yield* rpc
        .updateSpecVersion({ specNo: plain.specNo, blank2Width16ths: 224 })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("ValidationFailed");
      const third = yield* rpc
        .updateSpecVersion({ specNo: plain.specNo, component3MillScores16ths: [100] })
        .pipe(Effect.flip);
      expect(third._tag).toBe("ValidationFailed");
    }),
  );

  it.effect("creates a pending item with the style's route", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const customerCode = yield* fixtures.customer();
      const { styleId, machine } = yield* styleWithRoute;
      const addressId = yield* deliveryAddress(customerCode);

      const spec = yield* rpc.createSpec({
        customerCode,
        styleId,
        deliveryAddressId: addressId,
        description: "Test RSC",
        length16ths: 192,
        width16ths: 160,
        depth16ths: 128,
        colours: ["Black"],
      });
      expect(spec).toMatchObject({
        versionNo: 1,
        latestVersion: 1,
        status: "pending",
        customerCode,
        styleId,
        deliveryAddressId: addressId,
        priceUnitCode: "EAC",
        joint: "internal",
        colours: ["Black"],
      });
      // The customer's first item: its letters and 1000.
      expect(spec.specNo).toMatch(/^[A-Z]{2,5}1000$/);
      expect(spec.route.map((op) => [op.seq, op.machineCode, op.runSpeed])).toEqual([
        [10, machine, 900],
        [20, machine, 1000],
      ]);
      const [stamp] = yield* sql<{ specBy: string; versionBy: string }>`
        SELECT s.created_by AS "specBy", v.created_by AS "versionBy"
        FROM specs s JOIN spec_versions v ON v.spec_id = s.id
        WHERE s.item_no = ${spec.specNo}
      `;
      expect(stamp).toEqual({ specBy: testUser.id, versionBy: testUser.id });

      const explicit = yield* rpc.createSpec({
        customerCode,
        styleId,
        route: [{ seq: 5, machineCode: machine }],
      });
      expect(explicit.route.map((op) => op.seq)).toEqual([5]);

      const fetched = yield* rpc.getSpec({ specNo: spec.specNo });
      expect(fetched.description).toBe("Test RSC");
      const listed = yield* rpc.listSpecs({ customerCode });
      expect(listed.map((s) => s.specNo)).toEqual([explicit.specNo, spec.specNo]);
      expect(listed[1]).toMatchObject({ styleNo: "201", length16ths: 192, status: "pending" });
      const searched = yield* rpc.listSpecs({ customerCode, search: "test rsc" });
      expect(searched.map((s) => s.specNo)).toEqual([spec.specNo]);
    }),
  );

  it.effect("refuses design fields that do not fit", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const otherCustomer = yield* fixtures.customer();
      const otherAddress = yield* deliveryAddress(otherCustomer);
      const { partId } = yield* fixtures.boardPart();
      const spec = yield* fixtures.spec(customerCode, { status: "pending" });
      const ordered = yield* fixtures.spec(customerCode);
      const finished = yield* fixtures.finishedPart(ordered.specVersionId, customerCode);

      const wrongAddress = yield* rpc
        .createSpec({ customerCode, deliveryAddressId: otherAddress })
        .pipe(Effect.flip);
      expect(wrongAddress._tag).toBe("ValidationFailed");
      const notBoard = yield* rpc
        .createSpec({ customerCode, stockBoardPartId: finished })
        .pipe(Effect.flip);
      expect(notBoard._tag).toBe("ValidationFailed");
      const noStyle = yield* rpc
        .createSpec({ customerCode, styleId: 999_999_999 })
        .pipe(Effect.flip);
      expect(noStyle).toMatchObject({ _tag: "NotFound", entity: "Style" });
      const noCustomer = yield* rpc.createSpec({ customerCode: "ZZNOBODY" }).pipe(Effect.flip);
      expect(noCustomer).toMatchObject({ _tag: "NotFound", entity: "Customer" });
      const badUnit = yield* rpc
        .createSpec({ customerCode, priceUnitCode: "ZZNOPE" })
        .pipe(Effect.flip);
      expect(badUnit).toMatchObject({ _tag: "UnknownReference", field: "priceUnitCode" });

      const sm = yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const supplier = yield* fixtures.supplier();
        const { materialId } = yield* fixtures.boardPart();
        const rows = yield* sql<{ id: number }>`
          INSERT INTO supplier_materials (material_id, supplier_code) VALUES (${materialId}, ${supplier})
          RETURNING id
        `;
        return one(rows).id;
      }).pipe(Effect.orDie);
      const boarded = yield* rpc.updateSpecVersion({
        specNo: spec.specNo,
        stockBoardPartId: partId,
      });
      expect(boarded.stockBoardPartId).toBe(partId);
      const both = yield* rpc
        .updateSpecVersion({ specNo: spec.specNo, supplierMaterialId: sm })
        .pipe(Effect.flip);
      expect(both._tag).toBe("ValidationFailed");
      const switched = yield* rpc.updateSpecVersion({
        specNo: spec.specNo,
        supplierMaterialId: sm,
        stockBoardPartId: null,
      });
      expect(switched).toMatchObject({ supplierMaterialId: sm, stockBoardPartId: null });
    }),
  );

  it.effect("names the delivery address and contact, and keeps an ordered sheet whole", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const customerCode = yield* fixtures.customer();
      const addressId = yield* deliveryAddress(customerCode);
      const contactId = one(
        yield* sql<{ id: number }>`
          INSERT INTO contacts (customer_code, forename, surname)
          VALUES (${customerCode}, 'Zed', 'ZZBuyer') RETURNING id
        `.pipe(Effect.orDie),
      ).id;
      const spec = yield* fixtures.spec(customerCode, { status: "pending" });

      const before = yield* rpc.getSpec({ specNo: spec.specNo });
      expect([before.deliveryAddressName, before.contactName]).toEqual([null, null]);
      const saved = yield* rpc.updateSpecVersion({
        specNo: spec.specNo,
        deliveryAddressId: addressId,
        contactId,
        trimDeckle16ths: 8,
        trimChop16ths: 16,
        sheetDeckle16ths: 640,
        sheetChop16ths: 1056,
        sheetCustom: true,
      });
      expect(saved).toMatchObject({
        deliveryAddressId: addressId,
        deliveryAddressNumber: 1,
        deliveryAddressName: "Dock",
        contactId,
        contactName: "Zed ZZBuyer",
        trimDeckle16ths: 8,
        trimChop16ths: 16,
        sheetDeckle16ths: 640,
        sheetChop16ths: 1056,
        sheetCustom: true,
      });

      // The shop floor sees where it goes, not who the customer's buyer is.
      const shopfloor = yield* rpc.getSpec({ specNo: spec.specNo }).pipe(asRoles(["shopfloor"]));
      expect([shopfloor.deliveryAddressName, shopfloor.contactId, shopfloor.contactName]).toEqual([
        "Dock",
        contactId,
        null,
      ]);

      const half = yield* rpc
        .updateSpecVersion({ specNo: spec.specNo, sheetChop16ths: 0 })
        .pipe(Effect.flip);
      expect(half).toMatchObject({
        _tag: "ValidationFailed",
        message: "An ordered sheet has both a width and a length, or neither",
      });
      const cleared = yield* rpc.updateSpecVersion({
        specNo: spec.specNo,
        sheetDeckle16ths: 0,
        sheetChop16ths: 0,
        sheetCustom: false,
      });
      expect([cleared.sheetDeckle16ths, cleared.sheetChop16ths]).toEqual([0, 0]);
    }),
  );

  it.effect("keeps whether the blank, scores and sheet were typed over, into a new version", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode, { status: "pending" });

      // Saved before RL One kept it: neither calculated nor manual.
      const before = yield* rpc.getSpec({ specNo: spec.specNo });
      expect([before.blankManual, before.scoresManual, before.sheetManual]).toEqual([
        null,
        null,
        null,
      ]);
      const saved = yield* rpc.updateSpecVersion({
        specNo: spec.specNo,
        blankManual: true,
        scoresManual: false,
        sheetManual: false,
      });
      expect([saved.blankManual, saved.scoresManual, saved.sheetManual]).toEqual([
        true,
        false,
        false,
      ]);
      yield* rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
      const next = yield* rpc.raiseSpecVersion({ specNo: spec.specNo, versionReason: "ZZ" });
      expect([next.versionNo, next.blankManual, next.scoresManual]).toEqual([2, true, false]);
    }),
  );

  it.effect("keeps a laminated item's inner sleeve and its board, and copies them", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const { partId } = yield* fixtures.boardPart();
      const sm = yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const supplier = yield* fixtures.supplier();
        const { materialId } = yield* fixtures.boardPart();
        const rows = yield* sql<{ id: number }>`
          INSERT INTO supplier_materials (material_id, supplier_code) VALUES (${materialId}, ${supplier})
          RETURNING id
        `;
        return one(rows).id;
      }).pipe(Effect.orDie);

      // No inner board without a sleeve.
      const noSleeve = yield* rpc
        .createSpec({ customerCode, innerStockBoardPartId: partId })
        .pipe(Effect.flip);
      expect(noSleeve._tag).toBe("ValidationFailed");

      const created = yield* rpc.createSpec({
        customerCode,
        innerSleeve: true,
        innerStockBoardPartId: partId,
      });
      expect(created).toMatchObject({
        innerSleeve: true,
        innerStockBoardPartId: partId,
        innerSupplierMaterialId: null,
      });
      // Either a material or a stock sheet, not both.
      const both = yield* rpc
        .updateSpecVersion({ specNo: created.specNo, innerSupplierMaterialId: sm })
        .pipe(Effect.flip);
      expect(both._tag).toBe("ValidationFailed");
      const ordered = yield* rpc.updateSpecVersion({
        specNo: created.specNo,
        innerSupplierMaterialId: sm,
        innerStockBoardPartId: null,
      });
      expect(ordered).toMatchObject({ innerSupplierMaterialId: sm, innerStockBoardPartId: null });
      // The sleeve is the outer's size until it is given its own: both sides, or neither.
      expect(ordered).toMatchObject({
        innerBlankWidth16ths: 0,
        innerBlankLength16ths: 0,
        innerCrossScores16ths: [],
      });
      const half = yield* rpc
        .updateSpecVersion({ specNo: created.specNo, innerBlankWidth16ths: 112 })
        .pipe(Effect.flip);
      expect(half._tag).toBe("ValidationFailed");
      const sized = yield* rpc.updateSpecVersion({
        specNo: created.specNo,
        innerBlankWidth16ths: 112,
        innerBlankLength16ths: 666,
        innerCrossScores16ths: [24, 144, 176, 144, 178],
      });
      expect(sized).toMatchObject({
        innerBlankWidth16ths: 112,
        innerBlankLength16ths: 666,
        innerCrossScores16ths: [24, 144, 176, 144, 178],
      });

      // A route step can make the sleeve; the next version keeps it all.
      const m1 = yield* fixtures.machine();
      const m2 = yield* fixtures.machine();
      const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2], status: "pending" });
      yield* rpc.updateSpecVersion({
        specNo: spec.specNo,
        innerSleeve: true,
        innerSupplierMaterialId: sm,
        innerBlankWidth16ths: 112,
        innerBlankLength16ths: 640,
      });
      const routed = yield* rpc.setSpecRoute({
        specNo: spec.specNo,
        route: [
          { seq: 10, machineCode: m1, piece: "inner" },
          { seq: 20, machineCode: m2 },
        ],
      });
      expect(routed.route.map((r) => [r.machineCode, r.piece])).toEqual([
        [m1, "inner"],
        [m2, "outer"],
      ]);
      yield* rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
      const next = yield* rpc.raiseSpecVersion({ specNo: spec.specNo, versionReason: "Again" });
      expect(next).toMatchObject({
        versionNo: 2,
        innerSleeve: true,
        innerSupplierMaterialId: sm,
        innerBlankWidth16ths: 112,
        innerBlankLength16ths: 640,
      });
      expect(next.route.map((r) => r.piece)).toEqual(["inner", "outer"]);
    }),
  );

  it.effect("prices breaks from a markup or a price", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode, { status: "pending" });

      const priced = yield* rpc.setSpecQtyBreaks({
        specNo: spec.specNo,
        breaks: [
          { quantity: 500, totalCostPer1000: 1617.04, markupPct: 55 },
          { quantity: 1000, totalCostPer1000: 1376.24, priceEach: 2.13, priceFixed: true },
          { quantity: 5000, markupPct: 40 },
        ],
      });
      expect(
        priced.qtyBreaks.map((b) => [b.seq, b.quantity, b.markupPct, b.priceEach, b.priceFixed]),
      ).toEqual([
        [1, 500, 55, 2.506, false],
        [2, 1000, 54.77, 2.13, true],
        [3, 5000, 40, null, false],
      ]);

      const both = yield* rpc
        .setSpecQtyBreaks({
          specNo: spec.specNo,
          breaks: [{ quantity: 500, totalCostPer1000: 1000, markupPct: 10, priceEach: 1 }],
        })
        .pipe(Effect.flip);
      expect(both._tag).toBe("ValidationFailed");
      const descending = yield* rpc
        .setSpecQtyBreaks({
          specNo: spec.specNo,
          breaks: [{ quantity: 1000 }, { quantity: 500 }],
        })
        .pipe(Effect.flip);
      expect(descending._tag).toBe("ValidationFailed");
    }),
  );

  it.effect("hides prices and costs from roles without them", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode, { status: "pending" });
      yield* rpc.setSpecCharges({
        specNo: spec.specNo,
        charges: [{ description: "ZZ die", price: 450 }],
      });
      const view = (detail: SpecDetail) => ({
        breaks: detail.qtyBreaks.map((b) => [b.totalCostPer1000, b.markupPct, b.priceEach]),
        charges: detail.charges.map((c) => c.price),
      });

      // Shop floor see neither; sales see prices and markups, not costs; estimating see all.
      const shopfloor = yield* rpc.getSpec({ specNo: spec.specNo }).pipe(asRoles(["shopfloor"]));
      expect(view(shopfloor)).toEqual({
        breaks: [
          [null, null, null],
          [null, null, null],
        ],
        charges: [null],
      });
      const sales = yield* rpc.getSpec({ specNo: spec.specNo }).pipe(asRoles(["sales"]));
      expect(view(sales)).toEqual({
        breaks: [
          [null, 53.85, 2],
          [null, 50, 1.5],
        ],
        charges: [450],
      });
      const estimating = yield* rpc.getSpec({ specNo: spec.specNo }).pipe(asRoles(["estimating"]));
      expect(view(estimating)).toEqual({
        breaks: [
          [1300, 53.85, 2],
          [1000, 50, 1.5],
        ],
        charges: [450],
      });

      // A new price from sales keeps the cost they cannot see, and moves the markup.
      const repriced = yield* rpc
        .setSpecQtyBreaks({ specNo: spec.specNo, breaks: [{ quantity: 500, priceEach: 2.6 }] })
        .pipe(asRoles(["sales"]));
      expect(view(repriced).breaks).toEqual([[null, 100, 2.6]]);
      const after = yield* rpc.getSpec({ specNo: spec.specNo });
      expect(view(after).breaks).toEqual([[1300, 100, 2.6]]);

      const refused = yield* rpc
        .setSpecStatus({ specNo: spec.specNo, status: "approved" })
        .pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "estimating.edit" });
      const noPrices = yield* rpc
        .listCustomerPrices({ customerCode })
        .pipe(asRoles(["readonly"]), Effect.flip);
      expect(noPrices).toMatchObject({ _tag: "Forbidden", permission: "prices.view" });
    }),
  );

  it.effect("moves status only along the allowed transitions", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const lost = yield* fixtures.referenceCode("lost_reason", "ZZPRICE");
      const spec = yield* fixtures.spec(customerCode, { status: "pending" });
      const specNo = spec.specNo;

      const skip = yield* rpc.setSpecStatus({ specNo, status: "live" }).pipe(Effect.flip);
      expect(skip._tag).toBe("InvalidState");

      yield* rpc.setSpecQtyBreaks({ specNo, breaks: [{ quantity: 500 }] });
      const unpriced = yield* rpc.setSpecStatus({ specNo, status: "approved" }).pipe(Effect.flip);
      expect(unpriced._tag).toBe("ValidationFailed");

      yield* rpc.setSpecQtyBreaks({ specNo, breaks: [{ quantity: 500, priceEach: 1.25 }] });
      expect((yield* rpc.setSpecStatus({ specNo, status: "approved" })).status).toBe("approved");
      // On sale it keeps a price at every break, and at least one break.
      const clearPrice = yield* rpc
        .setSpecQtyBreaks({ specNo, breaks: [{ quantity: 500 }] })
        .pipe(Effect.flip);
      expect(clearPrice._tag).toBe("ValidationFailed");
      const noBreaks = yield* rpc.setSpecQtyBreaks({ specNo, breaks: [] }).pipe(Effect.flip);
      expect(noBreaks._tag).toBe("ValidationFailed");
      expect((yield* rpc.setSpecStatus({ specNo, status: "live" })).status).toBe("live");

      const reasonNotDead = yield* rpc
        .setSpecStatus({ specNo, status: "approved", lostReasonCode: lost })
        .pipe(Effect.flip);
      expect(reasonNotDead._tag).toBe("ValidationFailed");
      const badReason = yield* rpc
        .setSpecStatus({ specNo, status: "dead", lostReasonCode: "ZZNOPE" })
        .pipe(Effect.flip);
      expect(badReason._tag).toBe("UnknownReference");
      const dead = yield* rpc.setSpecStatus({ specNo, status: "dead", lostReasonCode: lost });
      expect(dead).toMatchObject({ status: "dead", lostReasonCode: lost });
      const revived = yield* rpc.setSpecStatus({ specNo, status: "pending" });
      expect(revived).toMatchObject({ status: "pending", lostReasonCode: null });

      const queue = yield* rpc.listSpecs({ customerCode, status: "pending" });
      expect(queue.map((s) => s.specNo)).toEqual([specNo]);
    }),
  );

  it.effect("lists stock and the blank size, and filters to specs with stock", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const stocked = yield* fixtures.spec(customerCode, { status: "unapproved" });
      const bare = yield* fixtures.spec(customerCode, { status: "unapproved" });
      const partId = yield* fixtures.finishedPart(stocked.specVersionId, customerCode);
      yield* stockOf(partId, 300);
      yield* stockOf(partId, 200);
      yield* stockOf(partId, 0);

      const all = yield* rpc.listSpecs({ customerCode });
      const row = all.find((s) => s.specNo === stocked.specNo)!;
      expect(row).toMatchObject({ stock: 500, blankWidth16ths: 293, blankLength16ths: 736 });
      expect(all.find((s) => s.specNo === bare.specNo)!.stock).toBe(0);

      const withStock = yield* rpc.listSpecs({ customerCode, stockedOnly: true });
      expect(withStock.map((s) => s.specNo)).toEqual([stocked.specNo]);
    }),
  );

  it.effect("approves prices only for users who may approve (quotes.approve)", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode, { status: "unapproved" });
      const specNo = spec.specNo;

      // Sales may set a spec's status but not approve its prices.
      const refused = yield* rpc
        .setSpecStatus({ specNo, status: "approved" })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "quotes.approve" });
      const moved = yield* rpc
        .setSpecStatus({ specNo, status: "pending" })
        .pipe(asRoles(["sales"]));
      expect(moved.status).toBe("pending");

      const approved = yield* rpc
        .setSpecStatus({ specNo, status: "approved" })
        .pipe(asRoles(["estimating"]));
      expect(approved.status).toBe("approved");
      // Pressed twice: it is approved, which is no error. Nor is stock said to have moved.
      const twice = yield* rpc
        .setSpecStatus({ specNo, status: "approved" })
        .pipe(asRoles(["estimating"]));
      expect(twice.status).toBe("approved");
      const moving = yield* rpc
        .setSpecStatus({ specNo, status: "approved", transferStock: true })
        .pipe(asRoles(["estimating"]), Effect.flip);
      expect(moving._tag).toBe("InvalidState");
    }),
  );

  it.effect("holds an item converted by AI back from approval until someone checks it", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const spec = yield* rpc.createSpec({
        customerCode,
        description: "ZZ item read by AI",
        aiConversion: {
          sourceFile: "ZZ Quotes/ZZ1 RSC 12x10x8.xlsx",
          confidence: "low",
          notes: " Board grade guessed from the 32C column ",
        },
      });
      const specNo = spec.specNo;
      expect(spec.status).toBe("pending");
      expect(spec.aiConversion).toMatchObject({
        sourceFile: "ZZ Quotes/ZZ1 RSC 12x10x8.xlsx",
        confidence: "low",
        notes: "Board grade guessed from the 32C column",
        reviewedAt: null,
        reviewedByName: null,
      });
      // Its notes can quote prices read from the file.
      const shopfloor = yield* rpc.getSpec({ specNo }).pipe(asRoles(["shopfloor"]));
      expect(shopfloor.aiConversion).toMatchObject({ sourceFile: spec.aiConversion?.sourceFile });
      expect(shopfloor.aiConversion?.notes).toBe("");

      yield* rpc.setSpecQtyBreaks({ specNo, breaks: [{ quantity: 500, priceEach: 1.25 }] });
      const refused = yield* rpc.setSpecStatus({ specNo, status: "approved" }).pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState" });
      expect(refused.message).toContain("converted by AI");

      // A copy of an item nobody has checked is no more checked.
      const copy = yield* rpc.cloneSpec({ specNo });
      expect(copy.aiConversion).toMatchObject({ sourceFile: "ZZ Quotes/ZZ1 RSC 12x10x8.xlsx" });
      expect(copy.aiConversion?.reviewedAt).toBeNull();

      const waiting = yield* rpc.pageSpecs({ customerCode, aiUnreviewed: true });
      expect(waiting.rows.map((r) => r.specNo).sort()).toEqual([specNo, copy.specNo].sort());
      expect(waiting.rows.every((r) => r.aiUnreviewed)).toBe(true);

      // Until its original quote is attached, it is on the list to attach by hand.
      const noQuote = () =>
        rpc
          .pageSpecs({ customerCode, noOriginalQuote: true })
          .pipe(Effect.map((p) => p.rows.map((r) => r.specNo).sort()));
      expect(yield* noQuote()).toEqual([specNo, copy.specNo].sort());
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO attachments (spec_id, file_name, content_type, size_bytes, content,
                                 original_quote, source_path)
        SELECT id, 'ZZ1 RSC 12x10x8.xlsx', 'application/vnd.ms-excel', 4, ${new Uint8Array([1, 2, 3, 4])},
               true, 'ZZ Quotes/ZZ1 RSC 12x10x8.xlsx'
        FROM specs WHERE item_no = ${specNo}`;
      expect(yield* noQuote()).toEqual([copy.specNo]);

      const forbidden = yield* rpc
        .markSpecAiReviewed({ specNo })
        .pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(forbidden).toMatchObject({ _tag: "Forbidden", permission: "estimating.edit" });
      const checked = yield* rpc.markSpecAiReviewed({ specNo });
      expect(checked.aiConversion?.reviewedAt).toBeInstanceOf(Date);
      expect(checked.aiConversion?.sourceFile).toBe("ZZ Quotes/ZZ1 RSC 12x10x8.xlsx");
      const [event] = yield* rpc.listSpecEvents({ specNo });
      expect(event).toMatchObject({
        kind: "ai_reviewed",
        note: "Checked against ZZ Quotes/ZZ1 RSC 12x10x8.xlsx",
        byName: testUser.name,
      });
      const twice = yield* rpc.markSpecAiReviewed({ specNo }).pipe(Effect.flip);
      expect(twice).toMatchObject({ _tag: "InvalidState" });

      const approved = yield* rpc.setSpecStatus({ specNo, status: "approved" });
      expect(approved.status).toBe("approved");
      const left = yield* rpc.pageSpecs({ customerCode, aiUnreviewed: true });
      expect(left.rows.map((r) => r.specNo)).toEqual([copy.specNo]);
      // A copy of a checked item copies clean.
      expect((yield* rpc.cloneSpec({ specNo })).aiConversion).toBeNull();

      // An item a person made has nothing to check.
      const made = yield* fixtures.spec(customerCode);
      expect((yield* rpc.getSpec({ specNo: made.specNo })).aiConversion).toBeNull();
      const nothing = yield* rpc.markSpecAiReviewed({ specNo: made.specNo }).pipe(Effect.flip);
      expect(nothing).toMatchObject({ _tag: "InvalidState" });
    }),
  );

  it.effect("keeps a potential value on the item, across versions", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode, { status: "approved" });
      expect((yield* rpc.getSpec({ specNo: spec.specNo })).potentialValue).toBeNull();

      const set = yield* rpc.setSpecPotentialValue({ specNo: spec.specNo, potentialValue: 48000 });
      expect(set.potentialValue).toBe(48000);
      const raised = yield* rpc.raiseSpecVersion({ specNo: spec.specNo, versionReason: "ZZ" });
      expect(raised.potentialValue).toBe(48000);
      const [listed] = yield* rpc.listSpecs({ customerCode });
      expect(listed?.potentialValue).toBe(48000);

      // Reps keep their own accounts' potential up to date.
      const cleared = yield* rpc
        .setSpecPotentialValue({ specNo: spec.specNo, potentialValue: null })
        .pipe(asRoles(["sales"]));
      expect(cleared.potentialValue).toBeNull();
      const missing = yield* rpc
        .setSpecPotentialValue({ specNo: "ZZNONE1", potentialValue: 1 })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );

  it.effect("raises a version with its breaks, route and charges", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const machine = yield* fixtures.machine();
      const spec = yield* fixtures.spec(customerCode, { machines: [machine], status: "pending" });
      yield* rpc.setSpecCharges({
        specNo: spec.specNo,
        charges: [
          { description: "Steel die", price: 450 },
          { description: "Packing", unitCode: "EAC", price: 0.05 },
        ],
      });
      yield* rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });

      const raised = yield* rpc.raiseSpecVersion({
        specNo: spec.specNo,
        versionReason: "Board change",
      });
      expect(raised).toMatchObject({
        versionNo: 2,
        latestVersion: 2,
        status: "pending",
        versionReason: "Board change",
        description: "Test RSC",
        blankWidth16ths: 293,
      });
      expect(raised.qtyBreaks.map((b) => [b.quantity, b.priceEach])).toEqual([
        [500, 2],
        [1000, 1.5],
      ]);
      expect(raised.route.map((op) => op.machineCode)).toEqual([machine]);
      expect(raised.charges.map((c) => [c.description, c.unitCode, c.price])).toEqual([
        ["Steel die", "LOT", 450],
        ["Packing", "EAC", 0.05],
      ]);
      expect(raised.versions.map((v) => [v.versionNo, v.status])).toEqual([
        [1, "approved"],
        [2, "pending"],
      ]);

      const old = yield* rpc.getSpec({ specNo: spec.specNo, versionNo: 1 });
      expect(old).toMatchObject({ versionNo: 1, latestVersion: 2, status: "approved" });
      const editOld = yield* rpc
        .updateSpecVersion({ specNo: spec.specNo, versionNo: 1, description: "x" })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(editOld._tag).toBe("InvalidState");

      const rerouted = yield* rpc.setSpecRoute({
        specNo: spec.specNo,
        route: [{ seq: 10, machineCode: machine, setupMinutes: 5 }],
      });
      expect(rerouted.route.map((op) => [op.seq, op.setupMinutes, op.operators])).toEqual([
        [10, 5, 2],
      ]);
      const badCharge = yield* rpc
        .setSpecCharges({
          specNo: spec.specNo,
          charges: [{ description: "x", unitCode: "ZZQ", price: 1 }],
        })
        .pipe(Effect.flip);
      expect(badCharge._tag).toBe("UnknownReference");
      const missing = yield* rpc.getSpec({ specNo: spec.specNo, versionNo: 9 }).pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );

  it.effect("freezes an approved or ordered version for staff who may not change prices", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const approved = yield* fixtures.spec(customerCode);

      // Approved but never ordered: back to unapproved, rework, approve again.
      const frozen = yield* rpc
        .updateSpecVersion({ specNo: approved.specNo, description: "Changed" })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(frozen).toMatchObject({ _tag: "InvalidState" });
      yield* rpc.setSpecStatus({ specNo: approved.specNo, status: "unapproved" });
      const reworked = yield* rpc.updateSpecVersion({
        specNo: approved.specNo,
        description: "Changed",
      });
      expect(reworked.description).toBe("Changed");

      // Ordered: every design edit and every way back to editable is refused.
      const ordered = yield* fixtures.spec(customerCode, { status: "pending" });
      yield* fixtures.finishedPart(ordered.specVersionId, customerCode);
      const edits = [
        rpc.updateSpecVersion({ specNo: ordered.specNo, description: "x" }),
        rpc.setSpecRoute({ specNo: ordered.specNo, route: [] }),
        rpc.setSpecStatus({ specNo: ordered.specNo, status: "unapproved" }),
      ];
      for (const edit of edits) {
        const error = yield* edit.pipe(asRoles(["sales"]), Effect.flip);
        expect(error._tag).toBe("InvalidState");
      }
      const next = yield* rpc.raiseSpecVersion({
        specNo: ordered.specNo,
        versionReason: "New print",
      });
      const edited = yield* rpc.updateSpecVersion({ specNo: ordered.specNo, description: "y" });
      expect([edited.versionNo, edited.description]).toEqual([next.versionNo, "y"]);
    }),
  );

  it.effect("changes an approved or ordered version's prices in place, with prices.edit", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const customerCode = yield* fixtures.customer();
      // 500 at 2.00 and 1,000 at 1.50, approved and ordered.
      const { specNo, specVersionId } = yield* fixtures.spec(customerCode);
      yield* fixtures.finishedPart(specVersionId, customerCode);
      const breaks = [
        { quantity: 500, priceEach: 2.25 },
        { quantity: 1000, priceEach: 1.5 },
      ];
      const charges = [{ description: "ZZ plates", price: 80 }];

      // Sales edit items but not prices: an approved price is not theirs to change.
      for (const edit of [
        rpc.setSpecQtyBreaks({ specNo, breaks }),
        rpc.setSpecCharges({ specNo, charges }),
      ]) {
        const refused = yield* edit.pipe(asRoles(["sales"]), Effect.flip);
        expect(refused._tag).toBe("InvalidState");
      }

      const priced = yield* rpc.setSpecQtyBreaks({ specNo, breaks }).pipe(asRoles(["estimating"]));
      expect(priced).toMatchObject({ versionNo: 1, status: "approved" });
      expect(priced.qtyBreaks.map((b) => [b.quantity, b.priceEach])).toEqual([
        [500, 2.25],
        [1000, 1.5],
      ]);
      const charged = yield* rpc.setSpecCharges({ specNo, charges });
      expect(charged.charges.map((c) => [c.description, c.price])).toEqual([["ZZ plates", 80]]);

      // History has the old price beside the new.
      const history = yield* sql<{ price: unknown }>`
        SELECT changes -> 'price_each' AS price FROM change_history
        WHERE table_name = 'spec_qty_breaks' AND action = 'update'
          AND record_id = ${`${specVersionId}/1`}
      `;
      expect(history.map((h) => h.price)).toEqual([[2, 2.25]]);

      // The version on sale can be repriced while a newer one is being worked on.
      yield* rpc.raiseSpecVersion({ specNo, versionReason: "ZZ new print" });
      yield* rpc.setSpecQtyBreaks({
        specNo,
        versionNo: 1,
        breaks: [{ quantity: 500, priceEach: 3 }],
      });
      const price = (versionNo: number) =>
        rpc
          .getSpec({ specNo, versionNo })
          .pipe(Effect.map((spec) => spec.qtyBreaks.map((b) => b.priceEach)));
      expect(yield* price(1)).toEqual([3]);
      expect(yield* price(2)).toEqual([2.25, 1.5]);

      const archived = yield* fixtures.spec(customerCode);
      yield* rpc.archiveSpec({ specNo: archived.specNo, archived: true });
      const refused = yield* rpc
        .setSpecQtyBreaks({ specNo: archived.specNo, breaks })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState", message: "The item is archived" });
    }),
  );

  it.effect("refuses a save over a part someone else changed, and only that part", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const { specNo } = yield* rpc.createSpec({ customerCode: yield* fixtures.customer() });
      yield* rpc.setSpecQtyBreaks({ specNo, breaks: [{ quantity: 500, priceEach: 1 }] });
      const opened = yield* rpc.getSpec({ specNo });
      const { machine } = yield* styleWithRoute;

      // A colleague saves each part, and this screen then saves what it had open.
      const breaks = [
        { quantity: 500, priceEach: 1 },
        { quantity: 1000, priceEach: 0.9 },
      ];
      const route = [{ seq: 10, machineCode: machine }];
      const charges = [{ description: "ZZ plates", price: 50 }];
      yield* rpc.setSpecQtyBreaks({ specNo, seen: opened.revisions.breaks, breaks });
      // The breaks changed, not the design: this one still saves.
      yield* rpc.updateSpecVersion({ specNo, seen: opened.revisions.design, length16ths: 224 });
      yield* rpc.setSpecRoute({ specNo, seen: opened.revisions.route, route });
      yield* rpc.setSpecCharges({ specNo, seen: opened.revisions.charges, charges });

      const stale = [
        yield* rpc
          .setSpecQtyBreaks({ specNo, seen: opened.revisions.breaks, breaks: [] })
          .pipe(Effect.flip),
        yield* rpc
          .updateSpecVersion({ specNo, seen: opened.revisions.design, length16ths: 192 })
          .pipe(Effect.flip),
        yield* rpc
          .setSpecRoute({ specNo, seen: opened.revisions.route, route: [] })
          .pipe(Effect.flip),
        yield* rpc
          .setSpecCharges({ specNo, seen: opened.revisions.charges, charges: [] })
          .pipe(Effect.flip),
      ];
      expect(stale.map((e) => e._tag)).toEqual(Array(4).fill("InvalidState"));
      expect(String(stale[0]?.message)).toContain("Someone changed the price breaks");
      const now = yield* rpc.getSpec({ specNo });
      expect(now).toMatchObject({ length16ths: 224 });
      expect(now.qtyBreaks.map((b) => b.quantity)).toEqual([500, 1000]);
      expect([now.route.length, now.charges.length]).toEqual([1, 1]);

      // Opened again, it saves.
      const saved = yield* rpc.setSpecCharges({ specNo, seen: now.revisions.charges, charges: [] });
      expect(saved.charges).toEqual([]);
    }),
  );

  it.effect("keeps a description once an item has one", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const { specNo } = yield* rpc.createSpec({ customerCode });
      // An item from an old file may have none: its other fields still save.
      yield* rpc.updateSpecVersion({ specNo, description: "", palletQty: 100 });
      yield* rpc.updateSpecVersion({ specNo, description: "ZZ carton" });
      const emptied = yield* rpc.updateSpecVersion({ specNo, description: " " }).pipe(Effect.flip);
      expect(emptied).toMatchObject({
        _tag: "ValidationFailed",
        message: "Describe the product",
      });
    }),
  );

  it.effect("searches for % and _ as typed", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const mark = zz();
      const plain = yield* rpc.createSpec({ customerCode, description: `${mark} plain` });
      const marked = yield* rpc.createSpec({
        customerCode,
        description: `${mark} 100% recycled`,
        customerRef: "ZZ_1",
        dieCut: true,
        dieRef: `ZZD-${mark}`,
      });
      const found = (search: string) =>
        rpc
          .pageSpecs({ customerCode, search, limit: 50 })
          .pipe(Effect.map((page) => page.rows.map((r) => r.specNo)));
      expect(yield* found("%")).toEqual([marked.specNo]);
      expect(yield* found("Z_1")).toEqual([marked.specNo]);
      // An item is asked for by its die number too.
      expect(yield* found(`zzd-${mark}`)).toEqual([marked.specNo]);
      expect(yield* found(mark)).toEqual(
        expect.arrayContaining([plain.specNo, marked.specNo] as Array<string>),
      );
    }),
  );

  it.effect("asks for no sample of an archived item", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const { specNo } = yield* rpc.createSpec({ customerCode: yield* fixtures.customer() });
      yield* rpc.archiveSpec({ specNo, archived: true });
      const refused = yield* rpc.createSpecSample({ specNo }).pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState" });
      expect(refused.message).toContain("archived");
      yield* rpc.archiveSpec({ specNo, archived: false });
      expect((yield* rpc.createSpecSample({ specNo })).sampleNo).toBe(1);
    }),
  );

  it.effect("clones an item for another customer", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const otherCustomer = yield* fixtures.customer();
      const addressId = yield* deliveryAddress(customerCode);
      const spec = yield* fixtures.spec(customerCode, { status: "pending" });
      yield* rpc.updateSpecVersion({ specNo: spec.specNo, deliveryAddressId: addressId });

      const sameCustomer = yield* rpc.cloneSpec({ specNo: spec.specNo });
      expect(sameCustomer).toMatchObject({
        customerCode,
        versionNo: 1,
        status: "pending",
        deliveryAddressId: addressId,
      });
      expect(sameCustomer.specNo).not.toBe(spec.specNo);

      const cloned = yield* rpc.cloneSpec({ specNo: spec.specNo, customerCode: otherCustomer });
      expect(cloned).toMatchObject({
        customerCode: otherCustomer,
        deliveryAddressId: null,
        description: "Test RSC",
      });
      expect(cloned.qtyBreaks).toHaveLength(2);
    }),
  );

  it.effect("leaves everything that is the first customer's off a copy for another", () =>
    rolledBack(
      Effect.gen(function* () {
        const rpc = yield* client;
        const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
        const sql = yield* SqlClient.SqlClient;
        const customerCode = yield* fixtures.customer();
        const otherCustomer = yield* fixtures.customer();
        const addressId = yield* deliveryAddress(customerCode);
        const [contact] = yield* sql<{ id: number }>`
        INSERT INTO contacts (customer_code, surname) VALUES (${customerCode}, 'ZZ Buyer')
        RETURNING id
      `;
        const spec = yield* fixtures.spec(customerCode, { status: "pending" });
        const theirs = {
          customerRef: "ZZ-THEIR-REF",
          altRef: "ZZ-THEIR-ALT",
          deliveryAddressId: addressId,
          contactId: contact!.id,
          printRef: "ZZ-PLATE-1",
          specialRequirements: "ZZ their label on every pallet",
          internalNotes: "ZZ agreed with their buyer",
          externalNotes: "ZZ as on your PO",
          palletQtyFixed: true,
          labelsPerPallet: 2,
          maxPalletHeight16ths: 768,
        };
        /** What the box is and how it is made, which a copy is made for. */
        const kept = {
          description: "ZZ shipper",
          printed: true,
          colours: ["ZZ Blue"],
          jobNotes: "ZZ crease twice",
          palletQty: 400,
          straps: 4,
        };
        yield* rpc.updateSpecVersion({ specNo: spec.specNo, ...theirs, ...kept });
        yield* rpc.setSpecQtyBreaks({
          specNo: spec.specNo,
          breaks: [{ quantity: 500, priceEach: 2, priceFixed: true, minOrderValue: 300 }],
        });
        yield* sql`UPDATE spec_versions SET pallet_price = 99 WHERE id = ${spec.specVersionId}`;
        yield* sql`
        INSERT INTO spec_costings (spec_version_id, quote_type, inputs)
        VALUES (${spec.specVersionId}, 'slotted', '{"toolingPaidOn": 10001}'::jsonb)
        ON CONFLICT (spec_version_id) DO UPDATE SET inputs = excluded.inputs
      `;

        // For the same customer, all of it is still theirs.
        const same = yield* rpc.cloneSpec({ specNo: spec.specNo });
        expect(same).toMatchObject({ ...theirs, ...kept, palletPrice: 99 });
        expect(same.qtyBreaks[0]).toMatchObject({ priceFixed: true, minOrderValue: 300 });

        const copy = yield* rpc.cloneSpec({ specNo: spec.specNo, customerCode: otherCustomer });
        expect(copy).toMatchObject({
          ...kept,
          customerRef: "",
          altRef: "",
          deliveryAddressId: null,
          contactId: null,
          printRef: "",
          specialRequirements: "",
          internalNotes: "",
          externalNotes: "",
          palletQtyFixed: false,
          labelsPerPallet: 0,
          maxPalletHeight16ths: 0,
        });
        expect(copy.palletPrice).not.toBe(99);
        expect(copy.qtyBreaks[0]).toMatchObject({
          quantity: 500,
          priceEach: 2,
          priceFixed: false,
          minOrderValue: null,
        });
        const [costing] = yield* sql<{ inputs: unknown }>`
        SELECT c.inputs FROM spec_costings c JOIN spec_versions v ON v.id = c.spec_version_id
        JOIN specs s ON s.id = v.spec_id WHERE s.item_no = ${copy.specNo}
      `;
        expect(costing?.inputs).toEqual({});

        // Ordered, the other customer's acknowledgement names nothing of the first one's.
        yield* rpc.setSpecStatus({ specNo: copy.specNo, status: "approved" });
        const { order } = yield* orders.createOrderFromSpec({
          specNo: copy.specNo,
          quantity: 500,
          dueOn: "2033-03-04" as IsoDate,
        });
        const ack = yield* orders.getOrderAcknowledgement({ orderNo: order.orderNo });
        expect(ack.lines[0]).toMatchObject({ customerRef: "" });
        expect(JSON.stringify(ack)).not.toMatch(/ZZ-THEIR|ZZ-PLATE|their|your PO/);
      }),
    ),
  );

  it.effect("records a copy in both items' history", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const otherCustomer = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode, { status: "live" });
      const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
      yield* stockOf(partId, 100);

      const copy = yield* rpc.cloneSpec({ specNo: spec.specNo, customerCode: otherCustomer });
      expect(copy).toMatchObject({ customerCode: otherCustomer, status: "pending" });
      const [from] = yield* rpc.listSpecEvents({ specNo: copy.specNo });
      expect(from).toMatchObject({
        kind: "copied_from",
        otherSpecNo: spec.specNo,
        note: `From ${spec.specNo}`,
        byName: testUser.name,
      });
      const [to] = yield* rpc.listSpecEvents({ specNo: spec.specNo });
      expect(to).toMatchObject({ kind: "copied_to", otherSpecNo: copy.specNo });
      // Stock and prices stay with the original: the copy has never been ordered.
      const holds = yield* rpc.archiveSpec({ specNo: copy.specNo, archived: true });
      expect(holds.archived).toBe(true);
    }),
  );

  it.effect("moves an item to another customer with its parts", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const customerCode = yield* fixtures.customer();
      const otherCustomer = yield* fixtures.customer();
      const addressId = yield* deliveryAddress(customerCode);
      const spec = yield* fixtures.spec(customerCode);
      yield* sql`UPDATE spec_versions SET delivery_address_id = ${addressId}
                 WHERE id = ${spec.specVersionId}`;
      const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
      yield* orderFor(customerCode, partId, "2026-01-10");
      const [price] = yield* sql<{ id: number }>`
        INSERT INTO customer_prices (customer_code, part_id) VALUES (${customerCode}, ${partId})
        RETURNING id
      `;

      const same = yield* rpc.moveSpec({ specNo: spec.specNo, customerCode }).pipe(Effect.flip);
      expect(same._tag).toBe("ValidationFailed");
      const unknown = yield* rpc
        .moveSpec({ specNo: spec.specNo, customerCode: zz("X") })
        .pipe(Effect.flip);
      expect(unknown._tag).toBe("NotFound");

      const moved = yield* rpc.moveSpec({
        specNo: spec.specNo,
        customerCode: otherCustomer,
        reason: "Account merged",
      });
      expect(moved).toMatchObject({ customerCode: otherCustomer, deliveryAddressId: null });
      const [part] = yield* sql<{ customerCode: string }>`
        SELECT customer_code AS "customerCode" FROM parts WHERE id = ${partId}
      `;
      expect(part!.customerCode).toBe(otherCustomer);
      const [list] = yield* sql<{ live: boolean }>`
        SELECT live FROM customer_prices WHERE id = ${price!.id}
      `;
      expect(list!.live).toBe(false);
      const [event] = yield* rpc.listSpecEvents({ specNo: spec.specNo });
      expect(event).toMatchObject({
        kind: "moved",
        fromCustomerCode: customerCode,
        toCustomerCode: otherCustomer,
        note: "Account merged",
      });
      expect(yield* rpc.listSpecs({ customerCode: otherCustomer })).toHaveLength(1);
      expect(yield* rpc.listSpecs({ customerCode })).toHaveLength(0);
    }),
  );

  it.effect("renumbers an item and everything that names it", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      // The customer's letters change from ZZ…A to new ones; its count is past 1001.
      const letters = zzLetters();
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode);
      yield* sql`UPDATE spec_versions SET customer_ref = 'ZZ tray pad' WHERE id = ${spec.specVersionId}`;
      const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
      yield* stockOf(partId, 250);
      yield* orderFor(customerCode, partId, "2026-01-10", "open");
      yield* sql`
        INSERT INTO comments (record_kind, record_key, author_id, body)
        VALUES ('spec', ${spec.specNo}, ${testUser.id}, 'ZZ note')
      `;
      yield* sql`
        INSERT INTO record_watches (user_id, record_kind, record_key, watching)
        VALUES (${testUser.id}, 'spec', ${spec.specNo}, true)
      `;
      const newNo = `${letters}1000`;

      const forbidden = yield* rpc
        .renumberSpec({ specNo: spec.specNo, newSpecNo: newNo })
        .pipe(asRoles(["estimating"]), Effect.flip);
      expect(forbidden).toMatchObject({ _tag: "Forbidden", permission: "setup.edit" });
      const same = yield* rpc
        .renumberSpec({ specNo: spec.specNo, newSpecNo: spec.specNo })
        .pipe(Effect.flip);
      expect(same._tag).toBe("ValidationFailed");

      // Open orders and stock don't stop it: they name the item's part by id.
      const renumbered = yield* rpc.renumberSpec({
        specNo: spec.specNo,
        newSpecNo: newNo,
        reason: "ZZ letters changed",
      });
      expect(renumbered).toMatchObject({ specNo: newNo, formerItemNos: [spec.specNo] });
      const [part] = yield* sql<{ partNo: string; stock: number }>`
        SELECT part_no AS "partNo",
               (SELECT sum(quantity)::int FROM pallets WHERE part_id = p.id) AS stock
        FROM parts p WHERE id = ${partId}
      `;
      expect(part).toEqual({ partNo: newNo, stock: 250 });
      const [keys] = yield* sql<{ comments: number; watches: number }>`
        SELECT (SELECT count(*)::int FROM comments
                WHERE record_kind = 'spec' AND record_key = ${newNo}) AS comments,
               (SELECT count(*)::int FROM record_watches
                WHERE record_kind = 'spec' AND record_key = ${newNo}) AS watches
      `;
      expect(keys).toEqual({ comments: 1, watches: 1 });
      const [event] = yield* rpc.listSpecEvents({ specNo: newNo });
      expect(event).toMatchObject({
        kind: "renumbered",
        fromItemNo: spec.specNo,
        toItemNo: newNo,
        note: "ZZ letters changed",
        byName: testUser.name,
      });

      // The old number still opens the item, and search finds it by either.
      expect((yield* rpc.getSpec({ specNo: spec.specNo })).specNo).toBe(newNo);
      const [doc] = yield* sql<{ subtitle: string; findsOld: boolean }>`
        SELECT subtitle, haystack LIKE search_text(${`%${spec.specNo}%`}) AS "findsOld"
        FROM search_documents WHERE kind = 'spec' AND key = ${newNo}
      `;
      expect(doc).toEqual({
        subtitle: `Test Customer · ZZ tray pad · was ${spec.specNo}`,
        findsOld: true,
      });

      // Sent again after a lost answer: nothing more happens.
      const again = yield* rpc.renumberSpec({ specNo: spec.specNo, newSpecNo: newNo });
      expect(again.specNo).toBe(newNo);
      expect(yield* rpc.listSpecEvents({ specNo: newNo })).toHaveLength(1);

      // A number another item has, or had, is not free; nor are another customer's letters.
      const other = yield* fixtures.spec(customerCode);
      const taken = yield* rpc
        .renumberSpec({ specNo: other.specNo, newSpecNo: newNo })
        .pipe(Effect.flip);
      expect(taken).toMatchObject({ _tag: "ValidationFailed" });
      const had = yield* rpc
        .renumberSpec({ specNo: other.specNo, newSpecNo: spec.specNo })
        .pipe(Effect.flip);
      expect(had).toMatchObject({ _tag: "ValidationFailed" });
      expect(had.message).toContain("had");
      const otherLetters = zzLetters();
      yield* sql`
        INSERT INTO customers (code, name, item_prefix)
        VALUES (${zz("C")}, 'ZZ Other', ${otherLetters})
      `;
      const theirs = yield* rpc
        .renumberSpec({ specNo: other.specNo, newSpecNo: `${otherLetters}1000` })
        .pipe(Effect.flip);
      expect(theirs).toMatchObject({ _tag: "ItemPrefixTaken", itemPrefix: otherLetters });

      // With the customer's letters changed, its next new item carries on from its count and
      // steps past a number already taken.
      yield* sql`
        UPDATE customers SET item_prefix = ${letters}, next_item_no = 1000
        WHERE code = ${customerCode}
      `;
      const numbers = yield* ItemNumbers;
      expect(yield* numbers.next(customerCode)).toBe(`${letters}1001`);
    }),
  );

  it.effect("keeps an item with open orders or stock where it is", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const customerCode = yield* fixtures.customer();
      const otherCustomer = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode);
      const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
      const orderNo = yield* orderFor(customerCode, partId, "2026-01-10", "open");

      const move = yield* rpc
        .moveSpec({ specNo: spec.specNo, customerCode: otherCustomer })
        .pipe(Effect.flip);
      expect(move).toMatchObject({ _tag: "InvalidState" });
      expect(move.message).toContain("1 open order line");
      const archive = yield* rpc
        .archiveSpec({ specNo: spec.specNo, archived: true })
        .pipe(Effect.flip);
      expect(archive._tag).toBe("InvalidState");

      yield* sql`UPDATE sales_order_lines SET status = 'complete' WHERE order_no = ${orderNo}`;
      yield* stockOf(partId, 250);
      const stocked = yield* rpc
        .moveSpec({ specNo: spec.specNo, customerCode: otherCustomer })
        .pipe(Effect.flip);
      expect(stocked.message).toContain("250 in stock");
      expect((yield* rpc.getSpec({ specNo: spec.specNo })).customerCode).toBe(customerCode);
      expect(yield* rpc.listSpecEvents({ specNo: spec.specNo })).toHaveLength(0);
    }),
  );

  it.effect("archives items not ordered since a date, after a preview", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const neverOrdered = yield* fixtures.spec(customerCode, { status: "pending" });
      const orderedLongAgo = yield* fixtures.spec(customerCode);
      const orderedLately = yield* fixtures.spec(customerCode);
      const inStock = yield* fixtures.spec(customerCode);
      const brandNew = yield* fixtures.spec(customerCode, { status: "pending" });
      for (const spec of [neverOrdered, orderedLongAgo, orderedLately, inStock]) {
        yield* createdOn(spec.specId, "2020-03-01");
      }
      const oldPart = yield* fixtures.finishedPart(orderedLongAgo.specVersionId, customerCode);
      yield* orderFor(customerCode, oldPart, "2021-06-15");
      const recentPart = yield* fixtures.finishedPart(orderedLately.specVersionId, customerCode);
      yield* orderFor(customerCode, recentPart, "2024-03-01");
      const stockPart = yield* fixtures.finishedPart(inStock.specVersionId, customerCode);
      yield* stockOf(stockPart, 40);

      const cutOff = { notOrderedSince: "2023-01-01" as IsoDate, customerCode };
      const preview = yield* rpc.previewSpecArchive(cutOff);
      expect(preview.candidates.map((c) => [c.specNo, c.lastOrderedOn])).toEqual([
        [neverOrdered.specNo, null],
        [orderedLongAgo.specNo, "2021-06-15"],
      ]);
      expect(preview.candidates[0]).toMatchObject({ createdOn: "2020-03-01", status: "pending" });
      expect(preview.held).toBe(1);

      // Only previewed specs that still qualify are archived.
      const archived = yield* rpc.archiveOldSpecs({
        ...cutOff,
        specNos: [
          neverOrdered.specNo,
          orderedLongAgo.specNo,
          orderedLately.specNo,
          brandNew.specNo,
        ],
      });
      expect(archived).toEqual([neverOrdered.specNo, orderedLongAgo.specNo]);
      const current = yield* rpc.listSpecs({ customerCode });
      expect(current.map((s) => s.specNo).sort()).toEqual(
        [orderedLately.specNo, inStock.specNo, brandNew.specNo].sort(),
      );
      expect(yield* rpc.listSpecs({ customerCode, archived: true })).toHaveLength(2);
      const [event] = yield* rpc.listSpecEvents({ specNo: neverOrdered.specNo });
      expect(event).toMatchObject({ kind: "archived", note: "Not ordered since 2023-01-01" });
      expect((yield* rpc.previewSpecArchive(cutOff)).candidates).toHaveLength(0);

      yield* rpc.archiveSpec({ specNo: neverOrdered.specNo, archived: false });
      const history = yield* rpc.listSpecEvents({ specNo: neverOrdered.specNo });
      expect(history.map((e) => e.kind)).toEqual(["restored", "archived"]);
    }),
  );

  it.effect("finds items by size, closest first", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const customerCode = yield* fixtures.customer();
      const exact = yield* fixtures.spec(customerCode);
      const near = yield* fixtures.spec(customerCode);
      const edge = yield* fixtures.spec(customerCode);
      const beyond = yield* fixtures.spec(customerCode);
      const far = yield* fixtures.spec(customerCode);
      yield* sql`UPDATE spec_versions SET length_16ths = 200 WHERE id = ${near.specVersionId}`;
      // The tolerance is per side: 1" off on every side is in, 1 1/16" off on one is not.
      yield* sql`UPDATE spec_versions
                 SET length_16ths = 176, width_16ths = 176, depth_16ths = 144
                 WHERE id = ${edge.specVersionId}`;
      yield* sql`UPDATE spec_versions SET width_16ths = 177 WHERE id = ${beyond.specVersionId}`;
      yield* sql`UPDATE spec_versions SET length_16ths = 300 WHERE id = ${far.specVersionId}`;

      const matches = yield* rpc.searchSpecsBySize({
        customerCode,
        length16ths: 192,
        width16ths: 160,
        depth16ths: 128,
      });
      expect(matches.map((m) => [m.spec.specNo, m.difference16ths])).toEqual([
        [exact.specNo, 0],
        [near.specNo, 8],
        [edge.specNo, 48],
      ]);
      const only = yield* rpc.searchSpecsBySize({
        customerCode,
        length16ths: 192,
        width16ths: 160,
        depth16ths: 128,
        tolerance16ths: 0,
      });
      expect(only.map((m) => m.spec.specNo)).toEqual([exact.specNo]);
      const wide = yield* rpc.searchSpecsBySize({
        customerCode,
        length16ths: 192,
        width16ths: 160,
        depth16ths: 128,
        tolerance16ths: 200,
      });
      expect(wide.map((m) => m.spec.specNo)).toContain(far.specNo);

      // A size typed in the items search finds it too, though no description says it.
      for (const search of ["12 x 10 x 8", "12X10X8", '12" × 10" × 8"', "12 10 8"]) {
        const { rows } = yield* rpc.pageSpecs({ customerCode, search, limit: 50 });
        expect(
          rows.map((s) => s.specNo),
          search,
        ).toEqual([exact.specNo]);
      }

      // Only items of one style.
      const styleNo = zz("");
      yield* sql`
        UPDATE spec_versions SET style_id = (
          SELECT id FROM styles ORDER BY id LIMIT 1) WHERE id = ${near.specVersionId}
      `;
      const [style] = yield* sql<{ styleNo: string }>`
        SELECT st.style_no AS "styleNo" FROM styles st
        JOIN spec_versions v ON v.style_id = st.id WHERE v.id = ${near.specVersionId}
      `;
      const size = { customerCode, length16ths: 192, width16ths: 160, depth16ths: 128 };
      const styled = yield* rpc.searchSpecsBySize({ ...size, styleNo: style!.styleNo });
      expect(styled.map((m) => m.spec.specNo)).toEqual([near.specNo]);
      expect(yield* rpc.searchSpecsBySize({ ...size, styleNo })).toEqual([]);
    }),
  );

  it.effect("archives and restores an item", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode);
      const archived = yield* rpc.archiveSpec({ specNo: spec.specNo, archived: true });
      expect(archived.archived).toBe(true);
      const edit = yield* rpc
        .updateSpecVersion({ specNo: spec.specNo, description: "x" })
        .pipe(Effect.flip);
      expect(edit._tag).toBe("InvalidState");
      const restored = yield* rpc.archiveSpec({ specNo: spec.specNo, archived: false });
      expect(restored.archived).toBe(false);
    }),
  );

  it.effect("keeps where each die and plate is, for every item using it, on any status", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const customerCode = yield* fixtures.customer();
      const die = zz("D");
      const plate = zz("P");
      // Two approved specs sharing one die; the first is printed.
      const first = yield* fixtures.spec(customerCode);
      const second = yield* fixtures.spec(customerCode);
      yield* sql`
        UPDATE spec_versions SET die_cut = true, die_ref = ${die}
        WHERE id IN (${first.specVersionId}, ${second.specVersionId})
      `;
      yield* sql`
        UPDATE spec_versions SET printed = true, print_ref = ${plate}
        WHERE id = ${first.specVersionId}
      `;
      const before = yield* rpc.getSpec({ specNo: first.specNo });
      expect([before.dieLocation, before.plateLocation]).toEqual([null, null]);

      const saved = yield* rpc.setToolLocation({
        kind: "die",
        ref: ` ${die} `,
        location: " B-12 ",
      });
      expect(saved).toMatchObject({ kind: "die", ref: die, location: "B-12" });
      yield* rpc.setToolLocation({ kind: "plate", ref: plate, location: "Cabinet 3" });
      const both = yield* rpc.getSpec({ specNo: first.specNo });
      expect([both.status, both.dieLocation, both.plateLocation]).toEqual([
        "approved",
        "B-12",
        "Cabinet 3",
      ]);
      expect((yield* rpc.getSpec({ specNo: second.specNo })).dieLocation).toBe("B-12");

      // Moving the die is one change; an empty location forgets it.
      yield* rpc.setToolLocation({ kind: "die", ref: die, location: "C-1" });
      expect((yield* rpc.getSpec({ specNo: second.specNo })).dieLocation).toBe("C-1");
      const cleared = yield* rpc.setToolLocation({ kind: "die", ref: die, location: "" });
      expect(cleared.location).toBeNull();
      expect((yield* rpc.getSpec({ specNo: second.specNo })).dieLocation).toBeNull();
      // A die and a plate with the same reference are different tools.
      expect((yield* rpc.getSpec({ specNo: first.specNo })).plateLocation).toBe("Cabinet 3");
    }),
  );

  it.effect("tracks sample requests and replies", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode);
      const first = yield* rpc.createSpecSample({
        specNo: spec.specNo,
        requestedBy: "Sales",
        dueOn: "2090-01-15" as IsoDate,
        quantity: 5,
      });
      expect(first).toMatchObject({
        sampleNo: 1,
        versionNo: 1,
        customerCode,
        status: "pending",
        dueOn: "2090-01-15",
        repliedOn: null,
      });
      // The spec's reference and size as the version had them.
      expect(first).toMatchObject({
        customerRef: "",
        styleNo: null,
        grade: null,
        length16ths: 192,
        width16ths: 160,
        depth16ths: 128,
      });
      const second = yield* rpc.createSpecSample({ specNo: spec.specNo });
      expect(second.sampleNo).toBe(2);

      // A pending request can be changed; what is not given stays.
      const changed = yield* rpc.updateSpecSample({
        id: first.id,
        dueOn: "2090-01-18" as IsoDate,
        quantity: 7,
        notes: "Two printed",
      });
      expect(changed).toMatchObject({
        dueOn: "2090-01-18",
        quantity: 7,
        notes: "Two printed",
        requestedBy: "Sales",
        status: "pending",
      });
      const undated = yield* rpc.updateSpecSample({ id: first.id, dueOn: null });
      expect(undated).toMatchObject({ dueOn: null, quantity: 7 });
      const missing = yield* rpc
        .updateSpecSample({ id: 2_000_000_000, quantity: 1 })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");

      const replied = yield* rpc.replySpecSample({
        id: first.id,
        status: "approved",
        repliedBy: "Customer",
        repliedOn: "2090-01-20" as IsoDate,
      });
      expect(replied).toMatchObject({ status: "approved", repliedOn: "2090-01-20" });
      const again = yield* rpc
        .replySpecSample({ id: first.id, status: "rejected" })
        .pipe(Effect.flip);
      expect(again._tag).toBe("InvalidState");
      // Once answered, the request is fixed.
      const late = yield* rpc.updateSpecSample({ id: first.id, quantity: 9 }).pipe(Effect.flip);
      expect(late._tag).toBe("InvalidState");

      const pending = yield* rpc.listSpecSamples({ specNo: spec.specNo, status: "pending" });
      expect(pending.map((s) => s.id)).toEqual([second.id]);
      const all = yield* rpc.listSpecSamples({ customerCode });
      expect(all).toHaveLength(2);

      // Who asked and who replied are the customer's people: not for the shop floor.
      const floor = yield* rpc
        .listSpecSamples({ specNo: spec.specNo, status: "approved" })
        .pipe(asRoles(["shopfloor"]));
      expect(floor[0]).toMatchObject({ id: first.id, requestedBy: "", repliedBy: "" });
      const office = yield* rpc
        .listSpecSamples({ specNo: spec.specNo, status: "approved" })
        .pipe(asRoles(["readonly"]));
      expect(office[0]).toMatchObject({ requestedBy: "Sales", repliedBy: "Customer" });
    }),
  );

  it.effect("keeps customer price bands with a history of changes", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode);
      const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);

      const created = yield* rpc.setCustomerPriceBands({
        customerCode,
        partId,
        customerPartNo: "CP-1",
        bands: [
          { fromQty: 1000, priceEach: 1.5 },
          { fromQty: 0, priceEach: 2 },
        ],
        reason: "First order",
      });
      expect(created).toMatchObject({ customerCode, partId, customerPartNo: "CP-1", live: true });
      expect(created.bands.map((b) => [b.fromQty, b.priceEach])).toEqual([
        [0, 2],
        [1000, 1.5],
      ]);

      const changed = yield* rpc.setCustomerPriceBands({
        customerCode,
        partId,
        customerPartNo: "CP-1",
        description: "Shipper",
        bands: [
          { fromQty: 0, priceEach: 2 },
          { fromQty: 5000, priceEach: 1.2 },
        ],
        reason: "Annual review",
      });
      expect(changed.id).toBe(created.id);
      expect(changed.description).toBe("Shipper");

      const history = yield* rpc.listCustomerPriceHistory({ customerPriceId: created.id });
      const review = history
        .filter((h) => h.reason === "Annual review")
        .map((h) => [h.fromQty, h.oldPrice, h.newPrice]);
      expect(review.sort((a, b) => Number(a[0]) - Number(b[0]))).toEqual([
        [1000, 1.5, null],
        [5000, null, 1.2],
      ]);
      expect(history.filter((h) => h.reason === "First order")).toHaveLength(2);

      const listed = yield* rpc.listCustomerPrices({ customerCode });
      expect(listed.map((p) => p.id)).toEqual([created.id]);

      const duplicate = yield* rpc
        .setCustomerPriceBands({
          customerCode,
          partId,
          bands: [
            { fromQty: 0, priceEach: 1 },
            { fromQty: 0, priceEach: 2 },
          ],
          reason: "x",
        })
        .pipe(Effect.flip);
      expect(duplicate._tag).toBe("ValidationFailed");
      const noPart = yield* rpc
        .setCustomerPriceBands({ customerCode, partId: 999_999_999, bands: [], reason: "x" })
        .pipe(Effect.flip);
      expect(noPart).toMatchObject({ _tag: "NotFound", entity: "Part" });
    }),
  );
  it.effect("lists the specs a member of staff created (My unapproved specs)", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const mine = yield* rpc.createSpec({
        customerCode,
        description: "ZZ mine",
        length16ths: 192,
        width16ths: 160,
        depth16ths: 128,
      });
      // Someone else's: made outside the RPC, with no creator.
      const theirs = yield* fixtures.spec(customerCode, { status: "unapproved" });
      yield* rpc.setSpecStatus({ specNo: mine.specNo, status: "unapproved" });

      const listed = yield* rpc.listSpecs({
        customerCode,
        createdBy: testUser.email,
        status: "unapproved",
      });
      expect(listed.map((s) => s.specNo)).toEqual([mine.specNo]);
      const everyone = yield* rpc.listSpecs({ customerCode, status: "unapproved" });
      expect(everyone.map((s) => s.specNo).sort()).toEqual([mine.specNo, theirs.specNo].sort());
      const nobody = yield* rpc.listSpecs({ customerCode, createdBy: "zz-nobody@rlpackaging.ca" });
      expect(nobody).toEqual([]);
    }),
  );

  it.effect("counts a partition's sheets from its piece list, not one sheet a partition", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const { specNo, specVersionId } = yield* fixtures.spec(yield* fixtures.customer());
      // As the old system kept a partition: its 24 x 70 sheet as the blank, one out.
      yield* sql`
        UPDATE spec_versions SET blank_width_16ths = ${24 * 16}, blank_length_16ths = ${70 * 16}
        WHERE id = ${specVersionId}
      `;
      const partitionPieces: SpecPartition = {
        cells: "6 cell - 2 x 3",
        method: "slotted",
        together: true,
        dieTrimIn: 0,
        pieces: [
          { key: "long", label: "Long pieces", perUnit: 1, heightIn: 8, lengthIn: 15, slots: 2 },
          { key: "short", label: "Short pieces", perUnit: 2, heightIn: 8, lengthIn: 10, slots: 1 },
        ],
        sheets: [],
      };
      const saved = yield* rpc.updateSpecVersion({ specNo, partitionPieces });
      expect(saved).toMatchObject({
        numberOutDeckle: 3,
        numberOutChop: 2,
        piecesPerUnit: 1,
        sheetDeckle16ths: 24 * 16,
        sheetChop16ths: 70 * 16,
        blankWidth16ths: 8 * 16,
        blankLength16ths: 15 * 16,
      });
      expect(saved.partitionPieces?.sheets).toMatchObject([{ key: "set", up: 6 }]);

      // A bigger sheet gives more; more than can be cut from it is refused.
      const bigger = yield* rpc.updateSpecVersion({
        specNo,
        sheetDeckle16ths: 32 * 16,
        sheetChop16ths: 70 * 16,
      });
      expect(bigger.numberOutDeckle * bigger.numberOutChop).toBe(8);
      const tooMany = yield* rpc
        .updateSpecVersion({ specNo, numberOutDeckle: 5, numberOutChop: 3 })
        .pipe(Effect.flip);
      expect(tooMany).toMatchObject({ _tag: "ValidationFailed" });

      // Cut apart from the same sheet, the short pieces are the second component's sheets.
      const apart = yield* rpc.updateSpecVersion({
        specNo,
        partitionPieces: { ...partitionPieces, together: false },
      });
      expect(apart.numberOutDeckle * apart.numberOutChop).toBe(16);
      expect(apart).toMatchObject({ pieces2PerUnit: 2, blank2Length16ths: 160 });
      expect(apart.numberOutDeckle2 * apart.numberOutChop2).toBe(28);
    }),
  );
});
