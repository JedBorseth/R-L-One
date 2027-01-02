import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { draftInvoice, taxedCustomer } from "./office-records.ts";
import { creditLines, issuedInvoice, newItem, orderItem } from "./records.ts";
import { day, fixtures, refusedAs, rpc, sql, suite, update, zz } from "./support.ts";

/**
 * A price typed per area, weight or pallet is billed by the piece's size, weight or pallet
 * quantity, never as if it were per piece (docs/sales.md, "How a line is priced").
 */

/**
 * A customer with two parts of 32 ft²: a 48" x 96" stock sheet, and an item cut from board of
 * 125 lb per 1,000 ft² (4 lb each), 500 to a pallet.
 */
const setup = Effect.gen(function* () {
  const { customerCode } = yield* taxedCustomer(0);
  const sheet = yield* fixtures.boardPart(zz("G"), 768, 1536);
  yield* update("materials", { id: sheet.materialId }, { lbsPerMsf: 125 });
  const item = yield* newItem({
    customerCode,
    version: {
      blankWidth16ths: 768,
      blankLength16ths: 1536,
      palletQty: 500,
      stockBoardPartId: sheet.partId,
    },
  });
  return { ...item, sheetId: sheet.partId, itemId: item.partId };
});

/** An invoice line for 1,000 of a part, at a price by some unit. */
const line = (partId: number, price: number, priceUnitCode: string) => ({
  description: "ZZ",
  partId,
  quantity: 1000,
  price,
  priceUnitCode,
  costPrice: 1,
});

