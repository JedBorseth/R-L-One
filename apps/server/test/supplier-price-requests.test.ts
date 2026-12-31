import { expect, layer } from "@effect/vitest";
import {
  businessDate,
  PurchasingRpcs,
  QuoteRpcs,
  type SupplierRequest,
  SupplierRequestRpcs,
} from "@rl-one/domain";
import { boardSpecOf, DEFAULT_SETTINGS, makeBoardPricer } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { SupplierRequestHandlers } from "../src/purchasing/supplierRequestHandlers.ts";
import { QuoteHandlers } from "../src/quoting/handlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/**
 * Asking several suppliers for the same prices, and buying at the one picked: the PO is at the
 * price quoted, and it becomes the price the buyer and the estimator start from.
 */

const TestLive = testLayer(
  Layer.mergeAll(PurchasingHandlers, SupplierRequestHandlers, QuoteHandlers),
);

/** A board grade quotes can read an ECT and a flute from; each test takes an ECT of its own. */
const grade = (ect: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ id: number }>`
      INSERT INTO materials (grade) VALUES (${`ECT ${ect} C`})
      ON CONFLICT (grade) DO UPDATE SET active = true RETURNING id
    `.pipe(Effect.orDie);
    return row!.id;
  });

const answer = (request: SupplierRequest, ...prices: ReadonlyArray<number | null>) =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(SupplierRequestRpcs);
    return yield* client.recordSupplierRequestReply({
      requestNo: request.requestNo,
      prices: prices.flatMap((price, i) => (price === null ? [] : [{ seq: i + 1, price }])),
    });
  });

/** 40 x 60 inch sheets: 16.67 sq ft, so 3,000 of them are 50 MSF. */
const sheet = { width16ths: 640, length16ths: 960 };

