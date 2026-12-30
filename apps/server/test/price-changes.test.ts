import { expect, layer } from "@effect/vitest";
import {
  EstimatingRpcs,
  PriceChangeRpcs,
  SpecCostingRpcs,
  SpecDeletionRpcs,
  SpecRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { EstimatingHandlers } from "../src/estimating/handlers.ts";
import { PriceChangeHandlers, SpecDeletionHandlers } from "../src/price-changes/handlers.ts";
import { SpecCostingHandlers } from "../src/specs/costing-handlers.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

const estimating = RpcTest.makeClient(EstimatingRpcs);
const specs = RpcTest.makeClient(SpecRpcs);
const costing = RpcTest.makeClient(SpecCostingRpcs);
const changes = RpcTest.makeClient(PriceChangeRpcs);
const deletions = RpcTest.makeClient(SpecDeletionRpcs);

/** A board grade (material) to price. */
const material = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: number }>`
    INSERT INTO materials (grade, description) VALUES (${zz("G")}, 'ZZ test board')
    RETURNING id
  `.pipe(Effect.orDie);
  return rows[0]!.id;
});

/** A spec costed on the quote engine with its board priced by hand at a made-up $100/MSF. */
const costedSpec = (customerCode: string, machineCode: string) =>
  Effect.gen(function* () {
    const cost = yield* costing;
    const spec = yield* fixtures.spec(customerCode, {
      machines: [machineCode],
      status: "pending",
    });
    const seeded = yield* cost.getSpecCosting({ specNo: spec.specNo });
    const inputs = {
      ...(seeded.inputs as Record<string, unknown>),
      msfOverride: 100,
      columns: { mode: "qty", values: [500, 1000] },
    };
    yield* cost.costSpec({ specNo: spec.specNo, quoteType: seeded.quoteType, inputs });
    return spec;
  });

