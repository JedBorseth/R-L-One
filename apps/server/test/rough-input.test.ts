import { expect, layer } from "@effect/vitest";
import { RlOneRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import { RpcHandlers } from "../src/handlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * Careless input: one record edited in two tabs, part of a sheet or box, and numbers and names
 * nobody can mean.
 */

const changedBy = (what: string) => ({
  _tag: "InvalidState",
  message: expect.stringContaining(`changed the ${what}`),
});

layer(testLayer(RpcHandlers), { timeout: 30_000 })("rough input", (it) => {
  it.effect("refuses the second save of a customer, supplier, part or machine edited twice", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);

      const code = yield* fixtures.customer();
      yield* client.updateCustomer({
        code: code as never,
        city: "ZZ Theirs",
        opened: { city: "" },
      });
      const customer = yield* client
        .updateCustomer({ code: code as never, city: "ZZ Mine", opened: { city: "" } })
        .pipe(Effect.flip);
      expect(customer).toMatchObject(changedBy("city"));
      // A field nobody else touched goes in, and theirs stays.
      const both = yield* client.updateCustomer({
        code: code as never,
        phone: "555-0100",
        opened: { phone: "" },
      });
      expect(both).toMatchObject({ city: "ZZ Theirs", phone: "555-0100" });

      const supplierCode = (yield* fixtures.supplier()) as never;
      yield* client.updateSupplier({ code: supplierCode, city: "ZZ Theirs", opened: { city: "" } });
      const supplier = yield* client
        .updateSupplier({ code: supplierCode, city: "ZZ Mine", opened: { city: "" } })
        .pipe(Effect.flip);
      expect(supplier).toMatchObject(changedBy("city"));

      const part = yield* client.createPart({
        kind: "other",
        partNo: zz("P"),
        description: "ZZ tape",
      });
      yield* client.updatePart({
        id: part.id,
        description: "ZZ theirs",
        opened: { description: "ZZ tape" },
      });
      const renamed = yield* client
        .updatePart({ id: part.id, description: "ZZ mine", opened: { description: "ZZ tape" } })
        .pipe(Effect.flip);
      expect(renamed).toMatchObject(changedBy("description"));

      const machine = yield* fixtures.machine();
      yield* client.updateMachine({
        code: machine,
        setupMinutes: 45,
        opened: { setupMinutes: 30 },
      });
      const setup = yield* client
        .updateMachine({ code: machine, setupMinutes: 20, opened: { setupMinutes: 30 } })
        .pipe(Effect.flip);
      expect(setup).toMatchObject(changedBy("setup time"));
    }),
  );

  it.effect("keeps sheets whole, and lets what is sold by weight be split", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const material = yield* client.createMaterial({
        grade: zz("G"),
        description: "ZZ board",
      });
      const board = yield* client.createPart({
        kind: "board",
        partNo: zz("B"),
        description: "ZZ sheets",
        materialId: material.id,
        deckle16ths: 640,
        chop16ths: 768,
      });
      const half = yield* client
        .adjustStock({
          partId: board.id,
          quantityDelta: 1.5,
          reasonText: "ZZ count",
          confirmSharedStock: true,
        })
        .pipe(Effect.flip);
      expect(half).toMatchObject({
        _tag: "ValidationFailed",
        message: expect.stringMatching(/whole/),
      });
      const glue = yield* client.createPart({
        kind: "other",
        partNo: zz("K"),
        description: "ZZ glue",
      });
      const drum = yield* client.adjustStock({
        partId: glue.id,
        quantityDelta: 1.5,
        reasonText: "ZZ count",
        confirmSharedStock: true,
      });
      expect(drum.quantity).toBe(1.5);
    }),
  );

  it.effect("receives and returns whole sheets only", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const supplierCode = (yield* fixtures.supplier()) as never;
      const board = yield* fixtures.boardPart();
      yield* fixtures.supplies(supplierCode, board.materialId);
      const po = yield* client.createPurchaseOrder({
        type: "board",
        supplierCode,
        lines: [{ partId: board.partId, description: "ZZ sheets", quantity: 100, price: 2 }],
      });
      const poLineId = po.lines[0]!.id;
      const notWhole = {
        _tag: "ValidationFailed",
        message: expect.stringContaining("Sheets are counted whole"),
      };
      const half = yield* client
        .receiveGoods({ poNo: po.poNo, lines: [{ poLineId, quantity: 1.5 }] })
        .pipe(Effect.flip);
      expect(half).toMatchObject(notWhole);
      const grn = yield* client.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId, quantity: 100 }],
      });
      const back = yield* client
        .returnToSupplier({ grnLineId: grn.lines[0]!.id, quantity: 1.5, reason: "ZZ crushed" })
        .pipe(Effect.flip);
      expect(back).toMatchObject(notWhole);
    }),
  );

  it.effect("says a count has nothing to count, unless a place is being checked", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const customerCode = (yield* fixtures.customer()) as never;
      const empty = yield* client
        .createStocktake({ scope: "finished", customerCode })
        .pipe(Effect.flip);
      expect(empty).toMatchObject({
        _tag: "ValidationFailed",
        message: expect.stringContaining("nothing to count"),
      });
      const place = yield* fixtures.referenceCode("location", zz("L"));
      const found = yield* client.createStocktake({ scope: "all", locationCode: place });
      expect(found.lineCount).toBe(0);
    }),
  );

  it.effect("refuses an invoice line whose quantity and price can't both be meant", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const taxCode = yield* fixtures.referenceCode("tax_code", zz("T"), { ratePct: 5 });
      const customerCode = (yield* fixtures.customer(zz("C"), { taxCode })) as never;
      const huge = yield* client
        .createManualInvoice({
          customerCode,
          lines: [{ description: "ZZ boxes", quantity: 10_000_000, price: 1_000_000 }],
        })
        .pipe(Effect.flip);
      expect(huge).toMatchObject({
        _tag: "ValidationFailed",
        message: expect.stringContaining("Line 1: 10,000,000 at $1,000,000 is too much"),
      });
    }),
  );
});
