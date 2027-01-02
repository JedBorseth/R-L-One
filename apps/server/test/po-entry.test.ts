import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { fixtures, layer, refusedAs, rpc, sql, testLayer, zz } from "./support.ts";

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** A bought-in product (version 1 of a spec bought in to receive to stock) and its part. */
const boughtInProduct = (boughtInType: "receive_to_stock" | "supplier_despatch") =>
  Effect.gen(function* () {
    const customerCode = yield* fixtures.customer();
    const spec = yield* fixtures.spec(customerCode, { boughtIn: true, boughtInType });
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    return { customerCode, partId, ...spec };
  });

/** Raises the spec to version 2 with a part of its own; returns that part. */
const newVersion = (specId: number, customerCode: string) =>
  Effect.gen(function* () {
    const [version] = yield* sql`
      INSERT INTO spec_versions (spec_id, version_no, status, description, bought_in, bought_in_type)
      VALUES (${specId}, 2, 'approved', 'Test RSC v2', true, 'receive_to_stock')
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
    yield* sql`UPDATE specs SET latest_version = 2 WHERE id = ${specId}`;
    return yield* fixtures.finishedPart(version!.id, customerCode);
  });

layer(testLayer(PurchasingHandlers))("sundry and stocked-product PO entry", (it) => {
  it("codes sundry lines to an expense, defaulting the nominal from the supplier", function* () {
    const supplierCode = yield* fixtures.supplier();
    yield* sql`UPDATE suppliers SET default_nominal = '5100-ZZ' WHERE code = ${supplierCode}`;

    const po = yield* rpc.createPurchaseOrder({
      type: "sundry",
      supplierCode,
      lines: [
        { description: "ZZ gloves", quantity: 10, price: 2, expenseDepartment: "PROD" },
        {
          description: "ZZ stretch wrap",
          quantity: 4,
          price: 30,
          expenseCostCentre: "CC1",
          expenseNominal: "5200-ZZ",
        },
      ],
    });
    const [gloves, wrap] = po.lines;
    expect([gloves?.expenseDepartment, gloves?.expenseNominal]).toEqual(["PROD", "5100-ZZ"]);
    expect([wrap?.expenseCostCentre, wrap?.expenseNominal]).toEqual(["CC1", "5200-ZZ"]);

    const recoded = yield* rpc.updatePurchaseOrderLine({
      id: gloves!.id,
      expenseNominal: "5300-ZZ",
    });
    expect(recoded.expenseNominal).toBe("5300-ZZ");

    // Expense coding is for sundry lines; pack details for bought-in product lines.
    const product = yield* boughtInProduct("receive_to_stock");
    yield* rpc
      .createPurchaseOrder({
        type: "stocked_product",
        supplierCode,
        lines: [{ partId: product.partId, quantity: 5, expenseNominal: "5100-ZZ" }],
      })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .addPurchaseOrderLine({
        poNo: po.poNo,
        line: { description: "X", quantity: 1, packSize: 5 },
      })
      .pipe(refusedAs("ValidationFailed"));
  });

  it("holds an exchange rate on a foreign-currency PO and prices lines locally", function* () {
    const supplierCode = yield* fixtures.supplier();

    const usd = yield* rpc.createPurchaseOrder({
      type: "sundry",
      supplierCode,
      currencyCode: "USD",
      exchangeRate: 1.25,
      lines: [{ description: "ZZ spare belt", quantity: 2, price: 40 }],
    });
    expect(usd.exchangeRate).toBe(1.25);
    expect([usd.lines[0]?.localPrice, usd.lines[0]?.localValue]).toEqual([50, 100]);

    const cleared = yield* rpc.updatePurchaseOrder({ poNo: usd.poNo, exchangeRate: null });
    expect(cleared.exchangeRate).toBeNull();
    expect(cleared.lines[0]?.localPrice).toBeNull();
    const reset = yield* rpc.updatePurchaseOrder({ poNo: usd.poNo, exchangeRate: 1.3 });
    expect(reset.lines[0]?.localValue).toBe(104);

    yield* rpc
      .createPurchaseOrder({ type: "sundry", supplierCode, exchangeRate: 1.1 })
      .pipe(refusedAs("ValidationFailed"));
    const cad = yield* rpc.createPurchaseOrder({ type: "sundry", supplierCode });
    yield* rpc
      .updatePurchaseOrder({ poNo: cad.poNo, exchangeRate: 1.1 })
      .pipe(refusedAs("ValidationFailed"));
  });

  it("moves a PO to another supplier until it has gone to the first", function* () {
    const first = yield* fixtures.supplier();
    const second = yield* fixtures.supplier();
    const inUsd = yield* fixtures.supplier();
    yield* sql`UPDATE suppliers SET currency_code = 'USD' WHERE code = ${inUsd}`;

    // An empty PO goes to anyone, and takes on their currency.
    const empty = yield* rpc.createPurchaseOrder({ type: "sundry", supplierCode: first });
    const moved = yield* rpc.updatePurchaseOrder({
      poNo: empty.poNo,
      supplierCode: inUsd,
      exchangeRate: 1.3,
    });
    expect(moved).toMatchObject({
      supplierCode: inUsd,
      currencyCode: "USD",
      exchangeRate: 1.3,
    });

    // Priced lines are kept as they are, so only in the same currency.
    const { poNo } = yield* rpc.createPurchaseOrder({
      type: "sundry",
      supplierCode: first,
      lines: [{ description: "ZZ tape", quantity: 3, price: 12.5 }],
    });
    yield* rpc.updatePurchaseOrder({ poNo, supplierCode: inUsd }).pipe(refusedAs("InvalidState"));
    const priced = yield* rpc.updatePurchaseOrder({ poNo, supplierCode: second });
    expect([priced.supplierCode, priced.totalValue]).toEqual([second, 37.5]);

    yield* rpc.recordPurchaseOrderSent({ poNo, method: "phone" });
    yield* rpc.unlockPurchaseOrder({ poNo });
    yield* rpc.updatePurchaseOrder({ poNo, supplierCode: first }).pipe(refusedAs("InvalidState"));
  });

  it("orders only bought-in products, and asks before an older item version", function* () {
    const supplierCode = yield* fixtures.supplier();

    const despatched = yield* boughtInProduct("supplier_despatch");
    const notPurchased = yield* rpc
      .createPurchaseOrder({
        type: "stocked_product",
        supplierCode,
        lines: [{ partId: despatched.partId, quantity: 5 }],
      })
      .pipe(refusedAs("ValidationFailed"));
    expect(String((notPurchased as { message: string }).message)).toContain(
      "not a purchased product",
    );

    const product = yield* boughtInProduct("receive_to_stock");
    const latestPartId = yield* newVersion(product.specId, product.customerCode);
    yield* rpc
      .createPurchaseOrder({
        type: "stocked_product",
        supplierCode,
        lines: [{ partId: product.partId, quantity: 5 }],
      })
      .pipe(refusedAs("NotLatestSpecVersion", { versionNo: 1, latestVersionNo: 2, latestPartId }));

    const anyway = yield* rpc.createPurchaseOrder({
      type: "stocked_product",
      supplierCode,
      lines: [{ partId: product.partId, quantity: 5, acceptOlderVersion: true }],
    });
    expect(anyway.lines[0]?.partId).toBe(product.partId);
    const latest = yield* rpc.addPurchaseOrderLine({
      poNo: anyway.poNo,
      line: { partId: latestPartId, quantity: 5 },
    });
    expect(latest.partId).toBe(latestPartId);
  });

  it("keeps supplier prices per product and defaults stocked-product lines from them", function* () {
    const supplierCode = yield* fixtures.supplier();
    const product = yield* boughtInProduct("receive_to_stock");
    const other = yield* boughtInProduct("receive_to_stock");

    const saved = yield* rpc.upsertSupplierPartPrice({
      supplierCode,
      partId: product.partId,
      price: 0.85,
      packSize: 25,
      supplierRef: "ZZ-SUP-1",
    });
    expect(saved).toMatchObject({ price: 0.85, unitCode: "EAC", packSize: 25 });
    const changed = yield* rpc.upsertSupplierPartPrice({
      supplierCode,
      partId: product.partId,
      price: 0.9,
    });
    expect(changed).toMatchObject({ id: saved.id, price: 0.9, supplierRef: "ZZ-SUP-1" });
    expect(yield* rpc.listSupplierPartPrices({ supplierCode })).toHaveLength(1);

    const despatched = yield* boughtInProduct("supplier_despatch");
    yield* rpc
      .upsertSupplierPartPrice({ supplierCode, partId: despatched.partId, price: 1 })
      .pipe(refusedAs("ValidationFailed"));

    // The products this supplier can be asked for: priced ones first.
    const purchasable = yield* rpc.listPurchasableParts({ supplierCode, limit: 500 });
    const priced = purchasable.find((p) => p.partId === product.partId);
    expect(priced).toMatchObject({ hasSupplierPrice: true, supplierPrice: 0.9, packSize: 25 });
    expect(purchasable.find((p) => p.partId === despatched.partId)).toBeUndefined();
    expect(purchasable.findIndex((p) => p.partId === product.partId)).toBeLessThan(
      purchasable.findIndex((p) => p.partId === other.partId),
    );
    const searched = yield* rpc.listPurchasableParts({ supplierCode, search: "zz-sup" });
    expect(searched.map((p) => p.partId)).toEqual([product.partId]);

    const po = yield* rpc.createPurchaseOrder({
      type: "stocked_product",
      supplierCode,
      lines: [
        { partId: product.partId, quantity: 1000 },
        { partId: product.partId, quantity: 10, price: 1.2, supplierRef: "ZZ-OWN" },
        { partId: other.partId, quantity: 10 },
      ],
    });
    const [fromFile, given, unpriced] = po.lines;
    expect(fromFile).toMatchObject({
      price: 0.9,
      unitCode: "EAC",
      packSize: 25,
      supplierRef: "ZZ-SUP-1",
      value: 900,
    });
    expect(given).toMatchObject({ price: 1.2, packSize: 25, supplierRef: "ZZ-OWN" });
    expect(unpriced).toMatchObject({ price: 0, packSize: null, supplierRef: "" });

    const repacked = yield* rpc.updatePurchaseOrderLine({ id: fromFile!.id, packSize: 50 });
    expect(repacked.packSize).toBe(50);

    yield* rpc.deleteSupplierPartPrice({ id: saved.id });
    expect(yield* rpc.listSupplierPartPrices({ supplierCode })).toHaveLength(0);
    yield* rpc.deleteSupplierPartPrice({ id: saved.id }).pipe(refusedAs("NotFound"));
  });

  it("buys a stocked part that is no item, and puts it where the receiver says", function* () {
    const supplierCode = yield* fixtures.supplier();
    const [tape] = yield* sql`
        INSERT INTO parts (part_no, kind, description)
        VALUES (${zz("TAPE")}, 'other', 'ZZ tape')
        RETURNING id
      `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
    const listed = yield* rpc.listPurchasableParts({ supplierCode, limit: 500 });
    expect(listed.find((p) => p.partId === tape!.id)).toMatchObject({
      description: "ZZ tape",
      specNo: null,
      versionNo: null,
    });

    const po = yield* rpc.createPurchaseOrder({
      type: "stocked_product",
      supplierCode,
      lines: [{ partId: tape!.id, quantity: 60, price: 2 }],
    });
    const poLineId = po.lines[0]!.id;
    const rack = yield* fixtures.referenceCode("location", zz("L"));
    const receive = (locationCode: string) =>
      rpc.receiveGoods({ poNo: po.poNo, lines: [{ poLineId, quantity: 60, locationCode }] });
    yield* receive("ZZNOWHERE").pipe(refusedAs("UnknownReference"));
    yield* receive(rack);
    const pallets = yield* sql`
        SELECT quantity::float8 AS quantity, location_code AS at FROM pallets
        WHERE part_id = ${tape!.id}
      `;
    expect(pallets).toEqual([{ quantity: 60, at: rack }]);
  });
});
