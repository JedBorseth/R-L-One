import { expect, layer } from "@effect/vitest";
import {
  DeliveryScheduleRpcs,
  DespatchRpcs,
  type FreightMethod,
  FreightRpcs,
  InvoiceRpcs,
  type IsoDate,
  type UpdateFreightSettingsPayload,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { FreightHandlers } from "../src/freight/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { ScheduleHandlers } from "../src/transport/scheduleHandlers.ts";
import { asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

/**
 * Freight on a despatch (docs/transport.md, "Freight"). The method is one company-wide
 * setting, so every test that changes it runs `rolledBack`: other test files despatching at
 * the same time never see it.
 */

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

const clients = Effect.gen(function* () {
  return {
    freight: yield* RpcTest.makeClient(FreightRpcs),
    despatch: yield* RpcTest.makeClient(DespatchRpcs),
    invoices: yield* RpcTest.makeClient(InvoiceRpcs),
  };
});

const SETTINGS: UpdateFreightSettingsPayload = {
  method: "none",
  singleWallCost: 0,
  doubleWallCost: 0,
  singleWallQty: 0,
  doubleWallQty: 0,
  palletLengthIn: 48,
  palletWidthIn: 40,
};

const useMethod = (method: FreightMethod, costs: Partial<UpdateFreightSettingsPayload> = {}) =>
  Effect.gen(function* () {
    const { freight } = yield* clients;
    return yield* freight.updateFreightSettings({ ...SETTINGS, ...costs, method });
  });

/**
 * A customer that ticks Apply Delivery Charge (unless told not to), with a 5% tax code, a
 * finished part on a 1,000-off order line at 2.00 each and 1,000 in stock.
 */
const shipment = (
  options: {
    applyDeliveryCharge?: boolean;
    deliveryCode?: string;
    zoneCode?: string;
    postcode?: string;
    address?: { postcode: string; zoneCode?: string };
    doubleWall?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
    yield* sql`
      UPDATE customers
      SET apply_delivery_charge = ${options.applyDeliveryCharge ?? true},
          delivery_code = ${options.deliveryCode ?? null}, zone_code = ${options.zoneCode ?? null},
          postcode = ${options.postcode ?? ""}
      WHERE code = ${customerCode}
    `;
    const { specVersionId } = yield* fixtures.spec(customerCode);
    if (options.doubleWall) {
      const supplierCode = yield* fixtures.supplier();
      const [material] = yield* sql`
        INSERT INTO materials (grade, description, board_type)
        VALUES (${zz("G")}, 'Test double wall', 'double') RETURNING id
      `.pipe(Effect.flatMap(decodeIds));
      const supplierMaterialId = yield* fixtures.supplies(supplierCode, material!.id);
      yield* sql`
        UPDATE spec_versions SET supplier_material_id = ${supplierMaterialId}
        WHERE id = ${specVersionId}
      `;
    }
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    let addressId: number | null = null;
    if (options.address) {
      const [row] = yield* sql`
        INSERT INTO delivery_addresses (customer_code, number, name, address_lines, city,
                                        region, postcode, zone_code)
        VALUES (${customerCode}, 1, 'ZZ Depot', ${["1 ZZ Road"]}, 'Testville', 'BC',
                ${options.address.postcode}, ${options.address.zoneCode ?? null})
        RETURNING id
      `.pipe(Effect.flatMap(decodeIds));
      addressId = row!.id;
    }
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po, delivery_address_id)
      VALUES (${orderNo}, ${customerCode}, 'PO-ZZ1', ${addressId})
    `;
    const [line] = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     price_unit_code, cost_price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_and_works', 1000, 2, 'EAC', 0.5, '2026-12-01')
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity: 1000,
      unitCost: 0.4,
      reference: "test stock",
      worksOrderNo: null,
    });
    return { customerCode, lineId: line!.id, addressId };
  }).pipe(Effect.orDie);

/** A unit priced per pallet, and a lot unit (one price whatever the quantity). */
const units = Effect.gen(function* () {
  return {
    pallet: yield* fixtures.referenceCode("unit", zz("UP"), { unitType: "pallet", perValue: 1 }),
    lot: yield* fixtures.referenceCode("unit", zz("UL"), { unitType: "quantity", perValue: 0 }),
  };
});

const priced = (kind: "delivery_code" | "zone", price: number, priceUnit: string) =>
  fixtures.referenceCode(kind, zz(kind === "zone" ? "Z" : "D"), { price, priceUnit });

layer(
  testLayer(Layer.mergeAll(FreightHandlers, DespatchHandlers, InvoiceHandlers, ScheduleHandlers)),
)("freight", (it) => {
  it.effect("highlights a post code's rows on the delivery schedule, and zones them", () =>
    rolledBack(
      Effect.gen(function* () {
        const { freight } = yield* clients;
        const schedule = yield* RpcTest.makeClient(DeliveryScheduleRpcs);
        const zone = yield* fixtures.referenceCode("zone", zz("Z"));
        const accountZone = yield* fixtures.referenceCode("zone", zz("Z"));
        const prefix = zz("Q").slice(0, 6);
        yield* freight.saveDeliveryPostCode({
          postcode: prefix,
          allCodes: true,
          zoneCode: zone,
          colour: "orange",
        });
        // An account in no zone takes its post code's; one with a zone keeps it.
        const plain = yield* shipment({ postcode: `${prefix}1` });
        const zoned = yield* shipment({ postcode: `${prefix}2`, zoneCode: accountZone });
        const none = yield* shipment({ postcode: "ZZ0" });
        const rows = yield* schedule.deliverySchedule({
          from: "2026-12-01" as IsoDate,
          to: "2026-12-01" as IsoDate,
        });
        const row = (lineId: number) => rows.find((r) => r.salesOrderLineId === lineId);
        expect(row(plain.lineId)).toMatchObject({ zoneCode: zone, postcodeColour: "orange" });
        expect(row(zoned.lineId)).toMatchObject({
          zoneCode: accountZone,
          postcodeColour: "orange",
        });
        expect(row(none.lineId)).toMatchObject({ zoneCode: null, postcodeColour: null });
        const byDay = yield* schedule.deliveryScheduleByDay({ from: "2026-12-01" as IsoDate });
        const dayRow = byDay
          .flatMap((d) => d.rows)
          .find((r) => r.salesOrderLineId === plain.lineId);
        expect(dayRow?.postcodeColour).toBe("orange");
      }),
    ),
  );

  it.effect("adds no freight while the method is No automatic freight, the default", () =>
    rolledBack(
      Effect.gen(function* () {
        const { freight, despatch, invoices } = yield* clients;
        const { lot } = yield* units;
        const deliveryCode = yield* priced("delivery_code", 40, lot);
        const s = yield* shipment({ deliveryCode });
        const proposed = yield* freight.proposeDespatchFreight({
          customerCode: s.customerCode,
          lines: [{ salesOrderLineId: s.lineId, quantity: 1000 }],
        });
        expect(proposed.proposal).toBeNull();
        expect(proposed.reason).toContain("No automatic freight");

        const note = yield* despatch.createDespatch({
          customerCode: s.customerCode,
          lines: [{ salesOrderLineId: s.lineId, quantity: 1000 }],
        });
        expect(note.freight).toBeNull();
        const invoice = yield* invoices.getInvoice({ invoiceNo: note.invoiceNo! });
        expect(invoice.lines.filter((l) => l.isCharge)).toEqual([]);
        expect(invoice.goodsTotal).toBe(2000);
      }),
    ),
  );

  it.effect(
    "charges the delivery code's price for an account that ticks Apply Delivery Charge",
    () =>
      rolledBack(
        Effect.gen(function* () {
          const { freight, despatch, invoices } = yield* clients;
          yield* useMethod("delivery_code");
          const { lot } = yield* units;
          const deliveryCode = yield* priced("delivery_code", 40, lot);

          const s = yield* shipment({ deliveryCode });
          const proposed = yield* freight.proposeDespatchFreight({
            customerCode: s.customerCode,
            lines: [{ salesOrderLineId: s.lineId, quantity: 1000 }],
          });
          expect(proposed.proposal).toMatchObject({ method: "delivery_code", amount: 40 });
          expect(proposed.proposal?.basis).toContain(`Delivery code ${deliveryCode}`);

          const note = yield* despatch.createDespatch({
            customerCode: s.customerCode,
            lines: [{ salesOrderLineId: s.lineId, quantity: 1000 }],
          });
          expect(note.freight).toMatchObject({ method: "delivery_code", amount: 40 });
          const invoice = yield* invoices.getInvoice({ invoiceNo: note.invoiceNo! });
          const charge = invoice.lines.find((l) => l.isCharge);
          expect(charge).toMatchObject({ goodsValue: 40, taxValue: 2, quantity: 1 });
          expect(charge?.description).toContain("Freight");
          expect(invoice.goodsTotal).toBe(2040);
          expect(invoice.chargesTotal).toBe(40);

          // Without the tick there is no freight, whatever the method.
          const untick = yield* shipment({ deliveryCode, applyDeliveryCharge: false });
          const none = yield* despatch.createDespatch({
            customerCode: untick.customerCode,
            lines: [{ salesOrderLineId: untick.lineId, quantity: 1000 }],
          });
          expect(none.freight).toBeNull();
          const noCode = yield* freight.proposeDespatchFreight({
            customerCode: (yield* shipment()).customerCode,
            lines: [{ salesOrderLineId: untick.lineId, quantity: 1 }],
          });
          expect(noCode.reason).toContain("delivery code");
        }),
      ),
  );

  it.effect("charges the zone of the delivery post code, per pallet", () =>
    rolledBack(
      Effect.gen(function* () {
        const { freight, despatch } = yield* clients;
        yield* useMethod("zone");
        const { pallet, lot } = yield* units;
        const zone = yield* priced("zone", 12.5, pallet);
        const otherZone = yield* priced("zone", 99, lot);
        // A prefix covering every code that starts with it, and one exact code with its
        // own price. Both are made up and removed by the roll back.
        const prefix = `Z${zz("").slice(2, 5)}`;
        yield* freight.saveDeliveryPostCode({ postcode: prefix, allCodes: true, zoneCode: zone });
        yield* freight.saveDeliveryPostCode({
          postcode: `${prefix} 9Z9`,
          zoneCode: otherZone,
          price: 30,
          priceUnit: lot,
        });

        const s = yield* shipment({ address: { postcode: `${prefix} 1A1` } });
        const proposed = yield* freight.proposeDespatchFreight({
          customerCode: s.customerCode,
          deliveryAddressId: s.addressId,
          lines: [{ salesOrderLineId: s.lineId, quantity: 1000 }],
          palletCount: 3,
        });
        expect(proposed.proposal).toMatchObject({ method: "zone", amount: 37.5 });
        expect(proposed.proposal?.basis).toContain(`Zone ${zone} from post code ${prefix}`);

        // Per pallet needs the pallets.
        const noPallets = yield* freight.proposeDespatchFreight({
          customerCode: s.customerCode,
          deliveryAddressId: s.addressId,
          lines: [{ salesOrderLineId: s.lineId, quantity: 1000 }],
        });
        expect(noPallets.proposal).toBeNull();
        expect(noPallets.reason).toContain("pallets");

        const note = yield* despatch.createDespatch({
          customerCode: s.customerCode,
          lines: [{ salesOrderLineId: s.lineId, quantity: 400, palletCount: 2 }],
        });
        expect(note.freight).toMatchObject({ method: "zone", amount: 25 });

        // The exact post code's own price comes before the zone's.
        const exact = yield* shipment({ address: { postcode: `${prefix}9z9` } });
        const own = yield* freight.proposeDespatchFreight({
          customerCode: exact.customerCode,
          deliveryAddressId: exact.addressId,
          lines: [{ salesOrderLineId: exact.lineId, quantity: 1000 }],
        });
        expect(own.proposal).toMatchObject({ amount: 30 });

        // A post code in no zone falls back to the address's own zone.
        const unmapped = yield* shipment({
          address: { postcode: "ZZ0 0ZZ", zoneCode: otherZone },
        });
        const fallback = yield* freight.proposeDespatchFreight({
          customerCode: unmapped.customerCode,
          deliveryAddressId: unmapped.addressId,
          lines: [{ salesOrderLineId: unmapped.lineId, quantity: 1000 }],
        });
        expect(fallback.proposal).toMatchObject({ amount: 99 });
      }),
    ),
  );

  it.effect("works a delivery out from the zone rate card", () =>
    rolledBack(
      Effect.gen(function* () {
        const { freight, despatch } = yield* clients;
        const zone = yield* fixtures.referenceCode("zone", zz("Z"));
        const far = yield* fixtures.referenceCode("zone", zz("Z"));
        const prefix = `Z${zz("").slice(2, 5)}`;
        yield* freight.saveDeliveryPostCode({ postcode: prefix, allCodes: true, zoneCode: far });
        const band = { heavy: null, rush: null };
        yield* freight.saveFreightZone({
          zoneCode: zone,
          ratePer: "pallet",
          minimum: 70,
          cities: ["Test-Ville", "ZZ St. Town"],
          rates: [
            { fromPallets: 1, standard: 40, heavy: null, rush: 60 },
            { fromPallets: 4, standard: 30, ...band },
          ],
        });
        const farZone = {
          zoneCode: far,
          ratePer: "trip" as const,
          minimum: 0,
          cities: ["ZZ Far"],
          rates: [{ fromPallets: 1, standard: 500, ...band }],
        };
        yield* freight.saveFreightZone(farZone);
        // A city is in one zone, and a zone's rates start at different pallets.
        expect(
          yield* Effect.flip(freight.saveFreightZone({ ...farZone, cities: ["testville"] })),
        ).toMatchObject({
          _tag: "ValidationFailed",
          message: `Test-Ville is already in zone ${zone}`,
        });
        expect(
          yield* Effect.flip(
            freight.saveFreightZone({ ...farZone, rates: [farZone.rates[0]!, farZone.rates[0]!] }),
          ),
        ).toMatchObject({ _tag: "ValidationFailed" });

        // By city; the post code comes first; the account's zone comes last.
        const s = yield* shipment({ address: { postcode: "" } });
        const to = { customerCode: s.customerCode, deliveryAddressId: s.addressId };
        expect(yield* freight.proposeFreight({ ...to, pallets: 3 })).toMatchObject({
          zoneCode: zone,
          amount: 120,
          reason: "",
        });
        expect(yield* freight.proposeFreight({ ...to, pallets: 1 })).toMatchObject({ amount: 70 });
        expect(yield* freight.proposeFreight({ ...to, pallets: 2, service: "rush" })).toMatchObject(
          { amount: 120 },
        );
        const coded = yield* shipment({ address: { postcode: `${prefix} 1A1` } });
        expect(
          yield* freight.proposeFreight({
            customerCode: coded.customerCode,
            deliveryAddressId: coded.addressId,
          }),
        ).toMatchObject({ zoneCode: far, amount: 500 });
        const account = yield* shipment({ zoneCode: far });
        expect(yield* freight.proposeFreight({ customerCode: account.customerCode })).toMatchObject(
          { zoneCode: far, amount: 500 },
        );
        const nowhere = yield* freight.proposeFreight({
          customerCode: (yield* shipment()).customerCode,
        });
        expect(nowhere).toMatchObject({ zoneCode: null, amount: null });

        // As the freight method, with fuel, on a shipment; the bracket is the shipment's.
        yield* useMethod("rate_card", { fuelPct: 10 });
        const note = yield* despatch.createDespatch({
          customerCode: s.customerCode,
          lines: [{ salesOrderLineId: s.lineId, quantity: 400, palletCount: 4 }],
        });
        expect(note.freight).toMatchObject({ method: "rate_card", amount: 132 });

        // An order that already bills freight as a charge is not charged twice.
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          INSERT INTO sales_order_charges (order_no, description, value)
          SELECT order_no, 'Freight: ZZ', 50 FROM sales_order_lines WHERE id = ${s.lineId}
        `;
        const again = yield* freight.proposeDespatchFreight({
          customerCode: s.customerCode,
          deliveryAddressId: s.addressId,
          lines: [{ salesOrderLineId: s.lineId, quantity: 100, palletCount: 1 }],
        });
        expect(again.proposal).toBeNull();
        expect(again.reason).toContain("already bills freight");
        // Nor one billed as the freight charge item, whatever it is called.
        const item = yield* fixtures.referenceCode("charge_type", zz("CH"), {
          quoteCharges: ["freight"],
        });
        yield* sql`
          UPDATE sales_order_charges SET description = 'ZZ delivered', charge_type = ${item}
          WHERE order_no = (SELECT order_no FROM sales_order_lines WHERE id = ${s.lineId})
        `;
        expect(
          (yield* freight.proposeDespatchFreight({
            customerCode: s.customerCode,
            deliveryAddressId: s.addressId,
            lines: [{ salesOrderLineId: s.lineId, quantity: 100, palletCount: 1 }],
          })).reason,
        ).toContain("already bills freight");

        // The rates are prices: hidden from, and not changed by, someone who can't see them.
        yield* asRoles(["purchasing"])(
          Effect.gen(function* () {
            expect((yield* freight.getFreightRateCard()).zones).toEqual([]);
            expect(yield* freight.proposeFreight({ ...to, pallets: 3 })).toMatchObject({
              amount: null,
              basis: "",
            });
          }),
        );
        yield* freight.deleteFreightZone({ zoneCode: far });
        expect((yield* freight.getFreightRateCard()).zones.map((z) => z.zoneCode)).not.toContain(
          far,
        );
      }),
    ),
  );

  it.effect("prices a load by weight and volume in the unit of the price", () =>
    rolledBack(
      Effect.gen(function* () {
        const { freight } = yield* clients;
        yield* useMethod("delivery_code");
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          UPDATE reference_codes SET attributes = '{"unitType":"weight","perValue":1000}'
          WHERE kind = 'unit' AND code = 'TNE'
        `;
        // A shipment is weighed in pounds and measured in cubic feet.
        for (const [unit, price, amount, basis] of [
          ["LB", 0.1, 100, "1,000 lb"],
          ["KG", 0.1, 45.36, "453.59 kg"],
          ["LTR", 0.01, 28.32, "2,831.68 litres"],
          // The old system's table has a tonne as 1,000 (kg); the price is for one.
          ["TNE", 100, 45.36, "0.45 tonnes"],
        ] as const) {
          const s = yield* shipment({
            deliveryCode: yield* priced("delivery_code", price, unit),
          });
          const { proposal } = yield* freight.proposeDespatchFreight({
            customerCode: s.customerCode,
            lines: [{ salesOrderLineId: s.lineId, quantity: 1000 }],
            grossWeight: 1000,
            volume: 100,
          });
          expect(proposal).toMatchObject({ amount });
          expect(proposal?.basis).toContain(basis);
        }
      }),
    ),
  );

  it.effect("charges the default delivery cost per pallet, double wall at its own cost", () =>
    rolledBack(
      Effect.gen(function* () {
        const { freight, despatch } = yield* clients;
        const settings = yield* useMethod("default_cost", {
          singleWallCost: 20,
          doubleWallCost: 35,
          singleWallQty: 320,
          doubleWallQty: 160,
        });
        expect(settings).toMatchObject({ singleWallCost: 20, doubleWallQty: 160 });

        const single = yield* shipment();
        const note = yield* despatch.createDespatch({
          customerCode: single.customerCode,
          palletCount: 2,
          lines: [{ salesOrderLineId: single.lineId, quantity: 1000 }],
        });
        expect(note.freight).toMatchObject({ method: "default_cost", amount: 40 });

        const double = yield* shipment({ doubleWall: true });
        const proposed = yield* freight.proposeDespatchFreight({
          customerCode: double.customerCode,
          lines: [{ salesOrderLineId: double.lineId, quantity: 1000, palletCount: 2 }],
        });
        expect(proposed.proposal).toMatchObject({ amount: 70 });
        expect(proposed.proposal?.basis).toContain("double wall");

        // Pallets typed on one line of two are not the shipment's: no freight is shown until
        // the rest are known, and the BOL's counts the other line's stock pallet.
        const sql = yield* SqlClient.SqlClient;
        const partly = yield* shipment();
        const [other] = yield* sql`
          INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                         price_unit_code, cost_price, due_on)
          SELECT order_no, 2, part_id, order_type, 500, price, price_unit_code, cost_price, due_on
          FROM sales_order_lines WHERE id = ${partly.lineId}
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds));
        const lines = [
          { salesOrderLineId: partly.lineId, quantity: 500, palletCount: 3 },
          { salesOrderLineId: other!.id, quantity: 500 },
        ];
        const unknown = yield* freight.proposeDespatchFreight({
          customerCode: partly.customerCode,
          lines,
        });
        expect(unknown.proposal).toBeNull();
        expect(unknown.reason).toContain("every line");
        const shipped = yield* despatch.createDespatch({
          customerCode: partly.customerCode,
          lines,
        });
        expect(shipped.freight).toMatchObject({ amount: 80 });
      }),
    ),
  );

  it.effect("lets staff change or remove the freight while the invoice is pending", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { despatch, invoices } = yield* clients;
        yield* useMethod("delivery_code");
        const { lot } = yield* units;
        const deliveryCode = yield* priced("delivery_code", 40, lot);

        // Typed on the despatch dialog: that line instead of the proposal.
        const typed = yield* shipment({ deliveryCode });
        const manual = yield* despatch.createDespatch({
          customerCode: typed.customerCode,
          freight: { description: "Freight to ZZ", amount: 55 },
          lines: [{ salesOrderLineId: typed.lineId, quantity: 1000 }],
        });
        expect(manual.freight).toEqual({
          method: "manual",
          description: "Freight to ZZ",
          amount: 55,
        });

        // Removed on the dialog: none, even though the method gives one.
        const removed = yield* shipment({ deliveryCode });
        const none = yield* despatch.createDespatch({
          customerCode: removed.customerCode,
          freight: null,
          lines: [{ salesOrderLineId: removed.lineId, quantity: 1000 }],
        });
        expect(none.freight).toBeNull();

        // Changed, removed and worked out again from the despatch page.
        const changed = yield* despatch.setDespatchFreight({
          despatchNo: none.despatchNo,
          freight: { description: "Freight (agreed)", amount: 25 },
        });
        expect(changed.freight).toMatchObject({ method: "manual", amount: 25 });
        let invoice = yield* invoices.getInvoice({ invoiceNo: none.invoiceNo! });
        expect(invoice.lines.filter((l) => l.isCharge).map((l) => l.goodsValue)).toEqual([25]);
        expect(invoice.goodsTotal).toBe(2025);

        const again = yield* despatch.setDespatchFreight({ despatchNo: none.despatchNo });
        expect(again.freight).toMatchObject({ method: "delivery_code", amount: 40 });
        invoice = yield* invoices.getInvoice({ invoiceNo: none.invoiceNo! });
        expect(invoice.lines.filter((l) => l.isCharge).map((l) => l.goodsValue)).toEqual([40]);

        const gone = yield* despatch.setDespatchFreight({
          despatchNo: none.despatchNo,
          freight: null,
        });
        expect(gone.freight).toBeNull();
        invoice = yield* invoices.getInvoice({ invoiceNo: none.invoiceNo! });
        expect(invoice.lines.filter((l) => l.isCharge)).toEqual([]);
        expect(invoice.goodsTotal).toBe(2000);

        // Once the invoice is issued the freight can't change here.
        yield* sql`UPDATE invoices SET status = 'issued' WHERE invoice_no = ${manual.invoiceNo}`;
        const refused = yield* despatch
          .setDespatchFreight({ despatchNo: manual.despatchNo, freight: null })
          .pipe(Effect.flip);
        expect(refused._tag).toBe("InvalidState");

        // Staff without prices.view see that there is freight, not how much.
        const blind = yield* despatch
          .getDespatch({ despatchNo: manual.despatchNo })
          .pipe(asRoles(["purchasing"]));
        expect(blind.freight).toMatchObject({ method: "manual", amount: null });
      }),
    ),
  );

  it.effect("keeps post codes mapped to zones, upper case without spaces", () =>
    rolledBack(
      Effect.gen(function* () {
        const { freight } = yield* clients;
        const { pallet } = yield* units;
        const zone = yield* priced("zone", 10, pallet);
        const code = `Z${zz("").slice(2, 7)}`;
        const saved = yield* freight.saveDeliveryPostCode({
          postcode: `${code.slice(0, 3).toLowerCase()} ${code.slice(3)}`,
          zoneCode: zone,
          colour: "green",
        });
        expect(saved).toMatchObject({
          postcode: code,
          allCodes: false,
          zoneCode: zone,
          price: null,
          colour: "green",
        });
        expect((yield* freight.listDeliveryPostCodes()).map((p) => p.postcode)).toContain(code);

        // New never replaces a post code already listed.
        const again = yield* freight
          .saveDeliveryPostCode({ postcode: code, zoneCode: zone, colour: "blue", create: true })
          .pipe(Effect.flip);
        expect(again._tag).toBe("AlreadyExists");
        const listed = (yield* freight.listDeliveryPostCodes()).find((p) => p.postcode === code);
        expect(listed?.colour).toBe("green");

        const unknown = yield* freight
          .saveDeliveryPostCode({ postcode: code, zoneCode: "ZZNOZONE" })
          .pipe(Effect.flip);
        expect(unknown._tag).toBe("UnknownReference");
        const halfPriced = yield* freight
          .saveDeliveryPostCode({ postcode: code, zoneCode: zone, price: 5 })
          .pipe(Effect.flip);
        expect(halfPriced._tag).toBe("ValidationFailed");

        yield* freight.deleteDeliveryPostCode({ postcode: code });
        const missing = yield* freight.deleteDeliveryPostCode({ postcode: code }).pipe(Effect.flip);
        expect(missing._tag).toBe("NotFound");
      }),
    ),
  );
});
