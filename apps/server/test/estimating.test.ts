import { expect } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import { EstimatingHandlers } from "../src/estimating/handlers.ts";
import { asRoles, fixtures, layer, refusedAs, rpc, sql, testLayer, zz } from "./support.ts";

const day = (s: string) => s as IsoDate;
/** A fresh 6-character code for flutes and machines. */
const code6 = () => zz().slice(0, 6);
/** A random day in 2090, so repeated runs rarely share a calendar day. */
const futureDay = () => {
  const d = new Date(Date.UTC(2090, 0, 1) + Math.floor(Math.random() * 3000) * 86_400_000);
  return day(d.toISOString().slice(0, 10));
};

layer(testLayer(EstimatingHandlers))("estimating RPCs", (it) => {
  it("creates a style with a route filled from the machine standards", function* () {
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
    expect(style.route.map((op) => [op.seq, op.runSpeed, op.setupMinutes, op.operators])).toEqual([
      [10, 50, 30, 2],
      [20, 1000, 30, 2],
    ]);

    yield* rpc.createStyle({ styleNo: "201", fluteCode: flute }).pipe(refusedAs("AlreadyExists"));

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

    yield* rpc
      .setStyleRoute({ id: style.id, route: [{ seq: 10, machineCode: "ZZNONE" }] })
      .pipe(refusedAs("NotFound", { entity: "Machine" }));
    yield* rpc
      .setStyleRoute({
        id: style.id,
        route: [
          { seq: 10, machineCode: machine },
          { seq: 10, machineCode: machine },
        ],
      })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .createStyle({ styleNo: "201", fluteCode: "ZZNONE" })
      .pipe(refusedAs("NotFound", { entity: "Flute" }));
  });

  it("keeps materials with supplier price bands", function* () {
    const grade = zz("G");
    const material = yield* rpc.createMaterial({ grade, description: "35K-23M-35K" });
    yield* rpc.createMaterial({ grade }).pipe(refusedAs("AlreadyExists"));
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

    yield* rpc
      .upsertSupplierMaterial({
        materialId: material.id,
        supplierCode,
        bands: [
          { fromFt2: 0, toFt2: 1000, pricePerMsf: 1 },
          { fromFt2: 500, toFt2: 2000, pricePerMsf: 1 },
        ],
      })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .upsertSupplierMaterial({ materialId: material.id, supplierCode, currencyCode: "ZZQ" })
      .pipe(refusedAs("UnknownReference", { field: "currencyCode" }));

    const listed = yield* rpc.listSupplierMaterials({ supplierCode });
    expect(listed.map((m) => m.id)).toEqual([priced.id]);
  });

  it("keeps a grade's board type and a supplier's contract prices (PCKm001)", function* () {
    const material = yield* rpc.createMaterial({ grade: zz("G"), boardType: "double" });
    expect(material.boardType).toBe("double");
    const triple = yield* rpc.updateMaterial({ id: material.id, boardType: "triple" });
    expect(triple.boardType).toBe("triple");

    const supplierCode = yield* fixtures.supplier();
    const priced = yield* rpc.upsertSupplierMaterial({ materialId: material.id, supplierCode });
    const contract = yield* rpc.upsertSupplierMaterial({
      materialId: material.id,
      supplierCode,
      contractPrices: true,
    });
    expect(contract).toMatchObject({ id: priced.id, contractPrices: true });
  });

  it("deletes a supplier's price for a grade unless an item uses it", function* () {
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
      `;

    yield* rpc
      .deleteSupplierMaterial({ id: used.id })
      .pipe(refusedAs("InvalidState", "make it inactive instead"));

    yield* rpc.deleteSupplierMaterial({ id: unused.id });
    const left = yield* rpc.listSupplierMaterials({ materialId: material.id });
    expect(left.map((m) => m.id)).toEqual([used.id]);
    yield* rpc.deleteSupplierMaterial({ id: unused.id }).pipe(refusedAs("NotFound"));
  });

  it("creates and updates machines", function* () {
    // Other files' machines have random codes too, but `zz` never draws a 0 or a 1.
    const master = `${zz().slice(0, 5)}0`;
    const code = `${zz().slice(0, 5)}1`;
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

    yield* rpc.createMachine({ code }).pipe(refusedAs("AlreadyExists"));
    yield* rpc
      .updateMachine({ code, planningResourceCode: code })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .updateMachine({ code, operationCode: "ZZNOPE" })
      .pipe(refusedAs("UnknownReference", { field: "operationCode" }));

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
    yield* rpc
      .updateMachine({ code, minSheetLength16ths: 2000, maxSheetLength16ths: 1000 })
      .pipe(refusedAs("ValidationFailed"));

    const updated = yield* rpc.updateMachine({ code, planningResourceCode: null, active: false });
    expect(updated).toMatchObject({ planningResourceCode: null, active: false, operators: 3 });
    const active = yield* rpc.listMachines({ capability: "gluer" });
    expect(active.map((m) => m.code)).not.toContain(code);
    const resources = yield* rpc.listMachines({ planningResourcesOnly: true });
    expect(resources.map((m) => m.code)).toContain(master);
    expect((yield* rpc.getMachine({ code })).description).toBe("Test gluer");
    yield* rpc.getMachine({ code: "ZZNONE" }).pipe(refusedAs("NotFound"));
  });

  it("keeps plant and machine calendar days, one per day", function* () {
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
    yield* rpc
      .setCalendarDay({ machineCode: machine, day: holiday, hours: 0, catchUp: true })
      .pipe(refusedAs("ValidationFailed"));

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
    const everyone = yield* rpc.listCalendarDays({
      everyMachine: true,
      from: holiday,
      to: holiday,
    });
    expect(everyone.map((d) => d.id)).toEqual(expect.arrayContaining([plant.id, set.id]));

    yield* rpc.deleteCalendarDay({ id: set.id });
    yield* rpc.deleteCalendarDay({ id: plant.id });
    yield* rpc.deleteCalendarDay({ id: set.id }).pipe(refusedAs("NotFound"));
    yield* rpc
      .setCalendarDay({ machineCode: "ZZNONE", day: holiday, hours: 1 })
      .pipe(refusedAs("NotFound"));
  });

  it("blanks machine rates, supplier prices and style minimums by role", function* () {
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
    const [blank] = yield* rpc.listSupplierMaterials({ supplierCode }).pipe(asRoles(["readonly"]));
    expect(blank).toMatchObject({ transportCost: null });
    expect(blank?.bands.map((b) => [b.fromFt2, b.toFt2, b.pricePerMsf])).toEqual([[0, 999, null]]);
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
    expect((yield* rpc.getStyle({ id: style.id }).pipe(asRoles(["sales"]))).minJobValue).toBe(250);
    const styles = yield* rpc.listStyles({ fluteCode: flute }).pipe(asRoles(["purchasing"]));
    expect(styles.map((s) => s.minJobValue)).toEqual([null]);
  });

  it("lets read-only staff look at setup but not change it", function* () {
    const machine = yield* fixtures.machine();
    yield* rpc.listFlutes({}).pipe(asRoles(["readonly"]));
    yield* rpc.listSupplierMaterials({}).pipe(asRoles(["readonly"]));
    yield* rpc
      .upsertFlute({ code: code6() })
      .pipe(asRoles(["readonly"]), refusedAs("Forbidden", { permission: "setup.edit" }));
    yield* rpc
      .updateMachine({ code: machine, labourRate: 1 })
      .pipe(asRoles(["estimating"]), refusedAs("Forbidden", { permission: "machines.edit" }));
    // The calendar is planning's: production.edit, not setup.edit.
    yield* rpc
      .setCalendarDay({ day: futureDay(), hours: 0 })
      .pipe(asRoles(["readonly"]), refusedAs("Forbidden", { permission: "production.edit" }));
    const planned = yield* rpc
      .setCalendarDay({ machineCode: machine, day: futureDay(), hours: 6 })
      .pipe(asRoles(["production"]));
    yield* rpc.deleteCalendarDay({ id: planned.id }).pipe(asRoles(["production"]));
  });
});
