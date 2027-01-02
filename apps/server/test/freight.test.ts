import { expect } from "@effect/vitest";
import type { FreightMethod, IsoDate, UpdateFreightSettingsPayload } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { deliveryAddress, intoStock, newItem, salesOrder } from "./records.ts";
import {
  asRoles,
  type Columns,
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
 * Freight on a despatch (docs/transport.md, "Freight"). The method is one company-wide
 * setting, so every test that changes it runs `rolledBack`: other test files despatching at
 * the same time never see it.
 */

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
  rpc.updateFreightSettings({ ...SETTINGS, ...costs, method });

/**
 * A customer that ticks Apply Delivery Charge, with any other columns of theirs, whose order of
 * 1,000 at 2.00 each (5% tax) is in stock; it goes to `address` if they have one. Freight is
 * proposed for, and the BOL made of, all of it unless told otherwise.
 */
const shipment = (customer: Columns = {}, address?: Columns, version: Columns = {}) =>
  Effect.gen(function* () {
    const { customerCode, partId } = yield* newItem({
      customer: { applyDeliveryCharge: true, ...customer },
      version,
    });
    const deliveryAddressId = address && (yield* deliveryAddress(customerCode, 1, address));
    const to = { customerCode, ...(deliveryAddressId && { deliveryAddressId }) };
    const { orderNo, lineId } = yield* salesOrder(
      customerCode,
      [{ partId, quantity: 1000, price: 2 }],
      { deliveryAddressId },
    );
    yield* intoStock(partId, 1000);
    const all = { salesOrderLineId: lineId, quantity: 1000 };
    const propose = (
      line: { readonly quantity?: number; readonly palletCount?: number } = {},
      more: Partial<Parameters<typeof rpc.proposeDespatchFreight>[0]> = {},
    ) => rpc.proposeDespatchFreight({ ...to, lines: [{ ...all, ...line }], ...more });
    const ship = (
      line: { readonly quantity?: number; readonly palletCount?: number } = {},
      more: Partial<Parameters<typeof rpc.createDespatch>[0]> = {},
    ) => rpc.createDespatch({ customerCode, lines: [{ ...all, ...line }], ...more });
    return { to, customerCode, partId, orderNo, lineId, propose, ship };
  });

/** A unit priced per pallet, and a lot unit (one price whatever the quantity). */
const perPallet = Effect.suspend(() =>
  fixtures.referenceCode("unit", zz("UP"), { unitType: "pallet", perValue: 1 }),
);
const perLot = Effect.suspend(() =>
  fixtures.referenceCode("unit", zz("UL"), { unitType: "quantity", perValue: 0 }),
);

const priced = (kind: "delivery_code" | "zone", price: number, priceUnit: string) =>
  fixtures.referenceCode(kind, zz(kind === "zone" ? "Z" : "D"), { price, priceUnit });

/** An invoice's charges, and what its goods come to with them. */
const billed = (invoiceNo: number | null) =>
  Effect.map(rpc.getInvoice({ invoiceNo: invoiceNo! }), (invoice) => ({
    charges: invoice.lines.filter((l) => l.isCharge).map((l) => l.goodsValue),
    goodsTotal: invoice.goodsTotal,
  }));

suite("freight", (it) => {
  it.rolledBack(
    "highlights a post code's rows on the delivery schedule, and zones them",
    function* () {
      const zone = yield* fixtures.referenceCode("zone", zz("Z"));
      const accountZone = yield* fixtures.referenceCode("zone", zz("Z"));
      const prefix = zz("Q").slice(0, 6);
      yield* rpc.saveDeliveryPostCode({
        postcode: prefix,
        allCodes: true,
        zoneCode: zone,
        colour: "orange",
      });
      // An account in no zone takes its post code's; one with a zone keeps it.
      const plain = yield* shipment({ postcode: `${prefix}1` });
      const zoned = yield* shipment({ postcode: `${prefix}2`, zoneCode: accountZone });
      const none = yield* shipment({ postcode: "ZZ0" });
      const rows = yield* rpc.deliverySchedule({
        from: "2026-12-01" as IsoDate,
        to: "2026-12-01" as IsoDate,
      });
      const row = (lineId: number) => rows.find((r) => r.salesOrderLineId === lineId);
      expect(row(plain.lineId)).toMatchObject({ zoneCode: zone, postcodeColour: "orange" });
      expect(row(zoned.lineId)).toMatchObject({ zoneCode: accountZone, postcodeColour: "orange" });
      expect(row(none.lineId)).toMatchObject({ zoneCode: null, postcodeColour: null });
      const byDay = yield* rpc.deliveryScheduleByDay({ from: "2026-12-01" as IsoDate });
      const dayRow = byDay.flatMap((d) => d.rows).find((r) => r.salesOrderLineId === plain.lineId);
      expect(dayRow?.postcodeColour).toBe("orange");
    },
  );

  it.rolledBack(
    "adds no freight while the method is No automatic freight, the default",
    function* () {
      const deliveryCode = yield* priced("delivery_code", 40, yield* perLot);
      const s = yield* shipment({ deliveryCode });
      expect(yield* s.propose()).toMatchObject({
        proposal: null,
        reason: expect.stringContaining("No automatic freight"),
      });

      const note = yield* s.ship();
      expect(note.freight).toBeNull();
      expect(yield* billed(note.invoiceNo)).toEqual({ charges: [], goodsTotal: 2000 });
    },
  );

  it.rolledBack(
    "charges the delivery code's price for an account that ticks Apply Delivery Charge",
    function* () {
      yield* useMethod("delivery_code");
      const deliveryCode = yield* priced("delivery_code", 40, yield* perLot);

      const s = yield* shipment({ deliveryCode });
      expect((yield* s.propose()).proposal).toMatchObject({
        method: "delivery_code",
        amount: 40,
        basis: expect.stringContaining(`Delivery code ${deliveryCode}`),
      });

      const note = yield* s.ship();
      expect(note.freight).toMatchObject({ method: "delivery_code", amount: 40 });
      const invoice = yield* rpc.getInvoice({ invoiceNo: note.invoiceNo! });
      expect(invoice.lines.find((l) => l.isCharge)).toMatchObject({
        goodsValue: 40,
        taxValue: 2,
        quantity: 1,
        description: expect.stringContaining("Freight"),
      });
      expect(invoice).toMatchObject({ goodsTotal: 2040, chargesTotal: 40 });

      // Without the tick there is no freight, whatever the method.
      const untick = yield* shipment({ deliveryCode, applyDeliveryCharge: false });
      expect((yield* untick.ship()).freight).toBeNull();
      const noCode = yield* (yield* shipment()).propose();
      expect(noCode.reason).toContain("delivery code");
    },
  );

  it.rolledBack("charges the zone of the delivery post code, per pallet", function* () {
    yield* useMethod("zone");
    const lot = yield* perLot;
    const zone = yield* priced("zone", 12.5, yield* perPallet);
    const otherZone = yield* priced("zone", 99, lot);
    // A prefix covering every code that starts with it, and one exact code with its
    // own price. Both are made up and removed by the roll back.
    const prefix = `Z${zz("").slice(2, 5)}`;
    yield* rpc.saveDeliveryPostCode({ postcode: prefix, allCodes: true, zoneCode: zone });
    yield* rpc.saveDeliveryPostCode({
      postcode: `${prefix} 9Z9`,
      zoneCode: otherZone,
      price: 30,
      priceUnit: lot,
    });

    const s = yield* shipment({}, { postcode: `${prefix} 1A1` });
    expect((yield* s.propose({}, { palletCount: 3 })).proposal).toMatchObject({
      method: "zone",
      amount: 37.5,
      basis: expect.stringContaining(`Zone ${zone} from post code ${prefix}`),
    });

    // Per pallet needs the pallets.
    expect(yield* s.propose()).toMatchObject({
      proposal: null,
      reason: expect.stringContaining("pallets"),
    });

    const note = yield* s.ship({ quantity: 400, palletCount: 2 });
    expect(note.freight).toMatchObject({ method: "zone", amount: 25 });

    // The exact post code's own price comes before the zone's.
    const exact = yield* shipment({}, { postcode: `${prefix}9z9` });
    expect((yield* exact.propose()).proposal).toMatchObject({ amount: 30 });

    // A post code in no zone falls back to the address's own zone.
    const unmapped = yield* shipment({}, { postcode: "ZZ0 0ZZ", zoneCode: otherZone });
    expect((yield* unmapped.propose()).proposal).toMatchObject({ amount: 99 });
  });

  it.rolledBack("works a delivery out from the zone rate card", function* () {
    const zone = yield* fixtures.referenceCode("zone", zz("Z"));
    const far = yield* fixtures.referenceCode("zone", zz("Z"));
    const prefix = `Z${zz("").slice(2, 5)}`;
    yield* rpc.saveDeliveryPostCode({ postcode: prefix, allCodes: true, zoneCode: far });
    const band = { heavy: null, rush: null };
    yield* rpc.saveFreightZone({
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
    yield* rpc.saveFreightZone(farZone);
    // A city is in one zone, and a zone's rates start at different pallets.
    yield* rpc
      .saveFreightZone({ ...farZone, cities: ["testville"] })
      .pipe(refusedAs("ValidationFailed", { message: `Test-Ville is already in zone ${zone}` }));
    yield* rpc
      .saveFreightZone({ ...farZone, rates: [farZone.rates[0]!, farZone.rates[0]!] })
      .pipe(refusedAs("ValidationFailed"));

    // By city; the post code comes first; the account's zone comes last.
    const s = yield* shipment({}, { postcode: "" });
    expect(yield* rpc.proposeFreight({ ...s.to, pallets: 3 })).toMatchObject({
      zoneCode: zone,
      amount: 120,
      reason: "",
    });
    expect((yield* rpc.proposeFreight({ ...s.to, pallets: 1 })).amount).toBe(70);
    expect((yield* rpc.proposeFreight({ ...s.to, pallets: 2, service: "rush" })).amount).toBe(120);
    const coded = yield* shipment({}, { postcode: `${prefix} 1A1` });
    expect(yield* rpc.proposeFreight(coded.to)).toMatchObject({ zoneCode: far, amount: 500 });
    const account = yield* shipment({ zoneCode: far });
    expect(yield* rpc.proposeFreight(account.to)).toMatchObject({ zoneCode: far, amount: 500 });
    const nowhere = yield* rpc.proposeFreight((yield* shipment()).to);
    expect(nowhere).toMatchObject({ zoneCode: null, amount: null });

    // As the freight method, with fuel, on a shipment; the bracket is the shipment's.
    yield* useMethod("rate_card", { fuelPct: 10 });
    const note = yield* s.ship({ quantity: 400, palletCount: 4 });
    expect(note.freight).toMatchObject({ method: "rate_card", amount: 132 });

    // An order that already bills freight as a charge is not charged twice.
    const { orderNo } = s;
    yield* insert("sales_order_charges", { orderNo, description: "Freight: ZZ", value: 50 });
    const alreadyBilled = {
      proposal: null,
      reason: expect.stringContaining("already bills freight"),
    };
    expect(yield* s.propose({ quantity: 100, palletCount: 1 })).toMatchObject(alreadyBilled);
    // Nor one billed as the freight charge item, whatever it is called.
    const chargeType = yield* fixtures.referenceCode("charge_type", zz("CH"), {
      quoteCharges: ["freight"],
    });
    const item = { description: "ZZ delivered", chargeType };
    yield* update("sales_order_charges", { orderNo }, item);
    expect(yield* s.propose({ quantity: 100, palletCount: 1 })).toMatchObject(alreadyBilled);

    // The rates are prices: hidden from, and not changed by, someone who can't see them.
    yield* asRoles(["purchasing"])(
      Effect.gen(function* () {
        expect((yield* rpc.getFreightRateCard()).zones).toEqual([]);
        expect(yield* rpc.proposeFreight({ ...s.to, pallets: 3 })).toMatchObject({
          amount: null,
          basis: "",
        });
      }),
    );
    yield* rpc.deleteFreightZone({ zoneCode: far });
    expect((yield* rpc.getFreightRateCard()).zones.map((z) => z.zoneCode)).not.toContain(far);
  });

  it.rolledBack("prices a load by weight and volume in the unit of the price", function* () {
    yield* useMethod("delivery_code");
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
      const deliveryCode = yield* priced("delivery_code", price, unit);
      const s = yield* shipment({ deliveryCode });
      const { proposal } = yield* s.propose({}, { grossWeight: 1000, volume: 100 });
      expect(proposal).toMatchObject({ amount, basis: expect.stringContaining(basis) });
    }
  });

  it.rolledBack(
    "charges the default delivery cost per pallet, double wall at its own cost",
    function* () {
      const settings = yield* useMethod("default_cost", {
        singleWallCost: 20,
        doubleWallCost: 35,
        singleWallQty: 320,
        doubleWallQty: 160,
      });
      expect(settings).toMatchObject({ singleWallCost: 20, doubleWallQty: 160 });

      const note = yield* (yield* shipment()).ship({}, { palletCount: 2 });
      expect(note.freight).toMatchObject({ method: "default_cost", amount: 40 });

      const grade = { grade: zz("G"), description: "Test double wall", boardType: "double" };
      const materialId = yield* insert("materials", grade);
      const supplierMaterialId = yield* fixtures.supplies(yield* fixtures.supplier(), materialId);
      const double = yield* shipment({}, undefined, { supplierMaterialId });
      expect((yield* double.propose({ palletCount: 2 })).proposal).toMatchObject({
        amount: 70,
        basis: expect.stringContaining("double wall"),
      });

      // Pallets typed on one line of two are not the shipment's: no freight is shown until
      // the rest are known, and the BOL's counts the other line's stock pallet.
      const { customerCode, partId } = yield* newItem({ customer: { applyDeliveryCharge: true } });
      yield* intoStock(partId, 1000);
      const order = yield* salesOrder(customerCode, [
        { partId, quantity: 1000, price: 2 },
        { partId, quantity: 500, price: 2 },
      ]);
      const lines = [
        { salesOrderLineId: order.lines[0]!.lineId, quantity: 500, palletCount: 3 },
        { salesOrderLineId: order.lines[1]!.lineId, quantity: 500 },
      ];
      expect(yield* rpc.proposeDespatchFreight({ customerCode, lines })).toMatchObject({
        proposal: null,
        reason: expect.stringContaining("every line"),
      });
      const shipped = yield* rpc.createDespatch({ customerCode, lines });
      expect(shipped.freight).toMatchObject({ amount: 80 });
    },
  );

  it.rolledBack(
    "lets staff change or remove the freight while the invoice is pending",
    function* () {
      yield* useMethod("delivery_code");
      const deliveryCode = yield* priced("delivery_code", 40, yield* perLot);

      // Typed on the despatch dialog: that line instead of the proposal.
      const typed = { description: "Freight to ZZ", amount: 55 };
      const manual = yield* (yield* shipment({ deliveryCode })).ship({}, { freight: typed });
      expect(manual.freight).toEqual({ method: "manual", ...typed });

      // Removed on the dialog: none, even though the method gives one.
      const none = yield* (yield* shipment({ deliveryCode })).ship({}, { freight: null });
      expect(none.freight).toBeNull();

      // Changed, removed and worked out again from the despatch page.
      const { despatchNo, invoiceNo } = none;
      const changed = yield* rpc.setDespatchFreight({
        despatchNo,
        freight: { description: "Freight (agreed)", amount: 25 },
      });
      expect(changed.freight).toMatchObject({ method: "manual", amount: 25 });
      expect(yield* billed(invoiceNo)).toEqual({ charges: [25], goodsTotal: 2025 });

      const again = yield* rpc.setDespatchFreight({ despatchNo });
      expect(again.freight).toMatchObject({ method: "delivery_code", amount: 40 });
      expect((yield* billed(invoiceNo)).charges).toEqual([40]);

      const gone = yield* rpc.setDespatchFreight({ despatchNo, freight: null });
      expect(gone.freight).toBeNull();
      expect(yield* billed(invoiceNo)).toEqual({ charges: [], goodsTotal: 2000 });

      // Once the invoice is issued the freight can't change here.
      yield* update("invoices", { invoiceNo: manual.invoiceNo }, { status: "issued" });
      yield* rpc
        .setDespatchFreight({ despatchNo: manual.despatchNo, freight: null })
        .pipe(refusedAs("InvalidState"));

      // Staff without prices.view see that there is freight, not how much.
      const blind = yield* rpc
        .getDespatch({ despatchNo: manual.despatchNo })
        .pipe(asRoles(["purchasing"]));
      expect(blind.freight).toMatchObject({ method: "manual", amount: null });
    },
  );

  it.rolledBack("keeps post codes mapped to zones, upper case without spaces", function* () {
    const zone = yield* priced("zone", 10, yield* perPallet);
    const code = `Z${zz("").slice(2, 7)}`;
    const saved = yield* rpc.saveDeliveryPostCode({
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
    expect((yield* rpc.listDeliveryPostCodes()).map((p) => p.postcode)).toContain(code);

    // New never replaces a post code already listed.
    yield* rpc
      .saveDeliveryPostCode({ postcode: code, zoneCode: zone, colour: "blue", create: true })
      .pipe(refusedAs("AlreadyExists"));
    const listed = (yield* rpc.listDeliveryPostCodes()).find((p) => p.postcode === code);
    expect(listed?.colour).toBe("green");

    yield* rpc
      .saveDeliveryPostCode({ postcode: code, zoneCode: "ZZNOZONE" })
      .pipe(refusedAs("UnknownReference"));
    yield* rpc
      .saveDeliveryPostCode({ postcode: code, zoneCode: zone, price: 5 })
      .pipe(refusedAs("ValidationFailed"));

    yield* rpc.deleteDeliveryPostCode({ postcode: code });
    yield* rpc.deleteDeliveryPostCode({ postcode: code }).pipe(refusedAs("NotFound"));
  });
});