layer(
  testLayer(
    Layer.mergeAll(
      EstimatingHandlers,
      SpecHandlers,
      SpecCostingHandlers,
      PriceChangeHandlers,
      SpecDeletionHandlers,
    ),
  ),
)("bulk price changes, recosts and spec deletion", (it) => {
  it.effect("keeps a supplier material's price history and changes a supplier's prices", () =>
    Effect.gen(function* () {
      const est = yield* estimating;
      const rpc = yield* changes;
      const supplierCode = yield* fixtures.supplier();
      const materialId = yield* material;
      const created = yield* est.upsertSupplierMaterial({
        materialId,
        supplierCode,
        bands: [
          { fromFt2: 0, toFt2: 4999, pricePerMsf: 100 },
          { fromFt2: 5000, toFt2: 99999, pricePerMsf: 90.4 },
        ],
        reason: "ZZ new list",
      });
      // The same bands again change nothing and add no history.
      yield* est.upsertSupplierMaterial({
        materialId,
        supplierCode,
        bands: [
          { fromFt2: 0, toFt2: 4999, pricePerMsf: 100 },
          { fromFt2: 5000, toFt2: 99999, pricePerMsf: 90.4 },
        ],
      });
      const first = yield* rpc.listSupplierPriceHistory({ supplierMaterialId: created.id });
      expect(first).toHaveLength(1);
      expect(first[0]).toMatchObject({
        supplierCode,
        changeId: null,
        oldBands: [],
        reason: "ZZ new list",
        changedBy: "ZZ Test",
      });
      expect(first[0]!.newBands.map((b) => b.pricePerMsf)).toEqual([100, 90.4]);

      // 10% up, to the nearest whole dollar: 110 and 99.44 → 99.
      const preview = yield* rpc.previewSupplierPriceChange({
        supplierCode,
        method: "pct",
        value: 10,
        rounding: "nearest",
      });
      expect(preview.lines).toHaveLength(1);
      expect(preview.lines[0]!.oldBands.map((b) => b.pricePerMsf)).toEqual([100, 90.4]);
      expect(preview.lines[0]!.newBands.map((b) => b.pricePerMsf)).toEqual([110, 99]);
      const untouched = yield* est.listSupplierMaterials({ supplierCode });
      expect(untouched[0]!.bands.map((b) => b.pricePerMsf)).toEqual([100, 90.4]);

      const applied = yield* rpc.applySupplierPriceChange({
        supplierCode,
        method: "pct",
        value: 10,
        rounding: "nearest",
        reason: "ZZ supplier letter",
      });
      expect(applied).toMatchObject({ supplierCode, materials: 1, reason: "ZZ supplier letter" });
      const after = yield* est.listSupplierMaterials({ supplierCode });
      expect(after[0]!.bands.map((b) => b.pricePerMsf)).toEqual([110, 99]);
      // Applied again from the same preview (a lost answer, or a colleague's): nothing moves.
      const again = yield* rpc
        .applySupplierPriceChange({
          supplierCode,
          method: "pct",
          value: 10,
          rounding: "nearest",
          reason: "ZZ supplier letter",
          seen: preview.lines,
        })
        .pipe(Effect.flip);
      expect(again._tag).toBe("InvalidState");
      expect(
        (yield* est.listSupplierMaterials({ supplierCode }))[0]!.bands.map((b) => b.pricePerMsf),
      ).toEqual([110, 99]);
      const byChange = yield* rpc.listSupplierPriceHistory({ changeId: applied.id });
      expect(byChange).toHaveLength(1);
      expect(byChange[0]!.oldBands.map((b) => b.pricePerMsf)).toEqual([100, 90.4]);

      // An amount per MSF, only for grades matching the filter.
      const none = yield* rpc
        .previewSupplierPriceChange({
          supplierCode,
          method: "amount",
          value: -5,
          rounding: "none",
          gradeFilter: "NO-SUCH-GRADE",
        })
        .pipe(Effect.map((p) => p.lines.length));
      expect(none).toBe(0);
      const listed = yield* rpc.listSupplierPriceChanges({ supplierCode });
      expect(listed.map((c) => c.id)).toEqual([applied.id]);

      const tooMuch = yield* rpc
        .previewSupplierPriceChange({
          supplierCode,
          method: "amount",
          value: -500,
          rounding: "none",
        })
        .pipe(Effect.flip);
      expect(tooMuch._tag).toBe("ValidationFailed");
      // The history shows costs.
      const refused = yield* rpc
        .listSupplierPriceHistory({ supplierCode })
        .pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(refused._tag).toBe("Forbidden");
    }),
  );

  it.effect("recosts the specs on a machine from today's rates and records old and new", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const rpc = yield* changes;
        const spec = yield* specs;
        const customer = yield* fixtures.customer();
        const machine = yield* fixtures.machine();
        const open = yield* costedSpec(customer, machine);
        const frozen = yield* costedSpec(customer, machine);
        yield* spec.setSpecStatus({ specNo: frozen.specNo, status: "approved" });
        yield* fixtures.spec(customer, { machines: [machine], status: "pending" });
        const before = yield* spec.getSpec({ specNo: open.specNo });

        // More material waste in the boxes rates (rolled back with the test).
        yield* sql`
          INSERT INTO quoting_rates (rates_key, value) VALUES ('boxes', '{"wasteNormal": 2, "wasteSmall": 2.5}')
          ON CONFLICT (rates_key)
          DO UPDATE SET value = quoting_rates.value || '{"wasteNormal": 2, "wasteSmall": 2.5}'::jsonb
        `;

        const preview = yield* rpc.previewSpecRecost({ machineCode: machine });
        expect(preview.scopeLabel).toContain(machine);
        expect(preview.notCosted).toBe(1);
        expect(preview.items.map((i) => [i.specNo, i.recostable])).toEqual([
          [open.specNo, true],
          [frozen.specNo, false],
        ]);
        expect(preview.items[1]!.skipReason).toContain("Approved");
        const [b500] = preview.items[0]!.breaks;
        expect(b500!.oldCostPer1000).toBe(before.qtyBreaks[0]!.totalCostPer1000);
        expect(b500!.newCostPer1000!).toBeGreaterThan(b500!.oldCostPer1000!);
        expect(b500!.newPriceEach!).toBeGreaterThan(b500!.oldPriceEach!);
        // A preview changes nothing.
        const still = yield* spec.getSpec({ specNo: open.specNo });
        expect(still.qtyBreaks[0]!.totalCostPer1000).toBe(before.qtyBreaks[0]!.totalCostPer1000);

        const applied = yield* rpc.applySpecRecost({
          machineCode: machine,
          specNos: [open.specNo, frozen.specNo],
          reason: "ZZ rates changed",
        });
        expect(applied.items.map((i) => i.specNo)).toEqual([open.specNo]);
        expect(applied).toMatchObject({ reason: "ZZ rates changed", createdBy: "ZZ Test" });
        const after = yield* spec.getSpec({ specNo: open.specNo });
        expect(after.qtyBreaks[0]!.totalCostPer1000).toBe(b500!.newCostPer1000);
        expect(after.qtyBreaks[0]!.priceEach).toBe(b500!.newPriceEach);
        const kept = yield* spec.getSpec({ specNo: frozen.specNo });
        expect(kept.qtyBreaks[0]!.priceEach).not.toBe(b500!.newPriceEach);

        const again = yield* rpc.getSpecRecost({ id: applied.id });
        expect(again.items[0]!.breaks[0]).toMatchObject({
          quantity: 500,
          oldCostPer1000: b500!.oldCostPer1000,
          newCostPer1000: b500!.newCostPer1000,
        });
        const runs = yield* rpc.listSpecRecosts({});
        expect(runs.find((r) => r.id === applied.id)).toMatchObject({ specCount: 1 });

        const nothing = yield* rpc
          .applySpecRecost({ machineCode: machine, specNos: [frozen.specNo], reason: "ZZ" })
          .pipe(Effect.flip);
        expect(nothing._tag).toBe("ValidationFailed");
      }),
    ),
  );

  it.effect("recosts an item at the rates its quote copied from Setup, as they are today", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const rpc = yield* changes;
        const cost = yield* costing;
        const machine = yield* fixtures.machine();
        const spec = yield* costedSpec(yield* fixtures.customer(), machine);
        const setChip = (prices: ReadonlyArray<number>) => {
          const value = JSON.stringify({ chip: { label: "ZZ chip", prices } });
          return sql`
            INSERT INTO quoting_rates (rates_key, value) VALUES ('partition', ${value}::jsonb)
            ON CONFLICT (rates_key) DO UPDATE SET value = excluded.value
          `;
        };
        const chips = [100, 90, 80, 70, 60];
        yield* setChip(chips);
        // As converted from a chipboard partition quote.
        const inputs = JSON.stringify({
          columns: { mode: "qty", values: [500, 1000] },
          chipLabel: "ZZ chip",
          chipPrices: chips,
          setupFigures: Object.fromEntries(chips.map((p, i) => [`chip${i}`, p])),
        });
        yield* sql`
          UPDATE spec_costings c SET quote_type = 'partition', inputs = ${inputs}::jsonb
          FROM spec_versions v JOIN specs s ON s.id = v.spec_id
          WHERE v.id = c.spec_version_id AND s.item_no = ${spec.specNo}
        `;
        const costAt = rpc
          .previewSpecRecost({ machineCode: machine })
          .pipe(Effect.map((p) => p.items[0]!.breaks[0]!.newCostPer1000!));
        const was = yield* costAt;
        const today = chips.map((p) => p * 2);
        yield* setChip(today);
        const now = yield* costAt;
        expect(now).toBeGreaterThan(was);
        const applied = yield* rpc.applySpecRecost({
          machineCode: machine,
          specNos: [spec.specNo],
          reason: "ZZ chipboard went up",
        });
        expect(applied.items[0]!.breaks[0]!.newCostPer1000).toBe(now);
        const saved = yield* cost.getSpecCosting({ specNo: spec.specNo });
        expect(saved.inputs).toMatchObject({ chipPrices: today });
      }),
    ),
  );

  it.effect("deletes unused specs for good and refuses specs still in use", () =>
    Effect.gen(function* () {
      const rpc = yield* deletions;
      const spec = yield* specs;
      const customer = yield* fixtures.customer();
      const unused = yield* fixtures.spec(customer, { status: "pending" });
      const used = yield* fixtures.spec(customer, { status: "live" });
      yield* fixtures.finishedPart(used.specVersionId, customer);

      const checks = yield* rpc.previewSpecDeletion({
        specNos: [unused.specNo, used.specNo, "ZZNONE999"],
      });
      expect(checks.map((c) => [c.specNo, c.deletable])).toEqual([
        [unused.specNo, true],
        [used.specNo, false],
        ["ZZNONE999", false],
      ]);
      expect(checks[1]!.refusal).toContain("part number");
      expect(checks[2]!.refusal).toBe("No such item");

      const deleted = yield* rpc.deleteSpecs({
        specNos: [unused.specNo, used.specNo],
        reason: "ZZ duplicate entry",
      });
      expect(deleted).toEqual([unused.specNo]);
      const gone = yield* spec.getSpec({ specNo: unused.specNo }).pipe(Effect.flip);
      expect(gone._tag).toBe("NotFound");
      yield* spec.getSpec({ specNo: used.specNo });

      const log = yield* rpc.listSpecDeletions({});
      expect(log.find((d) => d.specNo === unused.specNo)).toMatchObject({
        customerCode: customer,
        versions: 1,
        reason: "ZZ duplicate entry",
        deletedBy: "ZZ Test",
      });
      const sql = yield* SqlClient.SqlClient;
      const snapshot = yield* sql<{ breaks: number }>`
        SELECT jsonb_array_length(snapshot -> 'versions' -> 0 -> 'breaks') AS breaks
        FROM spec_deletions WHERE item_no = ${unused.specNo}
      `;
      expect(snapshot[0]!.breaks).toBe(2);
    }),
  );
});