layer(TestLive)("supplier price requests", (it) => {
  it.effect("asks several suppliers, compares, and orders board from the one picked", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SupplierRequestRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const quotes = yield* RpcTest.makeClient(QuoteRpcs);
      const [a, b, c] = [
        yield* fixtures.supplier(),
        yield* fixtures.supplier(),
        yield* fixtures.supplier(),
      ];
      const materialId = yield* grade(171);
      const first = yield* client.createSupplierRequest({
        supplierCode: a,
        otherSuppliers: [b],
        items: [{ board: { materialId, ...sheet }, breaks: [{ quantity: 3000 }] }],
      });
      expect(first).toMatchObject({
        supplierCode: a,
        groupNo: first.requestNo,
        description: "ECT 171 C sheets, 40″ × 60″",
        breaks: [{ quantity: 3000, unitCode: "EAC", priceUnitCode: "MSF" }],
      });
      const group = () =>
        client.listSupplierRequests({ groupNo: first.requestNo, includeClosed: true });
      expect((yield* group()).map((r) => r.supplierCode).sort()).toEqual([a, b].sort());

      // One more is asked later; nobody is asked twice.
      const [third] = yield* client.askOtherSuppliers({
        requestNo: first.requestNo,
        supplierCodes: [c],
      });
      expect(third).toMatchObject({ supplierCode: c, groupNo: first.requestNo, status: "draft" });
      expect(third!.items).toEqual(first.items);
      expect(
        (yield* client
          .askOtherSuppliers({ requestNo: third!.requestNo, supplierCodes: [b] })
          .pipe(Effect.flip)).message,
      ).toContain("has already been asked");

      // A change can go to every draft.
      yield* client.updateSupplierRequest({
        requestNo: first.requestNo,
        otherDrafts: true,
        items: [
          { board: { materialId, ...sheet }, breaks: [{ quantity: 3000 }, { quantity: 600 }] },
        ],
      });
      expect((yield* group()).map((r) => r.breaks.length)).toEqual([2, 2, 2]);

      const byCode = new Map((yield* group()).map((r) => [r.supplierCode, r]));
      yield* answer(byCode.get(a)!, 82, 95);
      const picked = yield* answer(byCode.get(b)!, 78.5, 99);
      const choices = yield* client.supplierRequestChoices({ requestNo: picked.requestNo });
      expect(choices[0]).toMatchObject({
        orderType: "board",
        orderProblem: null,
        quantity: 3000,
        price: 78.5,
        value: 3925,
        kept: { buyingNow: null, buyingThen: 78.5, quotingNow: null, quotingThen: 78.5 },
      });

      const order = yield* client.raiseSupplierRequestOrder({
        requestNo: picked.requestNo,
        lines: [{ seq: 1 }],
        keepPrices: true,
      });
      expect(order.pricesKept).toBe(1);
      const po = yield* purchasing.getPurchaseOrder({ poNo: order.poNo });
      expect(po).toMatchObject({
        type: "board",
        supplierCode: b,
        supplierRequestNo: picked.requestNo,
        lines: [{ quantity: 3000, price: 78.5, priceBasis: "per_msf" }],
      });
      expect((yield* client.getSupplierRequest({ requestNo: picked.requestNo })).orders).toEqual([
        order.poNo,
      ]);

      // The next PO starts from it, and so does a quote.
      const next = yield* purchasing.createPurchaseOrder({
        type: "board",
        supplierCode: b,
        lines: [{ partId: po.lines[0]!.partId!, quantity: 3000 }],
      });
      expect(next.lines[0]!.price).toBe(78.5);
      const book = (yield* quotes.listPriceBooks({})).find((x) => x.supplierCode === b)!;
      const spec = boardSpecOf({ ect: 171, wall: "SW", flute: "C", liner: "kraft" }, book.code);
      expect(makeBoardPricer([book], DEFAULT_SETTINGS).resolve(spec, 50).perMSF).toBe(78.5);
    }),
  );

  it.effect("changes only the price for orders of the size quoted", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SupplierRequestRpcs);
      const supplierCode = yield* fixtures.supplier();
      const materialId = yield* grade(172);
      yield* sql`
        WITH sm AS (
          INSERT INTO supplier_materials (material_id, supplier_code)
          VALUES (${materialId}, ${supplierCode}) RETURNING id)
        INSERT INTO supplier_material_price_bands
          (supplier_material_id, band_no, from_ft2, to_ft2, price_per_msf)
        SELECT id, n, f, t, p FROM sm, (VALUES (1, 0, 20000, 100), (2, 20000, 100000, 90),
                                               (3, 100000, 9999999, 80)) AS b (n, f, t, p)
      `.pipe(Effect.orDie);
      const request = yield* client.createSupplierRequest({
        supplierCode,
        items: [{ board: { materialId, ...sheet }, breaks: [{ quantity: 3000 }] }],
      });
      yield* answer(request, 85);
      const [kept] = yield* client.keepSupplierRequestPrices({
        requestNo: request.requestNo,
        seqs: [1],
      });
      expect(kept!.kept).toMatchObject({ orders: "orders of 20,000 to 100,000 sq ft" });
      const bands = yield* sql<{ price: number }>`
        SELECT b.price_per_msf::float8 AS price FROM supplier_material_price_bands b
        JOIN supplier_materials sm ON sm.id = b.supplier_material_id
        WHERE sm.supplier_code = ${supplierCode} ORDER BY b.band_no
      `;
      expect(bands.map((x) => x.price)).toEqual([100, 85, 80]);
      const [history] = yield* sql<{ reason: string }>`
        SELECT reason FROM supplier_material_price_history WHERE supplier_code = ${supplierCode}
      `;
      expect(history!.reason).toBe(`Supplier quote request ${request.requestNo}`);
    }),
  );

  it.effect("orders what is bought in or described in words, and says why not for our own", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SupplierRequestRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const customer = yield* fixtures.customer();
      const made = yield* fixtures.spec(customer);
      const bought = yield* fixtures.spec(customer);
      yield* sql`
        UPDATE spec_versions SET bought_in = true, bought_in_type = 'receive_to_stock'
        WHERE id = ${bought.specVersionId}
      `.pipe(Effect.orDie);
      const partId = yield* fixtures.finishedPart(bought.specVersionId, customer);
      const request = yield* client.createSupplierRequest({
        supplierCode,
        items: [
          { specNo: made.specNo, breaks: [{ quantity: 500 }] },
          { specNo: bought.specNo, breaks: [{ quantity: 5000, priceUnitCode: "THO" as never }] },
          { description: "ZZ steel rule die", breaks: [{ quantity: 1 }] },
        ],
      });
      yield* answer(request, 1.2, 240, 610);
      const choices = yield* client.supplierRequestChoices({ requestNo: request.requestNo });
      expect(choices.map((x) => x.orderType)).toEqual([
        "stocked_product",
        "stocked_product",
        "sundry",
      ]);
      expect(choices[0]!.orderProblem).toContain("is made here");
      expect(choices[2]!.kept).toBeNull();

      const raise = (...seqs: ReadonlyArray<number>) =>
        client.raiseSupplierRequestOrder({
          requestNo: request.requestNo,
          lines: seqs.map((seq) => ({ seq })),
          keepPrices: true,
        });
      expect((yield* raise(1).pipe(Effect.flip)).message).toContain("is made here");
      expect((yield* raise(2, 3).pipe(Effect.flip)).message).toContain("separate purchase orders");
      const po = yield* purchasing.getPurchaseOrder({ poNo: (yield* raise(2)).poNo });
      expect(po.lines[0]).toMatchObject({ partId, quantity: 5, unitCode: "THO", price: 240 });
      const [onFile] = yield* purchasing.listSupplierPartPrices({ partId });
      expect(onFile).toMatchObject({ supplierCode, price: 240, unitCode: "THO" });
      const die = yield* purchasing.getPurchaseOrder({ poNo: (yield* raise(3)).poNo });
      expect(die).toMatchObject({ type: "sundry", orderDate: businessDate() });
      expect(die.lines[0]).toMatchObject({ description: "ZZ steel rule die", price: 610 });
    }),
  );

  it.effect("keeps prices for whoever decides on suppliers, and hides them from the rest", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SupplierRequestRpcs);
      const supplierCode = yield* fixtures.supplier();
      const request = yield* client.createSupplierRequest({
        supplierCode,
        description: `ZZ tape ${zz()}`,
        breaks: [{ quantity: 10 }],
      });
      yield* answer(request, 3);
      const refused = yield* client
        .raiseSupplierRequestOrder({
          requestNo: request.requestNo,
          lines: [{ seq: 1 }],
          keepPrices: true,
        })
        .pipe(asRoles(["orderdesk"]), Effect.flip);
      expect(refused._tag).toBe("Forbidden");
      const hidden = yield* client
        .supplierRequestChoices({ requestNo: request.requestNo })
        .pipe(asRoles(["warehouse"]), Effect.flip);
      expect(hidden._tag).toBe("Forbidden");
    }),
  );
});
