import { expect, layer } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import { SpecRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { fixtures, testLayer, testUser, zz } from "./support.ts";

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

layer(testLayer(SpecHandlers))("spec RPCs", (it) => {
  it.effect("creates a pending spec with the style's route", () =>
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
      expect(spec.specNo).toBeGreaterThanOrEqual(200000);
      expect(spec.route.map((op) => [op.seq, op.machineCode, op.runSpeed])).toEqual([
        [10, machine, 900],
        [20, machine, 1000],
      ]);
      const [stamp] = yield* sql<{ specBy: string; versionBy: string }>`
        SELECT s.created_by AS "specBy", v.created_by AS "versionBy"
        FROM specs s JOIN spec_versions v ON v.spec_id = s.id
        WHERE s.spec_no = ${spec.specNo}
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

  it.effect("keeps a laminated spec's inner sleeve and its board, and copies them", () =>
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

      // A route step can make the sleeve; the next version keeps it all.
      const m1 = yield* fixtures.machine();
      const m2 = yield* fixtures.machine();
      const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2], status: "pending" });
      yield* rpc.updateSpecVersion({
        specNo: spec.specNo,
        innerSleeve: true,
        innerSupplierMaterialId: sm,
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
      expect(next).toMatchObject({ versionNo: 2, innerSleeve: true, innerSupplierMaterialId: sm });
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
        [1, 500, 55, 2.51, false],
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
      // Approved is frozen: no price changes until it goes back to unapproved.
      const clearPrice = yield* rpc
        .setSpecQtyBreaks({ specNo, breaks: [{ quantity: 500 }] })
        .pipe(Effect.flip);
      expect(clearPrice._tag).toBe("InvalidState");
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
        .pipe(Effect.flip);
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

  it.effect("freezes an approved or ordered version", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const approved = yield* fixtures.spec(customerCode);

      // Approved but never ordered: back to unapproved, rework, approve again.
      const frozen = yield* rpc
        .updateSpecVersion({ specNo: approved.specNo, description: "Changed" })
        .pipe(Effect.flip);
      expect(frozen).toMatchObject({ _tag: "InvalidState" });
      yield* rpc.setSpecStatus({ specNo: approved.specNo, status: "unapproved" });
      const reworked = yield* rpc.updateSpecVersion({
        specNo: approved.specNo,
        description: "Changed",
      });
      expect(reworked.description).toBe("Changed");

      // Ordered: every edit and every way back to editable is refused; raise a version.
      const ordered = yield* fixtures.spec(customerCode, { status: "pending" });
      yield* fixtures.finishedPart(ordered.specVersionId, customerCode);
      const edits = [
        rpc.updateSpecVersion({ specNo: ordered.specNo, description: "x" }),
        rpc.setSpecQtyBreaks({ specNo: ordered.specNo, breaks: [{ quantity: 500 }] }),
        rpc.setSpecRoute({ specNo: ordered.specNo, route: [] }),
        rpc.setSpecCharges({ specNo: ordered.specNo, charges: [] }),
        rpc.setSpecStatus({ specNo: ordered.specNo, status: "unapproved" }),
      ];
      for (const edit of edits) {
        const error = yield* Effect.flip(edit);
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

  it.effect("clones a spec for another customer", () =>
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

  it.effect("finds specs by size, closest first", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const customerCode = yield* fixtures.customer();
      const exact = yield* fixtures.spec(customerCode);
      const near = yield* fixtures.spec(customerCode);
      const far = yield* fixtures.spec(customerCode);
      yield* sql`UPDATE spec_versions SET length_16ths = 200 WHERE id = ${near.specVersionId}`;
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
      ]);
      const wide = yield* rpc.searchSpecsBySize({
        customerCode,
        length16ths: 192,
        width16ths: 160,
        depth16ths: 128,
        tolerance16ths: 200,
      });
      expect(wide.map((m) => m.spec.specNo)).toContain(far.specNo);
    }),
  );

  it.effect("archives and restores a spec", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode);
      const archived = yield* rpc.archiveSpec({ specNo: spec.specNo, archived: true });
      expect(archived.archived).toBe(true);
      expect(yield* rpc.listSpecs({ customerCode })).toHaveLength(0);
      expect(yield* rpc.listSpecs({ customerCode, archived: true })).toHaveLength(1);
      const edit = yield* rpc
        .updateSpecVersion({ specNo: spec.specNo, description: "x" })
        .pipe(Effect.flip);
      expect(edit._tag).toBe("InvalidState");
      const restored = yield* rpc.archiveSpec({ specNo: spec.specNo, archived: false });
      expect(restored.archived).toBe(false);
    }),
  );

  it.effect("keeps where each die and plate is, for every spec using it, on any status", () =>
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
      const second = yield* rpc.createSpecSample({ specNo: spec.specNo });
      expect(second.sampleNo).toBe(2);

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

      const pending = yield* rpc.listSpecSamples({ specNo: spec.specNo, status: "pending" });
      expect(pending.map((s) => s.id)).toEqual([second.id]);
      const all = yield* rpc.listSpecSamples({ customerCode });
      expect(all).toHaveLength(2);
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
});