suite("prices per area, weight and pallet", (it) => {
  it("bills a manual invoice line by what one piece comes to", function* () {
    const { customerCode, sheetId, itemId } = yield* setup;
    const invoice = yield* draftInvoice(customerCode, [
      line(sheetId, 50, "MSF"),
      line(itemId, 50, "MSF"),
      line(itemId, 0.05, "FT2"),
      line(itemId, 800, "PAL"),
      line(itemId, 0.5, "LB"),
      line(itemId, 1.6, "EAC"),
    ]);
    // 32 ft² at $50 per 1,000 ft² is $1.60 each; $800 for 500 too; 4 lb at $0.50 is $2.00.
    expect(invoice.lines.map((l) => [l.price, l.priceUnitCode, l.goodsValue])).toEqual([
      [1600, "THO", 1600],
      [1600, "THO", 1600],
      [1600, "THO", 1600],
      [1600, "THO", 1600],
      [2000, "THO", 2000],
      [1.6, "EAC", 1600],
    ]);
  });

  it("refuses a unit when what one piece comes to is not on file", function* () {
    const { customerCode, itemId, specVersionId } = yield* setup;
    yield* update("spec_versions", { id: specVersionId }, { blankWidth16ths: 0, palletQty: 0 });
    for (const [unit, missing] of [
      ["MSF", "blank size"],
      ["LB", "weight"],
      ["PAL", "quantity per pallet"],
    ] as const) {
      const sized = line(itemId, 50, unit);
      yield* draftInvoice(customerCode, [sized]).pipe(refusedAs("ValidationFailed", missing));
      // A line with no part has no size either.
      const { partId: _, ...typed } = sized;
      yield* draftInvoice(customerCode, [typed]).pipe(refusedAs("ValidationFailed"));
    }
    // Nothing about a piece says how many litres it is.
    yield* draftInvoice(customerCode, [line(itemId, 50, "LTR")]).pipe(
      refusedAs("ValidationFailed"),
    );
  });

  /** As the old system's table has them: three square metres, two of them called a quantity. */
  const importedUnits = Effect.gen(function* () {
    for (const [code, unitType, perValue] of [
      ["M2", "measure", 1],
      ["SQM", "measure", 1],
      ["SM", "quantity", 1],
      ["EA", "quantity", 1],
      ["TH", "quantity", 1000],
      ["TTH", "quantity", 10_000],
      ["LBS", "weight", 1],
      ["CAS", "quantity", 1],
      ["ROL", "quantity", 1],
      ["MTR", "quantity", 1],
    ] as const) {
      yield* sql`
        INSERT INTO reference_codes (kind, code, description, attributes)
        VALUES ('unit', ${code}, ${`ZZ ${code}`}, ${JSON.stringify({ unitType, perValue })}::jsonb)
        ON CONFLICT (kind, code) DO NOTHING
      `;
    }
  });

  it("bills each of the old system's units by what it says, or refuses it", function* () {
    const { customerCode, itemId } = yield* setup;
    yield* importedUnits;
    const invoice = yield* draftInvoice(customerCode, [
      line(itemId, 50, "M2"),
      line(itemId, 50, "SQM"),
      line(itemId, 50, "SM"),
      line(itemId, 0.5, "LBS"),
      line(itemId, 500, "TNE"),
      line(itemId, 1.6, "EA"),
      line(itemId, 1600, "TH"),
      line(itemId, 16_000, "TTH"),
    ]);
    // 32 ft² is 2.973 m², at $50 $148.645 each; 4 lb is 1.814 kg, at $500 a tonne $907.185 per 1,000.
    expect(invoice.lines.map((l) => l.goodsValue)).toEqual([
      148_644.86, 148_644.86, 148_644.86, 2000, 907.19, 1600, 1600, 1600,
    ]);

    const draft = yield* rpc.createSpec({ customerCode });
    for (const [unit, per] of [
      ["CAS", "case"],
      ["ROL", "roll"],
      ["LTR", "litre"],
      ["MTR", "metre"],
    ] as const) {
      yield* draftInvoice(customerCode, [line(itemId, 50, unit)]).pipe(
        refusedAs("ValidationFailed", {
          message: `Line 1: a price per ${per} can't be worked out for pieces: price it each, per 1,000 or as a lot`,
        }),
      );
      yield* rpc
        .updateSpecVersion({ specNo: draft.specNo, priceUnitCode: unit })
        .pipe(refusedAs("ValidationFailed"));
    }
  });

  it("bills a charge item set up per pallet by its count of pallets", function* () {
    const { customerCode } = yield* taxedCustomer(0);
    const perPallet = { price: 45, priceUnit: "PAL" };
    const chargeType = yield* fixtures.referenceCode("charge_type", zz("CH"), perPallet);
    const invoice = yield* draftInvoice(customerCode, [
      { description: "", chargeType, quantity: 3 },
    ]);
    expect(invoice.lines[0]).toMatchObject({ price: 45, goodsValue: 135 });
  });

  it("bills a charge item set up per tonne by its count of tonnes", function* () {
    const { customerCode } = yield* taxedCustomer(0);
    // The old system's table has a tonne as 1,000 (kg); 2 tonnes at $100 came to $0.20.
    const tonne = zz("TNE");
    const unit = { unitType: "weight", perValue: 1000 };
    yield* fixtures.referenceCode("unit", tonne, unit);
    const perTonne = { price: 100, priceUnit: tonne };
    const chargeType = yield* fixtures.referenceCode("charge_type", zz("CH"), perTonne);
    const invoice = yield* draftInvoice(customerCode, [
      { description: "", chargeType, quantity: 2 },
    ]);
    expect(invoice.lines[0]).toMatchObject({ price: 100, goodsValue: 200 });
  });

  it("amends an issued line to a price per 1,000 ft², and rounds prices to 3 decimals", function* () {
    const { customerCode, sheetId } = yield* setup;
    const { invoiceNo, lines } = yield* issuedInvoice(customerCode, [
      { description: "ZZ sheet", partId: sheetId, quantity: 1000, price: 1 },
      { description: "ZZ typed", quantity: 100_000, price: 1 },
    ]);
    const [sheet, typed] = lines;

    const amended = yield* rpc.amendIssuedInvoice({
      invoiceNo,
      reason: "ZZ agreed per 1,000 ft²",
      lines: [
        { invoiceLineId: sheet!.id, price: 50, priceUnitCode: "MSF" },
        { invoiceLineId: typed!.id, price: 0.12345 },
      ],
    });
    expect(amended.lines.map((l) => [l.price, l.priceUnitCode, l.goodsValue])).toEqual([
      [1600, "THO", 1600],
      [0.123, "EAC", 12_300],
    ]);

    yield* rpc
      .amendIssuedInvoice({
        invoiceNo,
        reason: "ZZ",
        lines: [{ invoiceLineId: typed!.id, priceUnitCode: "MSF" }],
      })
      .pipe(refusedAs("ValidationFailed"));

    // A price credit is to 3 decimals too: 100,000 at 0.012, not 0.0123.
    const credit = yield* creditLines(invoiceNo, [[typed!.id, 100_000, 0.0123]]);
    expect(credit.lines[0]).toMatchObject({ price: 0.012, goodsValue: 1200 });
  });

  it("orders at a price per 1,000 ft², and prices an item only by the piece", function* () {
    const { customerCode, specNo } = yield* setup;
    const perArea = { quantity: 1000, priceUnitCode: "MSF", dueOn: day("2034-07-15") };
    const typed = yield* orderItem(specNo, { ...perArea, price: 50 });
    expect(typed.line).toMatchObject({ price: 1600, priceUnitCode: "THO", lineValue: 1600 });
    // Without a price the item's own break prices it: 1,000 at 1.50 each.
    const quoted = yield* orderItem(specNo, perArea);
    expect(quoted.line).toMatchObject({ price: 1500, priceUnitCode: "THO", lineValue: 1500 });

    const draft = yield* rpc.createSpec({ customerCode });
    yield* rpc
      .updateSpecVersion({ specNo: draft.specNo, priceUnitCode: "MSF" })
      .pipe(refusedAs("ValidationFailed"));
  });
});
