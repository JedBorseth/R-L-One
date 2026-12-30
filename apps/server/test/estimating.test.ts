import { expect, layer } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import { EstimatingRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { EstimatingHandlers } from "../src/estimating/handlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

const client = RpcTest.makeClient(EstimatingRpcs);
const day = (s: string) => s as IsoDate;
/** A fresh 6-character code for flutes and machines. */
const code6 = () => zz().slice(0, 6);
/** A random day in 2090, so repeated runs rarely share a calendar day. */
const futureDay = () => {
  const d = new Date(Date.UTC(2090, 0, 1) + Math.floor(Math.random() * 3000) * 86_400_000);
  return day(d.toISOString().slice(0, 10));
};

layer(testLayer(EstimatingHandlers))("estimating RPCs", (it) => {
  it.effect("creates and updates a flute with upsert", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const code = code6();
      const created = yield* rpc.upsertFlute({ code, description: "Test B", glueFlap16ths: 26 });
      expect(created).toMatchObject({ code, glueFlap16ths: 26, stackHeight: 0, active: true });
      const updated = yield* rpc.upsertFlute({ code, stackHeight: 350 });
      expect(updated).toMatchObject({ description: "Test B", glueFlap16ths: 26, stackHeight: 350 });
      const flutes = yield* rpc.listFlutes({});
      expect(flutes.map((f) => f.code)).toContain(code);
    }),
  );

  it.effect("creates a style with a route filled from the machine standards", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const flute = code6();
      yield* rpc.upsertFlute({ code: flute });
      const machine = yield* fixtures.machine();
      const style = yield* rpc.createStyle({
        styleNo: "201",
        fluteCode: flute,
        description: "RSC",
        flapRequired: true,
        route: [
          { seq: 20, machineCode: machine },
          { seq: 10, machineCode: machine, runSpeed: 50 },
        ],
      });
      expect(style).toMatchObject({ styleNo: "201", fluteCode: flute, flapRequired: true });
      expect(style.route.map((op) => [op.seq, op.runSpeed, op.setupMinutes, op.operators])).toEqual(
        [
          [10, 50, 30, 2],
          [20, 1000, 30, 2],
        ],
      );

      const duplicate = yield* rpc
        .createStyle({ styleNo: "201", fluteCode: flute })
        .pipe(Effect.flip);
      expect(duplicate._tag).toBe("AlreadyExists");

      const updated = yield* rpc.updateStyle({ id: style.id, live: false, minJobValue: 75 });
      expect(updated).toMatchObject({ live: false, minJobValue: 75, description: "RSC" });
      const live = yield* rpc.listStyles({ fluteCode: flute });
      expect(live).toHaveLength(0);
      const all = yield* rpc.listStyles({ fluteCode: flute, includeRetired: true });
      expect(all.map((s) => s.id)).toEqual([style.id]);

      const rerouted = yield* rpc.setStyleRoute({
        id: style.id,
        route: [{ seq: 10, machineCode: machine, operators: 3 }],
      });
      expect(rerouted.route).toHaveLength(1);
      expect(rerouted.route[0]?.operators).toBe(3);

      const badMachine = yield* rpc
        .setStyleRoute({ id: style.id, route: [{ seq: 10, machineCode: "ZZNONE" }] })
        .pipe(Effect.flip);
      expect(badMachine).toMatchObject({ _tag: "NotFound", entity: "Machine" });
      const duplicateSeq = yield* rpc
        .setStyleRoute({
          id: style.id,
          route: [
            { seq: 10, machineCode: machine },
            { seq: 10, machineCode: machine },
          ],
        })
        .pipe(Effect.flip);
      expect(duplicateSeq._tag).toBe("ValidationFailed");
      const unknownFlute = yield* rpc
        .createStyle({ styleNo: "201", fluteCode: "ZZNONE" })
        .pipe(Effect.flip);
      expect(unknownFlute).toMatchObject({ _tag: "NotFound", entity: "Flute" });
    }),
  );

  it.effect("keeps materials with supplier price bands", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const grade = zz("G");
      const material = yield* rpc.createMaterial({ grade, description: "35K-23M-35K" });
      const duplicate = yield* rpc.createMaterial({ grade }).pipe(Effect.flip);
      expect(duplicate._tag).toBe("AlreadyExists");
      const renamed = yield* rpc.updateMaterial({ id: material.id, lbsPerMsf: 120.5 });
      expect(renamed).toMatchObject({ grade, lbsPerMsf: 120.5 });
      const found = yield* rpc.listMaterials({ search: grade.slice(2) });
      expect(found.map((m) => m.id)).toContain(material.id);

      const supplierCode = yield* fixtures.supplier();
      const priced = yield* rpc.upsertSupplierMaterial({
        materialId: material.id,
        supplierCode,
        supplierRef: "MILL-1",
        bands: [
          { fromFt2: 0, toFt2: 999, pricePerMsf: 410 },
          { fromFt2: 1000, toFt2: 99999, pricePerMsf: 385.25 },
        ],
      });
      expect(priced).toMatchObject({ grade, supplierRef: "MILL-1", currencyCode: "CAD" });
      expect(priced.bands.map((b) => b.pricePerMsf)).toEqual([410, 385.25]);

      const again = yield* rpc.upsertSupplierMaterial({
        materialId: material.id,
        supplierCode,
        transportCost: 12,
      });
      expect(again.id).toBe(priced.id);
      expect(again).toMatchObject({ supplierRef: "MILL-1", transportCost: 12 });
      expect(again.bands).toHaveLength(2);

      const overlap = yield* rpc
        .upsertSupplierMaterial({
          materialId: material.id,
          supplierCode,
          bands: [
            { fromFt2: 0, toFt2: 1000, pricePerMsf: 1 },
            { fromFt2: 500, toFt2: 2000, pricePerMsf: 1 },
          ],
        })
        .pipe(Effect.flip);
      expect(overlap._tag).toBe("ValidationFailed");
      const badCurrency = yield* rpc
        .upsertSupplierMaterial({ materialId: material.id, supplierCode, currencyCode: "ZZQ" })
        .pipe(Effect.flip);
      expect(badCurrency).toMatchObject({ _tag: "UnknownReference", field: "currencyCode" });

      const listed = yield* rpc.listSupplierMaterials({ supplierCode });
      expect(listed.map((m) => m.id)).toEqual([priced.id]);
    }),
  );

  it.effect("keeps a grade's board type and a supplier's contract prices (PCKm001)", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const single = yield* rpc.createMaterial({ grade: zz("G") });
      expect(single.boardType).toBe("single");
      const material = yield* rpc.createMaterial({ grade: zz("G"), boardType: "double" });
      expect(material.boardType).toBe("double");
      const triple = yield* rpc.updateMaterial({ id: material.id, boardType: "triple" });
      expect(triple.boardType).toBe("triple");

      const supplierCode = yield* fixtures.supplier();
      const priced = yield* rpc.upsertSupplierMaterial({ materialId: material.id, supplierCode });
      expect(priced.contractPrices).toBe(false);
      const contract = yield* rpc.upsertSupplierMaterial({
        materialId: material.id,
        supplierCode,
        contractPrices: true,
      });
      expect(contract).toMatchObject({ id: priced.id, contractPrices: true });
    }),
  );

  it.effect("deletes a supplier's price for a grade unless an item uses it", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const material = yield* rpc.createMaterial({ grade: zz("G") });
      const supplierCode = yield* fixtures.supplier();
      const otherSupplier = yield* fixtures.supplier();
      const unused = yield* rpc.upsertSupplierMaterial({
        materialId: material.id,
        supplierCode,
        bands: [{ fromFt2: 0, toFt2: 999, pricePerMsf: 400 }],
      });
      const used = yield* rpc.upsertSupplierMaterial({
        materialId: material.id,
        supplierCode: otherSupplier,
      });
      const customerCode = yield* fixtures.customer();
      const { specVersionId } = yield* fixtures.spec(customerCode);
      yield* sql`
        UPDATE spec_versions SET supplier_material_id = ${used.id} WHERE id = ${specVersionId}
      `.pipe(Effect.orDie);

      const refused = yield* rpc.deleteSupplierMaterial({ id: used.id }).pipe(Effect.flip);
      expect(refused).toMatchObject({
        _tag: "InvalidState",
        message: expect.stringContaining("make it inactive instead"),
      });

      yield* rpc.deleteSupplierMaterial({ id: unused.id });
      const left = yield* rpc.listSupplierMaterials({ materialId: material.id });
      expect(left.map((m) => m.id)).toEqual([used.id]);
      const bands = yield* sql<{ n: number }>`
        SELECT count(*)::int AS n FROM supplier_material_price_bands
        WHERE supplier_material_id = ${unused.id}
      `.pipe(Effect.orDie);
      expect(bands[0]!.n).toBe(0);
      const gone = yield* rpc.deleteSupplierMaterial({ id: unused.id }).pipe(Effect.flip);
      expect(gone._tag).toBe("NotFound");
    }),
  );

  it.effect("creates and updates machines", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const master = code6();
      const code = code6();
      yield* rpc.createMachine({ code: master, description: "Master", isPlanningResource: true });
      const machine = yield* rpc.createMachine({
        code,
        description: "Test gluer",
        runSpeed: 500,
        operators: 3,
        labourRate: 70,
        capabilities: ["gluer", "gluer", "stitcher"],
        planningResourceCode: master,
      });
      expect(machine).toMatchObject({
        code,
        runSpeed: 500,
        hoursPerDay: 8,
        capabilities: ["gluer", "stitcher"],
        planningResourceCode: master,
      });

      const duplicate = yield* rpc.createMachine({ code }).pipe(Effect.flip);
      expect(duplicate._tag).toBe("AlreadyExists");
      const self = yield* rpc.updateMachine({ code, planningResourceCode: code }).pipe(Effect.flip);
      expect(self._tag).toBe("ValidationFailed");
      const badOp = yield* rpc.updateMachine({ code, operationCode: "ZZNOPE" }).pipe(Effect.flip);
      expect(badOp).toMatchObject({ _tag: "UnknownReference", field: "operationCode" });

      // Sheet limits: null is no limit; the smallest cannot exceed the largest.
      expect(machine).toMatchObject({ minSheetWidth16ths: null, maxSheetLength16ths: null });
      const limited = yield* rpc.updateMachine({
        code,
        minSheetWidth16ths: 288,
        maxSheetWidth16ths: 544,
        maxSheetLength16ths: 1504,
      });
      expect(limited).toMatchObject({
        minSheetWidth16ths: 288,
        maxSheetWidth16ths: 544,
        minSheetLength16ths: null,
        maxSheetLength16ths: 1504,
      });
      const inverted = yield* rpc
        .updateMachine({ code, minSheetLength16ths: 2000, maxSheetLength16ths: 1000 })
        .pipe(Effect.flip);
      expect(inverted._tag).toBe("ValidationFailed");

      const updated = yield* rpc.updateMachine({ code, planningResourceCode: null, active: false });
      expect(updated).toMatchObject({ planningResourceCode: null, active: false, operators: 3 });
      const active = yield* rpc.listMachines({ capability: "gluer" });
      expect(active.map((m) => m.code)).not.toContain(code);
      const resources = yield* rpc.listMachines({ planningResourcesOnly: true });
      expect(resources.map((m) => m.code)).toContain(master);
      expect((yield* rpc.getMachine({ code })).description).toBe("Test gluer");
      const missing = yield* rpc.getMachine({ code: "ZZNONE" }).pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );

  it.effect("keeps plant and machine calendar days, one per day", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const machine = yield* fixtures.machine();
      const holiday = futureDay();
      const set = yield* rpc.setCalendarDay({
        machineCode: machine,
        day: holiday,
        hours: 0,
        note: "Shut",
      });
      expect(set).toMatchObject({ machineCode: machine, day: holiday, hours: 0, note: "Shut" });
      expect(set.catchUp).toBe(false);
      const overtime = yield* rpc.setCalendarDay({
        machineCode: machine,
        day: holiday,
        hours: 10,
        catchUp: true,
      });
      expect(overtime).toMatchObject({ id: set.id, hours: 10, catchUp: true, note: "Shut" });
      const closedCatchUp = yield* rpc
        .setCalendarDay({ machineCode: machine, day: holiday, hours: 0, catchUp: true })
        .pipe(Effect.flip);
      expect(closedCatchUp._tag).toBe("ValidationFailed");

      const plant = yield* rpc.setCalendarDay({ day: holiday, hours: 4, note: "Plant short day" });
      expect(plant.machineCode).toBeNull();
      expect(plant.id).not.toBe(set.id);

      const machineDays = yield* rpc.listCalendarDays({ machineCode: machine });
      expect(machineDays.map((d) => d.id)).toEqual([set.id]);
      const withPlant = yield* rpc.listCalendarDays({
        machineCode: machine,
        includePlant: true,
        from: holiday,
        to: holiday,
      });
      expect(withPlant.map((d) => d.id)).toEqual([plant.id, set.id]);

      yield* rpc.deleteCalendarDay({ id: set.id });
      yield* rpc.deleteCalendarDay({ id: plant.id });
      const gone = yield* rpc.deleteCalendarDay({ id: set.id }).pipe(Effect.flip);
      expect(gone._tag).toBe("NotFound");
      const unknownMachine = yield* rpc
        .setCalendarDay({ machineCode: "ZZNONE", day: holiday, hours: 1 })
        .pipe(Effect.flip);
      expect(unknownMachine._tag).toBe("NotFound");
    }),
  );

  it.effect("blanks machine rates, supplier prices and style minimums by role", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const machine = yield* fixtures.machine();
      const hidden = yield* rpc.getMachine({ code: machine }).pipe(asRoles(["readonly"]));
      expect(hidden).toMatchObject({
        runSpeed: 1000,
        labourRate: null,
        variableRate: null,
        fixedRate: null,
        minOrderPenalty: null,
      });
      const listed = yield* rpc.listMachines({}).pipe(asRoles(["shopfloor"]));
      expect(listed.find((m) => m.code === machine)?.labourRate).toBeNull();
      expect(
        (yield* rpc.getMachine({ code: machine }).pipe(asRoles(["purchasing"]))).labourRate,
      ).toBe(80);

      const material = yield* rpc.createMaterial({ grade: zz("G") });
      const supplierCode = yield* fixtures.supplier();
      yield* rpc.upsertSupplierMaterial({
        materialId: material.id,
        supplierCode,
        transportCost: 9,
        bands: [{ fromFt2: 0, toFt2: 999, pricePerMsf: 410 }],
      });
      const [blank] = yield* rpc
        .listSupplierMaterials({ supplierCode })
        .pipe(asRoles(["readonly"]));
      expect(blank).toMatchObject({ transportCost: null });
      expect(blank?.bands.map((b) => [b.fromFt2, b.toFt2, b.pricePerMsf])).toEqual([
        [0, 999, null],
      ]);
      const [priced] = yield* rpc
        .listSupplierMaterials({ supplierCode })
        .pipe(asRoles(["purchasing"]));
      expect(priced).toMatchObject({ transportCost: 9 });
      expect(priced?.bands.map((b) => b.pricePerMsf)).toEqual([410]);

      const flute = code6();
      yield* rpc.upsertFlute({ code: flute });
      const style = yield* rpc.createStyle({ styleNo: "201", fluteCode: flute, minJobValue: 250 });
      expect(
        (yield* rpc.getStyle({ id: style.id }).pipe(asRoles(["shopfloor"]))).minJobValue,
      ).toBeNull();
      expect((yield* rpc.getStyle({ id: style.id }).pipe(asRoles(["sales"]))).minJobValue).toBe(
        250,
      );
      const styles = yield* rpc.listStyles({ fluteCode: flute }).pipe(asRoles(["purchasing"]));
      expect(styles.map((s) => s.minJobValue)).toEqual([null]);
    }),
  );

  it.effect("lets read-only staff look at setup but not change it", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const machine = yield* fixtures.machine();
      yield* rpc.listFlutes({}).pipe(asRoles(["readonly"]));
      yield* rpc.listSupplierMaterials({}).pipe(asRoles(["readonly"]));
      const flute = yield* rpc
        .upsertFlute({ code: code6() })
        .pipe(asRoles(["readonly"]), Effect.flip);
      expect(flute).toMatchObject({ _tag: "Forbidden", permission: "setup.edit" });
      const rates = yield* rpc
        .updateMachine({ code: machine, labourRate: 1 })
        .pipe(asRoles(["estimating"]), Effect.flip);
      expect(rates).toMatchObject({ _tag: "Forbidden", permission: "machines.edit" });
      // The calendar is planning's: production.edit, not setup.edit.
      const day = yield* rpc
        .setCalendarDay({ day: futureDay(), hours: 0 })
        .pipe(asRoles(["readonly"]), Effect.flip);
      expect(day).toMatchObject({ _tag: "Forbidden", permission: "production.edit" });
      const planned = yield* rpc
        .setCalendarDay({ machineCode: machine, day: futureDay(), hours: 6 })
        .pipe(asRoles(["production"]));
      yield* rpc.deleteCalendarDay({ id: planned.id }).pipe(asRoles(["production"]));
    }),
  );
});
