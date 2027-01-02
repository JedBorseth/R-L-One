import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { RpcHandlers } from "../src/handlers.ts";
import { fixtures, layer, refusedAs, rpc, testLayer, zz } from "./support.ts";

/**
 * Careless input: one record edited in two tabs, part of a sheet or box, and numbers and names
 * nobody can mean.
 */

const changedBy = (what: string) => ({
  _tag: "InvalidState",
  message: expect.stringContaining(`changed the ${what}`),
});

layer(testLayer(RpcHandlers), { timeout: 30_000 })("rough input", (it) => {
  it("refuses the second save of a customer, supplier, part or machine edited twice", function* () {
    const code = yield* fixtures.customer();
    yield* rpc.updateCustomer({
      code: code as never,
      city: "ZZ Theirs",
      opened: { city: "" },
    });
    const customer = yield* rpc
      .updateCustomer({ code: code as never, city: "ZZ Mine", opened: { city: "" } })
      .pipe(Effect.flip);
    expect(customer).toMatchObject(changedBy("city"));
    // A field nobody else touched goes in, and theirs stays.
    const both = yield* rpc.updateCustomer({
      code: code as never,
      phone: "555-0100",
      opened: { phone: "" },
    });
    expect(both).toMatchObject({ city: "ZZ Theirs", phone: "555-0100" });

    const supplierCode = (yield* fixtures.supplier()) as never;
    yield* rpc.updateSupplier({ code: supplierCode, city: "ZZ Theirs", opened: { city: "" } });
    const supplier = yield* rpc
      .updateSupplier({ code: supplierCode, city: "ZZ Mine", opened: { city: "" } })
      .pipe(Effect.flip);
    expect(supplier).toMatchObject(changedBy("city"));

    const part = yield* rpc.createPart({
      kind: "other",
      partNo: zz("P"),
      description: "ZZ tape",
    });
    yield* rpc.updatePart({
      id: part.id,
      description: "ZZ theirs",
      opened: { description: "ZZ tape" },
    });
    const renamed = yield* rpc
      .updatePart({ id: part.id, description: "ZZ mine", opened: { description: "ZZ tape" } })
      .pipe(Effect.flip);
    expect(renamed).toMatchObject(changedBy("description"));

    const machine = yield* fixtures.machine();
    yield* rpc.updateMachine({
      code: machine,
      setupMinutes: 45,
      opened: { setupMinutes: 30 },
    });
    const setup = yield* rpc
      .updateMachine({ code: machine, setupMinutes: 20, opened: { setupMinutes: 30 } })
      .pipe(Effect.flip);
    expect(setup).toMatchObject(changedBy("setup time"));
  });

  it("refuses the second save of a complaint, board grade, flute or part price", function* () {
    const { complaintNo } = yield* rpc.createComplaint({
      customerCode: (yield* fixtures.customer()) as never,
      reasonCode: yield* fixtures.referenceCode("complaint_reason", zz("CR")),
      notes: "ZZ crushed",
    });
    const says = (notes: string) =>
      rpc.updateComplaint({ complaintNo, notes, opened: { notes: "ZZ crushed" } });
    yield* says("ZZ theirs");
    expect(yield* says("ZZ mine").pipe(Effect.flip)).toMatchObject(changedBy("notes"));

    const { id } = yield* rpc.createMaterial({ grade: zz("G"), description: "ZZ board" });
    const weighs = (lbsPerMsf: number) =>
      rpc.updateMaterial({ id, lbsPerMsf, opened: { lbsPerMsf: 0 } });
    yield* weighs(140);
    expect(yield* weighs(120).pipe(Effect.flip)).toMatchObject(changedBy("weight"));

    const flute = yield* rpc.upsertFlute({ code: zz("F").slice(0, 6), description: "ZZ" });
    const named = (description: string) =>
      rpc.upsertFlute({ code: flute.code, description, opened: { description: "ZZ" } });
    yield* named("ZZ theirs");
    expect(yield* named("ZZ mine").pipe(Effect.flip)).toMatchObject(changedBy("description"));

    const supplierCode = (yield* fixtures.supplier()) as never;
    const part = yield* rpc.createPart({
      kind: "other",
      partNo: zz("P"),
      description: "ZZ tape",
    });
    yield* rpc.upsertSupplierPartPrice({ supplierCode, partId: part.id, price: 1 });
    const costs = (price: number) =>
      rpc.upsertSupplierPartPrice({
        supplierCode,
        partId: part.id,
        price,
        opened: { price: 1 },
      });
    yield* costs(2);
    expect(yield* costs(3).pipe(Effect.flip)).toMatchObject(changedBy("price"));
  });

  it("keeps sheets whole, and lets what is sold by weight be split", function* () {
    const material = yield* rpc.createMaterial({
      grade: zz("G"),
      description: "ZZ board",
    });
    const board = yield* rpc.createPart({
      kind: "board",
      partNo: zz("B"),
      description: "ZZ sheets",
      materialId: material.id,
      deckle16ths: 640,
      chop16ths: 768,
    });
    yield* rpc
      .adjustStock({
        partId: board.id,
        quantityDelta: 1.5,
        reasonText: "ZZ count",
        confirmSharedStock: true,
      })
      .pipe(refusedAs("ValidationFailed", { message: expect.stringMatching(/whole/) }));
    const glue = yield* rpc.createPart({
      kind: "other",
      partNo: zz("K"),
      description: "ZZ glue",
    });
    const drum = yield* rpc.adjustStock({
      partId: glue.id,
      quantityDelta: 1.5,
      reasonText: "ZZ count",
      confirmSharedStock: true,
    });
    expect(drum.quantity).toBe(1.5);
  });

  it("receives and returns whole sheets only", function* () {
    const supplierCode = (yield* fixtures.supplier()) as never;
    const board = yield* fixtures.boardPart();
    yield* fixtures.supplies(supplierCode, board.materialId);
    const po = yield* rpc.createPurchaseOrder({
      type: "board",
      supplierCode,
      lines: [{ partId: board.partId, description: "ZZ sheets", quantity: 100, price: 2 }],
    });
    const poLineId = po.lines[0]!.id;
    const notWhole = {
      _tag: "ValidationFailed",
      message: expect.stringContaining("Sheets are counted whole"),
    };
    const half = yield* rpc
      .receiveGoods({ poNo: po.poNo, lines: [{ poLineId, quantity: 1.5 }] })
      .pipe(Effect.flip);
    expect(half).toMatchObject(notWhole);
    const grn = yield* rpc.receiveGoods({
      poNo: po.poNo,
      lines: [{ poLineId, quantity: 100 }],
    });
    const back = yield* rpc
      .returnToSupplier({ grnLineId: grn.lines[0]!.id, quantity: 1.5, reason: "ZZ crushed" })
      .pipe(Effect.flip);
    expect(back).toMatchObject(notWhole);
  });

  it("says a count has nothing to count, unless a place is being checked", function* () {
    const customerCode = (yield* fixtures.customer()) as never;
    yield* rpc
      .createStocktake({ scope: "finished", customerCode })
      .pipe(refusedAs("ValidationFailed", "nothing to count"));
    const place = yield* fixtures.referenceCode("location", zz("L"));
    const found = yield* rpc.createStocktake({ scope: "all", locationCode: place });
    expect(found.lineCount).toBe(0);
  });

  it("refuses an invoice line whose quantity and price can't both be meant", function* () {
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("T"), { ratePct: 5 });
    const customerCode = (yield* fixtures.customer(zz("C"), { taxCode })) as never;
    yield* rpc
      .createManualInvoice({
        customerCode,
        lines: [{ description: "ZZ boxes", quantity: 10_000_000, price: 1_000_000 }],
      })
      .pipe(refusedAs("ValidationFailed", "Line 1: 10,000,000 at $1,000,000.00 is too much"));
  });
});
