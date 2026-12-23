import { expect, layer } from "@effect/vitest";
import { ExpectedDeliveryRpcs, type IsoDate, PurchasingRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import { ExpectedDeliveryHandlers } from "../src/purchasing/expectedDeliveryHandlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { asRoles, fixtures, testLayer } from "./support.ts";

/** Expected deliveries (Trello card gzqTGmMy): ETAs kept apart from due dates, with history. */

/** A date far from any real one, its own for each test. */
const farDate = (): IsoDate => {
  const year = 2060 + Math.floor(Math.random() * 30);
  const month = String(1 + Math.floor(Math.random() * 12)).padStart(2, "0");
  const day = String(1 + Math.floor(Math.random() * 20)).padStart(2, "0");
  return `${year}-${month}-${day}` as IsoDate;
};

const plusDays = (iso: IsoDate, days: number): IsoDate => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10) as IsoDate;
};

layer(testLayer(Layer.mergeAll(PurchasingHandlers, ExpectedDeliveryHandlers)))(
  "expected deliveries",
  (it) => {
    it.effect("lists board sheets still to come with size, grade and the due date as ETA", () =>
      Effect.gen(function* () {
        const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
        const rpc = yield* RpcTest.makeClient(ExpectedDeliveryRpcs);
        const supplierCode = yield* fixtures.supplier();
        const { partId, materialId } = yield* fixtures.boardPart();
        yield* fixtures.supplies(supplierCode, materialId);
        const due = farDate();
        const po = yield* purchasing.createPurchaseOrder({
          type: "board",
          supplierCode,
          lines: [{ partId, quantity: 500, dueOn: due }],
        });
        const sundry = yield* purchasing.createPurchaseOrder({
          type: "sundry",
          supplierCode,
          lines: [{ description: "ZZ ink", quantity: 4, price: 1, dueOn: due }],
        });

        const sheets = yield* rpc.listExpectedDeliveries({ supplierCode, kinds: ["sheets"] });
        expect(sheets).toHaveLength(1);
        expect(sheets[0]).toMatchObject({
          poNo: po.poNo,
          kind: "sheets",
          width16ths: 768,
          length16ths: 1280,
          outstandingQty: 500,
          dueOn: due,
          etaOn: due,
          etaSet: false,
          status: "not_confirmed",
          daysLate: 0,
          ourPickup: false,
          changeCount: 0,
        });
        expect(sheets[0]!.boardGrade).not.toBeNull();

        const all = yield* rpc.listExpectedDeliveries({ supplierCode });
        expect(all.map((d) => `${d.poNo}:${d.kind}`).sort()).toEqual(
          [`${po.poNo}:sheets`, `${sundry.poNo}:other`].sort(),
        );
      }),
    );

    it.effect("moves several lines at once, keeps the due date and records each change", () =>
      Effect.gen(function* () {
        const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
        const rpc = yield* RpcTest.makeClient(ExpectedDeliveryRpcs);
        const supplierCode = yield* fixtures.supplier();
        const due = farDate();
        const po = yield* purchasing.createPurchaseOrder({
          type: "sundry",
          supplierCode,
          lines: [
            { description: "ZZ ink 1", quantity: 10, price: 1, dueOn: due },
            { description: "ZZ ink 2", quantity: 10, price: 1, dueOn: due },
          ],
        });
        const ids = po.lines.map((l) => l.id);
        const eta = plusDays(due, 3);

        const moved = yield* rpc.setExpectedDeliveryEta({
          poLineIds: ids,
          etaOn: eta,
          etaPart: "pm",
          confirmed: true,
          note: "ZZ supplier truck booked",
        });
        expect(moved.map((d) => [d.poLineId, d.etaOn, d.etaPart, d.dueOn, d.daysLate])).toEqual([
          [ids[0], eta, "pm", due, 3],
          [ids[1], eta, "pm", due, 3],
        ]);
        expect(moved[0]).toMatchObject({
          etaSet: true,
          confirmed: true,
          status: "confirmed",
          lastNote: "ZZ supplier truck booked",
          changeCount: 1,
        });

        // Moving again without saying keeps the confirmation; the history is newest first.
        yield* rpc.setExpectedDeliveryEta({
          poLineIds: [ids[0]!],
          etaOn: plusDays(due, 5),
          etaPart: null,
          note: "",
        });
        const changes = yield* rpc.listExpectedDeliveryChanges({ poLineId: ids[0]! });
        expect(changes.map((c) => [c.fromOn, c.fromPart, c.toOn, c.toPart, c.confirmed])).toEqual([
          [eta, "pm", plusDays(due, 5), null, true],
          [due, null, eta, "pm", true],
        ]);
        expect(changes[0]!.changedByName).toBe("ZZ Test");

        // The PO line's own due date is untouched.
        const order = yield* purchasing.getPurchaseOrder({ poNo: po.poNo });
        expect(order.lines.map((l) => l.dueOn)).toEqual([due, due]);
      }),
    );

    it.effect("sets where it is unloaded and the pallets coming", () =>
      Effect.gen(function* () {
        const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
        const rpc = yield* RpcTest.makeClient(ExpectedDeliveryRpcs);
        const supplierCode = yield* fixtures.supplier();
        const machine = yield* fixtures.machine();
        const po = yield* purchasing.createPurchaseOrder({
          type: "sundry",
          supplierCode,
          lines: [{ description: "ZZ goods", quantity: 10, price: 1, dueOn: farDate() }],
        });
        const id = po.lines[0]!.id;

        const noMachine = yield* rpc
          .setExpectedDeliveryDetails({ poLineId: id, unloadSpot: "machine" })
          .pipe(Effect.flip);
        expect(noMachine._tag).toBe("InvalidState");

        const set = yield* rpc.setExpectedDeliveryDetails({
          poLineId: id,
          unloadSpot: "machine",
          unloadMachineCode: machine,
          pallets: 3,
        });
        expect(set).toMatchObject({
          unloadSpot: "machine",
          unloadMachineCode: machine,
          pallets: 3,
          palletsSet: true,
          etaSet: false,
        });
        const staged = yield* rpc.setExpectedDeliveryDetails({
          poLineId: id,
          unloadSpot: "staging",
        });
        expect(staged).toMatchObject({
          unloadSpot: "staging",
          unloadMachineCode: null,
          pallets: 3,
        });
      }),
    );

    it.effect("is late once the ETA has passed, and gone once received in full", () =>
      Effect.gen(function* () {
        const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
        const rpc = yield* RpcTest.makeClient(ExpectedDeliveryRpcs);
        const supplierCode = yield* fixtures.supplier();
        const po = yield* purchasing.createPurchaseOrder({
          type: "sundry",
          supplierCode,
          lines: [
            { description: "ZZ goods", quantity: 10, price: 1, dueOn: "2001-01-02" as IsoDate },
          ],
        });
        const id = po.lines[0]!.id;
        const [late] = yield* rpc.listExpectedDeliveries({ supplierCode });
        expect(late).toMatchObject({ status: "late", etaOn: "2001-01-02" });

        yield* purchasing.receiveGoods({ poNo: po.poNo, lines: [{ poLineId: id, quantity: 10 }] });
        expect(yield* rpc.listExpectedDeliveries({ supplierCode })).toEqual([]);
        const refused = yield* rpc
          .setExpectedDeliveryEta({ poLineIds: [id], etaOn: farDate(), etaPart: null, note: "" })
          .pipe(Effect.flip);
        expect(refused._tag).toBe("InvalidState");
      }),
    );

    it.effect("lets the shop floor see expected deliveries but not change them", () =>
      Effect.gen(function* () {
        const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
        const rpc = yield* RpcTest.makeClient(ExpectedDeliveryRpcs);
        const supplierCode = yield* fixtures.supplier();
        const po = yield* purchasing.createPurchaseOrder({
          type: "sundry",
          supplierCode,
          lines: [{ description: "ZZ goods", quantity: 10, price: 1, dueOn: farDate() }],
        });
        const seen = yield* rpc
          .listExpectedDeliveries({ supplierCode })
          .pipe(asRoles(["shopfloor"]));
        expect(seen).toHaveLength(1);
        const refused = yield* rpc
          .setExpectedDeliveryEta({
            poLineIds: [po.lines[0]!.id],
            etaOn: farDate(),
            etaPart: "am",
            note: "",
          })
          .pipe(asRoles(["shopfloor"]), Effect.flip);
        expect(refused._tag).toBe("Forbidden");
      }),
    );
  },
);
