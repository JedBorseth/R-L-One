import { expect, layer } from "@effect/vitest";
import { SpecRpcs, specChargeAt } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { asRoles, fixtures, testLayer } from "./support.ts";

const client = RpcTest.makeClient(SpecRpcs);

/**
 * The spec editor's OrderlineBOX fields (PCKt001): hand holes and packing on a version, and
 * an additional charge's amount per quantity break (PCKt001dcp).
 */
layer(testLayer(SpecHandlers))("item packing and charges per break", (it) => {
  it.effect("keeps hand holes and packing, and carries them to a new version", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode, { status: "pending" });
      expect(yield* rpc.getSpec({ specNo: spec.specNo })).toMatchObject({
        handHoles: "none",
        labelsPerPallet: 0,
        straps: 0,
        maxPalletHeight16ths: 0,
        overhang: false,
        shrinkWrap: false,
        shroud: "none",
        palletQtyFixed: false,
      });

      const packing = {
        handHoles: "cut_and_creased",
        palletQty: 400,
        palletQtyFixed: true,
        labelsPerPallet: 2,
        straps: 4,
        maxPalletHeight16ths: 768,
        overhang: true,
        shrinkWrap: true,
        shroud: "both",
      } as const;
      const saved = yield* rpc.updateSpecVersion({ specNo: spec.specNo, ...packing });
      expect(saved).toMatchObject(packing);

      yield* rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
      const raised = yield* rpc.raiseSpecVersion({ specNo: spec.specNo, versionReason: "Art" });
      expect(raised).toMatchObject({ versionNo: 2, ...packing });
      const copied = yield* rpc.cloneSpec({ specNo: spec.specNo });
      expect(copied).toMatchObject(packing);
    }),
  );

  it.effect("keeps a charge's amount per quantity break", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const customerCode = yield* fixtures.customer();
      // Breaks at 500 and 1000.
      const spec = yield* fixtures.spec(customerCode, { status: "pending" });
      const saved = yield* rpc.setSpecCharges({
        specNo: spec.specNo,
        charges: [
          {
            description: "ZZ packing",
            unitCode: "EAC",
            price: 0.08,
            amounts: [
              { quantity: 1000, amount: 0.05 },
              { quantity: 500, amount: 0.06 },
            ],
          },
          { description: "ZZ die", price: 450 },
        ],
      });
      const [packing, die] = saved.charges;
      expect(packing).toMatchObject({
        price: 0.08,
        amounts: [
          { quantity: 500, amount: 0.06 },
          { quantity: 1000, amount: 0.05 },
        ],
      });
      expect(die!.amounts).toEqual([]);
      // Below the first break the price; from a break, its amount.
      expect([250, 500, 999, 1000, 5000].map((q) => specChargeAt(packing!, q))).toEqual([
        0.08, 0.06, 0.06, 0.05, 0.05,
      ]);
      expect(specChargeAt(die!, 1000)).toBe(450);

      const twice = yield* rpc
        .setSpecCharges({
          specNo: spec.specNo,
          charges: [
            {
              description: "ZZ packing",
              price: 1,
              amounts: [
                { quantity: 500, amount: 1 },
                { quantity: 500, amount: 2 },
              ],
            },
          ],
        })
        .pipe(Effect.flip);
      expect(twice._tag).toBe("ValidationFailed");

      // A new version carries the amounts; a role without prices sees none.
      yield* rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
      const raised = yield* rpc.raiseSpecVersion({ specNo: spec.specNo, versionReason: "Art" });
      expect(raised.charges[0]!.amounts.map((a) => a.amount)).toEqual([0.06, 0.05]);
      const shopfloor = yield* rpc.getSpec({ specNo: spec.specNo }).pipe(asRoles(["shopfloor"]));
      expect(shopfloor.charges.map((c) => [c.price, c.amounts])).toEqual([
        [null, []],
        [null, []],
      ]);
    }),
  );
});
