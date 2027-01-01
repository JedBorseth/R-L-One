import { expect, layer } from "@effect/vitest";
import {
  EmptyPalletRpcs,
  type IsoDate,
  ProductionRpcs,
  PurchasingRpcs,
  palletsToOrderQty,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { EmptyPalletHandlers } from "../src/stock/emptyPalletHandlers.ts";
import { fixtures, rolledBack, testLayer, zz } from "./support.ts";

const TestLive = testLayer(
  Layer.mergeAll(EmptyPalletHandlers, ProductionHandlers, PurchasingHandlers),
);

const CodeRow = Schema.Struct({ code: Schema.NullOr(Schema.String), active: Schema.Boolean });
const decodeCodes = Schema.decodeUnknownEffect(Schema.Array(CodeRow));

/** A size no other test has: "ZZAB x 48". */
const newSize = () => `${zz().slice(0, 6)} x 48`;

layer(TestLive)("empty pallets", (it) => {
  it("proposes what open jobs and the minimum need, less on hand and on order", () => {
    const base = { onHand: 0, onOrder: 0, minStock: 0, demand: 0, orderQty: 0 };
    expect(palletsToOrderQty(base)).toBe(0);
    // 87 on hand, a minimum of 100: 13 short, but the usual order is 50.
    expect(palletsToOrderQty({ ...base, onHand: 87, minStock: 100, orderQty: 50 })).toBe(50);
    expect(palletsToOrderQty({ ...base, onHand: 20, minStock: 100, orderQty: 50 })).toBe(80);
    // Jobs need 30 on top of the minimum; what is on order counts.
    expect(palletsToOrderQty({ ...base, onHand: 60, onOrder: 20, minStock: 100, demand: 30 })).toBe(
      50,
    );
    // Covered: nothing to order. A count below 0 counts as none.
    expect(palletsToOrderQty({ ...base, onHand: 130, minStock: 100, demand: 30 })).toBe(0);
    expect(palletsToOrderQty({ ...base, onHand: -5, demand: 2 })).toBe(2);
  });

  it.effect("merges a size kept under two codes, moving its items to the one kept", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const size = newSize();
        const twin = size.replace(/\s+/g, "").replace("x", "");
        yield* sql`
          INSERT INTO reference_codes (kind, code, description)
          VALUES ('pallet_type', ${twin}, ${size}), ('pallet_type', ${size}, ${size})
        `.pipe(Effect.orDie);
        const customerCode = yield* fixtures.customer();
        const { specVersionId } = yield* fixtures.spec(customerCode);
        yield* sql`
          UPDATE spec_versions SET pallet_type_code = ${twin} WHERE id = ${specVersionId}
        `.pipe(Effect.orDie);

        // Only these two codes: other tests' pallet types are left alone.
        yield* sql`
          SELECT merge_pallet_type_duplicates(ARRAY[${twin}, ${size}]::text[])
        `.pipe(Effect.orDie);

        const codes = yield* sql`
          SELECT code, active FROM reference_codes
          WHERE kind = 'pallet_type' AND code IN (${twin}, ${size}) ORDER BY active DESC
        `.pipe(Effect.flatMap(decodeCodes), Effect.orDie);
        expect(codes).toEqual([
          { code: size, active: true },
          { code: twin, active: false },
        ]);
        const [item] = yield* sql`
          SELECT pallet_type_code AS code, true AS active FROM spec_versions
          WHERE id = ${specVersionId}
        `.pipe(Effect.flatMap(decodeCodes), Effect.orDie);
        expect(item?.code).toBe(size);
      }),
    ),
  );

  it.effect("counts, uses, reuses, takes off and orders a stocked size", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const pallets = yield* RpcTest.makeClient(EmptyPalletRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const description = newSize();

      // A new size, stocked, bought from the supplier at $12 with a minimum of 100.
      const added = yield* pallets.upsertPalletSize({
        code: description,
        description,
        stocked: true,
        supplierCode,
        price: 12,
        minStock: 100,
        orderQty: 50,
      });
      expect([added.stocked, added.onHand, added.price, added.belowMin]).toEqual([
        true,
        0,
        12,
        true,
      ]);
      const code = added.code;
      // Adding the code again, as another size, is refused, not taken as a change.
      const twice = yield* pallets
        .upsertPalletSize({ code, description: newSize(), stocked: false, create: true })
        .pipe(Effect.flip);
      expect(twice._tag).toBe("AlreadyExists");
      // The same size under another code is refused.
      const again = yield* pallets
        .upsertPalletSize({
          code: description.replace(/\s+/g, ""),
          description: description.replace(/\s+/g, ""),
          stocked: true,
        })
        .pipe(Effect.flip);
      expect(again._tag).toBe("AlreadyExists");

      // Counted at 100, then 80: the row shows the last count's old and new amounts.
      yield* pallets.countEmptyPallets({ code, count: 100, was: 0 });
      const counted = yield* pallets.countEmptyPallets({ code, count: 80, was: 100 });
      expect(counted.onHand).toBe(80);
      expect([counted.lastCount?.before, counted.lastCount?.after]).toEqual([100, 80]);
      expect(counted.lastCount?.byName).toBe("ZZ Test");
      // A count typed over stock that moved since is refused.
      const stale = yield* pallets
        .countEmptyPallets({ code, count: 70, was: 100 })
        .pipe(Effect.flip);
      expect(stale._tag).toBe("InvalidState");

      // An item packed 200 to a pallet on the size: a job for 1,000 will use 5.
      const customerCode = yield* fixtures.customer();
      const machine = yield* fixtures.machine();
      const { specVersionId } = yield* fixtures.spec(customerCode, { machines: [machine] });
      yield* sql`
        UPDATE spec_versions SET pallet_type_code = ${code}, pallet_qty = 200
        WHERE id = ${specVersionId}
      `.pipe(Effect.orDie);
      const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
      const { woNo } = yield* production.createStockWorksOrder({
        partId,
        quantity: 1000,
        dueOn: "2033-03-03" as IsoDate,
      });
      const find = Effect.map(pallets.listPalletSizes({}), (sizes) =>
        sizes.find((s) => s.code === code),
      );
      expect([(yield* find)?.jobs, (yield* find)?.demand, (yield* find)?.items]).toEqual([1, 5, 1]);

      // Booked to stock on 5 pallets, which name no size: the item's size comes off.
      const receipt = yield* production.bookToStock({
        woNo,
        quantity: 1000,
        pallets: Array.from({ length: 5 }, () => ({ quantity: 200 })),
      });
      expect([(yield* find)?.onHand, (yield* find)?.demand]).toEqual([75, 0]);
      // Reversed: they go back.
      yield* production.reverseJobReceipt({ receiptId: receipt.id, reason: "Booked twice" });
      expect((yield* find)?.onHand).toBe(80);

      // 10 reused from a board delivery, 3 broken.
      yield* pallets.addReusedPallets({ code, quantity: 10, note: "Board delivery" });
      const taken = yield* pallets.takeOffEmptyPallets({ code, quantity: 3, reason: "Broken" });
      expect(taken.onHand).toBe(87);
      const tooMany = yield* pallets
        .takeOffEmptyPallets({ code, quantity: 1000, reason: "Broken" })
        .pipe(Effect.flip);
      expect(tooMany._tag).toBe("InsufficientStock");

      const history = yield* pallets.emptyPalletHistory({ code });
      expect(history.slice(0, 4).map((h) => [h.type, h.before, h.after])).toEqual([
        ["adjustment", 90, 87],
        ["pallet_reuse", 80, 90],
        ["pallet_use", 75, 80],
        ["pallet_use", 80, 75],
      ]);
      expect(history[0]?.reason).toBe("Broken");

      // Below the minimum: 13 short, so the usual order of 50 is proposed.
      const proposals = yield* pallets.emptyPalletsToOrder();
      const line = proposals
        .find((p) => p.supplierCode === supplierCode)
        ?.lines.find((l) => l.code === code);
      expect([line?.quantity, line?.belowMin, line?.price]).toEqual([50, true, 12]);

      // Ordered as 60 and received: on hand goes up.
      const po = yield* pallets.raiseEmptyPalletOrder({
        supplierCode,
        lines: [{ partId: line!.partId, quantity: 60 }],
      });
      expect(po.type).toBe("sundry");
      expect(po.lines.map((l) => [l.quantity, l.price, l.unitCode])).toEqual([[60, 12, "EAC"]]);
      expect((yield* find)?.onOrder).toBe(60);
      yield* purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: po.lines[0]!.id, quantity: 60 }],
      });
      expect([(yield* find)?.onHand, (yield* find)?.onOrder]).toEqual([147, 0]);

      // A size with stock can't stop being stocked.
      const unstock = yield* pallets
        .upsertPalletSize({ code, description, stocked: false })
        .pipe(Effect.flip);
      expect(unstock._tag).toBe("InvalidState");
    }),
  );
});
