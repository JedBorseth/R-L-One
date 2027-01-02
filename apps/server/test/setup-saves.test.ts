import { describe, expect } from "@effect/vitest";
import * as Layer from "effect/Layer";
import { CompanyHandlers } from "../src/company/handlers.ts";
import { EstimatingHandlers } from "../src/estimating/handlers.ts";
import { FreightHandlers } from "../src/freight/handlers.ts";
import { ReferenceHandlers } from "../src/reference/handlers.ts";
import { RollStockHandlers } from "../src/stock/rollStockHandlers.ts";
import { TransportSetupHandlers } from "../src/transport/setupHandlers.ts";
import { asRoles, fixtures, layer, refusedAs, rpc, testLayer, zz } from "./support.ts";

/**
 * Setup forms send only what was changed, so two people changing different fields of one
 * record don't undo each other. A save that can't be split like that is refused when someone
 * else got there first.
 */
layer(
  testLayer(
    Layer.mergeAll(
      CompanyHandlers,
      EstimatingHandlers,
      FreightHandlers,
      ReferenceHandlers,
      RollStockHandlers,
      TransportSetupHandlers,
    ),
  ),
)("setup saves", (it) => {
  describe("a field left out keeps what is saved", () => {
    it("for a driver and a truck", function* () {
      const driver = zz("D");
      yield* rpc.saveDriver({ code: driver, name: "ZZ One", mobile: "555-0100", create: true });
      yield* rpc.saveDriver({ code: driver, mobile: "555-0111" });
      expect(yield* rpc.saveDriver({ code: driver, name: "ZZ Two" })).toMatchObject({
        name: "ZZ Two",
        mobile: "555-0111",
      });
      yield* rpc
        .saveDriver({ code: zz("D"), mobile: "555-0100", create: true })
        .pipe(refusedAs("ValidationFailed"));

      const truck = zz("T");
      yield* rpc.saveTruck({
        code: truck,
        name: "ZZ Truck",
        floorSpots: 12,
        maxWeightLb: 10000,
        create: true,
      });
      yield* rpc.saveTruck({ code: truck, floorSpots: 10 });
      expect(yield* rpc.saveTruck({ code: truck, maxWeightLb: 9000 })).toMatchObject({
        name: "ZZ Truck",
        floorSpots: 10,
        maxWeightLb: 9000,
      });
      yield* rpc
        .saveTruck({ code: zz("T"), name: "ZZ", create: true })
        .pipe(refusedAs("ValidationFailed"));
    });

    it.rolledBack("for the company, trip and freight settings", function* () {
      const before = yield* rpc.getCompanySettings();
      yield* rpc.updateCompanySettings({ phone: "555-0100" });
      expect(yield* rpc.updateCompanySettings({ email: "ar@zz.example" })).toMatchObject({
        name: before.name,
        addressLines: before.addressLines,
        taxRegistrations: before.taxRegistrations,
        stockBoardOveragePct: before.stockBoardOveragePct,
        phone: "555-0100",
        email: "ar@zz.example",
      });

      // Accounts keeps the tax numbers and nothing else, how to pay least of all.
      const asAccounts = asRoles(["accounts"]);
      const taxRegistrations = [{ name: "GST", number: "ZZ123 RT0001" }];
      expect(yield* rpc.updateCompanySettings({ taxRegistrations }).pipe(asAccounts)).toMatchObject(
        { taxRegistrations, phone: "555-0100" },
      );
      yield* rpc
        .updateCompanySettings({ taxRegistrations, paymentInstructions: "ZZ elsewhere" })
        .pipe(asAccounts, refusedAs("Forbidden"));
      yield* rpc
        .updateCompanySettings({ taxRegistrations })
        .pipe(asRoles(["manager"]), refusedAs("Forbidden"));

      const timings = yield* rpc.getTransportSettings();
      yield* rpc.updateTransportSettings({ stopMinutes: 17 });
      expect(yield* rpc.updateTransportSettings({ reloadMinutes: 23 })).toEqual({
        ...timings,
        stopMinutes: 17,
        reloadMinutes: 23,
      });

      const costs = yield* rpc.getFreightSettings();
      yield* rpc.updateFreightSettings({ singleWallQty: 321 });
      expect(yield* rpc.updateFreightSettings({ palletLengthIn: 47 })).toMatchObject({
        method: costs.method,
        singleWallCost: costs.singleWallCost,
        doubleWallCost: costs.doubleWallCost,
        doubleWallQty: costs.doubleWallQty,
        palletWidthIn: costs.palletWidthIn,
        singleWallQty: 321,
        palletLengthIn: 47,
      });
    });

    it.rolledBack("for a delivery post code", function* () {
      const zone = yield* fixtures.referenceCode("zone", zz("Z"));
      const other = yield* fixtures.referenceCode("zone", zz("Z"));
      const postcode = `Z${zz("").slice(2, 5)}`;
      yield* rpc
        .saveDeliveryPostCode({ postcode, create: true, colour: "green" })
        .pipe(refusedAs("ValidationFailed"));
      yield* rpc.saveDeliveryPostCode({
        postcode,
        create: true,
        allCodes: true,
        zoneCode: zone,
        colour: "green",
      });
      yield* rpc.saveDeliveryPostCode({ postcode, zoneCode: other });
      expect(yield* rpc.saveDeliveryPostCode({ postcode, colour: "pink" })).toMatchObject({
        allCodes: true,
        zoneCode: other,
        colour: "pink",
      });
    });

    it("for a roll grade", function* () {
      const code = zz("RG");
      const grade = yield* rpc.upsertRollGrade({ code, lbPerMsf: 42, caliperPt: 12 });
      yield* rpc.upsertRollGrade({ id: grade.id, lbPerMsf: 43 });
      expect(yield* rpc.upsertRollGrade({ id: grade.id, caliperPt: 13 })).toMatchObject({
        code,
        lbPerMsf: 43,
        caliperPt: 13,
      });
      yield* rpc.upsertRollGrade({ code: zz("RG") }).pipe(refusedAs("ValidationFailed"));
      yield* rpc.deleteRollGrade({ id: grade.id });
    });

    it("for the attributes of a code", function* () {
      const code = zz("CL");
      const opened = { marginFromPct: 10, marginToPct: 20 };
      yield* rpc.upsertReferenceCode({
        kind: "classification",
        code,
        description: "ZZ Class",
        attributes: opened,
      });
      // Two people have it open: each changes one end of the margin.
      yield* rpc.upsertReferenceCode({
        kind: "classification",
        code,
        attributes: { ...opened, marginToPct: 30 },
        seenAttributes: opened,
      });
      const both = yield* rpc.upsertReferenceCode({
        kind: "classification",
        code,
        attributes: { ...opened, marginFromPct: 15 },
        seenAttributes: opened,
      });
      expect(both.attributes).toMatchObject({ marginFromPct: 15, marginToPct: 30 });
    });
  });

  describe("what is refused", () => {
    it("a code that differs only in its capitals, and a tax rate over 100%", function* () {
      const code = zz("TW");
      yield* rpc.upsertReferenceCode({ kind: "zone", code, description: "ZZ Zone" });
      yield* rpc
        .upsertReferenceCode({ kind: "zone", code: code.toLowerCase(), description: "ZZ" })
        .pipe(
          refusedAs("ValidationFailed", {
            message: `${code.toLowerCase()} is already in this table as ${code}: change that one.`,
          }),
        );

      const tax = (ratePct: number) =>
        rpc.upsertReferenceCode({
          kind: "tax_code",
          code: zz("TX"),
          description: "ZZ Tax",
          attributes: { ratePct },
        });
      yield* tax(500).pipe(refusedAs("ValidationFailed"));
      expect((yield* tax(5)).attributes).toMatchObject({ ratePct: 5 });
    });

    it("a board grade that differs only in its capitals", function* () {
      const grade = zz("G");
      yield* rpc.createMaterial({ grade });
      yield* rpc.createMaterial({ grade: grade.toLowerCase() }).pipe(refusedAs("AlreadyExists"));
      const other = yield* rpc.createMaterial({ grade: zz("G") });
      yield* rpc
        .updateMaterial({ id: other.id, grade: grade.toLowerCase() })
        .pipe(refusedAs("AlreadyExists"));
    });

    it("a second new price for the same supplier and grade", function* () {
      const material = yield* rpc.createMaterial({ grade: zz("G") });
      const supplierCode = yield* fixtures.supplier();
      const bands = [{ fromFt2: 0, toFt2: 999, pricePerMsf: 410 }];
      const add = { materialId: material.id, supplierCode, create: true };
      const first = yield* rpc.upsertSupplierMaterial({ ...add, bands });
      yield* rpc
        .upsertSupplierMaterial({ ...add, bands: [{ ...bands[0]!, pricePerMsf: 1 }] })
        .pipe(refusedAs("ValidationFailed"));
      const { create: _, ...change } = add;
      const changed = yield* rpc.upsertSupplierMaterial({ ...change, transportCost: 3 });
      expect(changed).toMatchObject({ id: first.id, transportCost: 3, bands });
    });

    it("a machine limit that crosses the one already saved", function* () {
      const code = yield* fixtures.machine();
      yield* rpc.updateMachine({ code, minPanel16ths: 100, maxPanel16ths: 200 });
      yield* rpc.updateMachine({ code, minPanel16ths: 300 }).pipe(refusedAs("ValidationFailed"));
      expect(yield* rpc.updateMachine({ code, minPanel16ths: 150 })).toMatchObject({
        minPanel16ths: 150,
        maxPanel16ths: 200,
      });
    });

    it("a style's route when someone else changed it since", function* () {
      const machine = yield* fixtures.machine();
      const flute = zz().slice(0, 6);
      yield* rpc.upsertFlute({ code: flute, create: true });
      // Adding it again is refused, not taken as a change.
      yield* rpc.upsertFlute({ code: flute, create: true }).pipe(refusedAs("AlreadyExists"));
      const style = yield* rpc.createStyle({
        styleNo: "201",
        fluteCode: flute,
        route: [{ seq: 10, machineCode: machine }],
      });
      const seen = style.route.map(({ seq, machineCode, runSpeed, setupMinutes, operators }) => ({
        seq,
        machineCode,
        runSpeed,
        setupMinutes,
        operators,
      }));
      const theirs = [{ ...seen[0]!, operators: 3 }];
      yield* rpc.setStyleRoute({ id: style.id, route: theirs, seen });
      // The same save sent again after a lost answer is not somebody else's.
      yield* rpc.setStyleRoute({ id: style.id, route: theirs, seen });
      yield* rpc
        .setStyleRoute({ id: style.id, route: [{ ...seen[0]!, runSpeed: 7 }], seen })
        .pipe(refusedAs("ValidationFailed"));
      expect((yield* rpc.getStyle({ id: style.id })).route[0]).toMatchObject({
        operators: 3,
        runSpeed: seen[0]!.runSpeed,
      });
    });
  });
});
