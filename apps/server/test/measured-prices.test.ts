import { expect, layer } from "@effect/vitest";
import { FinanceRpcs, InvoiceRpcs, type IsoDate, SalesOrderRpcs, SpecRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { FinanceHandlers } from "../src/finance/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * A price typed per area, weight or pallet is billed by the piece's size, weight or pallet
 * quantity, never as if it were per piece (docs/sales.md, "How a line is priced").
 */

const DUE = "2034-07-15" as IsoDate;

/**
 * A customer with two parts of 32 ft²: a 48" x 96" stock sheet, and an item cut from board of
 * 125 lb per 1,000 ft² (4 lb each), 500 to a pallet.
 */
const setup = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 0 });
  const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
  const sheet = yield* fixtures.boardPart(zz("G"), 768, 1536);
  yield* sql`UPDATE materials SET lbs_per_msf = 125 WHERE id = ${sheet.materialId}`;
  const { specVersionId, specNo } = yield* fixtures.spec(customerCode);
  yield* sql`
    UPDATE spec_versions
    SET blank_width_16ths = 768, blank_length_16ths = 1536, pallet_qty = 500,
        stock_board_part_id = ${sheet.partId}
    WHERE id = ${specVersionId}
  `;
  const itemId = yield* fixtures.finishedPart(specVersionId, customerCode);
  return { customerCode, sheetId: sheet.partId, itemId, specVersionId, specNo };
}).pipe(Effect.orDie);

layer(
  testLayer(Layer.mergeAll(InvoiceHandlers, FinanceHandlers, SalesOrderHandlers, SpecHandlers)),
)("prices per area, weight and pallet", (it) => {
  it.effect("bills a manual invoice line by what one piece comes to", () =>
    Effect.gen(function* () {
      const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
      const { customerCode, sheetId, itemId } = yield* setup;
      const line = (partId: number, price: number, priceUnitCode: string) => ({
        description: "ZZ",
        partId,
        quantity: 1000,
        price,
        priceUnitCode,
        costPrice: 1,
      });
      const invoice = yield* invoices.createManualInvoice({
        customerCode,
        lines: [
          line(sheetId, 50, "MSF"),
          line(itemId, 50, "MSF"),
          line(itemId, 0.05, "FT2"),
          line(itemId, 800, "PAL"),
          line(itemId, 0.5, "LB"),
          line(itemId, 1.6, "EAC"),
        ],
      });
      // 32 ft² at $50 per 1,000 ft² is $1.60 each; $800 for 500 too; 4 lb at $0.50 is $2.00.
      expect(invoice.lines.map((l) => [l.price, l.priceUnitCode, l.goodsValue])).toEqual([
        [1600, "THO", 1600],
        [1600, "THO", 1600],
        [1600, "THO", 1600],
        [1600, "THO", 1600],
        [2000, "THO", 2000],
        [1.6, "EAC", 1600],
      ]);
    }),
  );

  it.effect("refuses a unit when what one piece comes to is not on file", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
      const { customerCode, itemId, specVersionId } = yield* setup;
      yield* sql`
        UPDATE spec_versions SET blank_width_16ths = 0, pallet_qty = 0 WHERE id = ${specVersionId}
      `;
      const refused = (priceUnitCode: string, partId?: number) =>
        invoices
          .createManualInvoice({
            customerCode,
            lines: [
              {
                description: "ZZ",
                quantity: 1000,
                price: 50,
                priceUnitCode,
                costPrice: 1,
                ...(partId === undefined ? {} : { partId }),
              },
            ],
          })
          .pipe(Effect.flip);
      for (const [unit, missing] of [
        ["MSF", "blank size"],
        ["LB", "weight"],
        ["PAL", "quantity per pallet"],
      ] as const) {
        const error = yield* refused(unit, itemId);
        expect(error._tag).toBe("ValidationFailed");
        expect(error).toMatchObject({ message: expect.stringContaining(missing) });
        // A line with no part has no size either.
        expect((yield* refused(unit))._tag).toBe("ValidationFailed");
      }
      // Nothing about a piece says how many litres it is.
      expect((yield* refused("LTR", itemId))._tag).toBe("ValidationFailed");
    }),
  );

  /** As the old system's table has them: three square metres, two of them called a quantity. */
  const importedUnits = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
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
  }).pipe(Effect.orDie);

  it.effect("bills each of the old system's units by what it says, or refuses it", () =>
    Effect.gen(function* () {
      const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
      const specs = yield* RpcTest.makeClient(SpecRpcs);
      const { customerCode, itemId } = yield* setup;
      yield* importedUnits;
      const line = (price: number, priceUnitCode: string) => ({
        description: "ZZ",
        partId: itemId,
        quantity: 1000,
        price,
        priceUnitCode,
        costPrice: 1,
      });
      const invoice = yield* invoices.createManualInvoice({
        customerCode,
        lines: [
          line(50, "M2"),
          line(50, "SQM"),
          line(50, "SM"),
          line(0.5, "LBS"),
          line(500, "TNE"),
          line(1.6, "EA"),
          line(1600, "TH"),
          line(16_000, "TTH"),
        ],
      });
      // 32 ft² is 2.973 m², at $50 $148.645 each; 4 lb is 1.814 kg, at $500 a tonne $907.185 per 1,000.
      expect(invoice.lines.map((l) => l.goodsValue)).toEqual([
        148_644.86, 148_644.86, 148_644.86, 2000, 907.19, 1600, 1600, 1600,
      ]);

      const draft = yield* specs.createSpec({ customerCode });
      for (const [unit, per] of [
        ["CAS", "case"],
        ["ROL", "roll"],
        ["LTR", "litre"],
        ["MTR", "metre"],
      ] as const) {
        const error = yield* invoices
          .createManualInvoice({ customerCode, lines: [line(50, unit)] })
          .pipe(Effect.flip);
        expect(error).toMatchObject({
          _tag: "ValidationFailed",
          message: `Line 1: a price per ${per} can't be worked out for pieces: price it each, per 1,000 or as a lot`,
        });
        const onItem = yield* specs
          .updateSpecVersion({ specNo: draft.specNo, priceUnitCode: unit })
          .pipe(Effect.flip);
        expect(onItem._tag).toBe("ValidationFailed");
      }
    }),
  );

  it.effect("bills a charge item set up per pallet by its count of pallets", () =>
    Effect.gen(function* () {
      const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
      const { customerCode } = yield* setup;
      const chargeType = yield* fixtures.referenceCode("charge_type", zz("CH"), {
        price: 45,
        priceUnit: "PAL",
      });
      const invoice = yield* invoices.createManualInvoice({
        customerCode,
        lines: [{ description: "", chargeType, quantity: 3 }],
      });
      expect(invoice.lines[0]).toMatchObject({ price: 45, goodsValue: 135 });
    }),
  );

  it.effect("bills a charge item set up per tonne by its count of tonnes", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
      const { customerCode } = yield* setup;
      // The old system's table has a tonne as 1,000 (kg); 2 tonnes at $100 came to $0.20.
      const tonne = zz("TNE");
      yield* sql`
        INSERT INTO reference_codes (kind, code, description, attributes)
        VALUES ('unit', ${tonne}, 'ZZ tonne', '{"unitType":"weight","perValue":1000}')
      `;
      const chargeType = yield* fixtures.referenceCode("charge_type", zz("CH"), {
        price: 100,
        priceUnit: tonne,
      });
      const invoice = yield* invoices.createManualInvoice({
        customerCode,
        lines: [{ description: "", chargeType, quantity: 2 }],
      });
      expect(invoice.lines[0]).toMatchObject({ price: 100, goodsValue: 200 });
    }),
  );

  it.effect("amends an issued line to a price per 1,000 ft², and rounds prices to 3 decimals", () =>
    Effect.gen(function* () {
      const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
      const finance = yield* RpcTest.makeClient(FinanceRpcs);
      const { customerCode, sheetId } = yield* setup;
      const { invoiceNo } = yield* invoices.createManualInvoice({
        customerCode,
        lines: [
          { description: "ZZ sheet", partId: sheetId, quantity: 1000, price: 1 },
          { description: "ZZ typed", quantity: 100_000, price: 1 },
        ],
      });
      yield* invoices.issueInvoices({ invoiceNos: [invoiceNo] });
      const [sheet, typed] = (yield* invoices.getInvoice({ invoiceNo })).lines;

      const amended = yield* finance.amendIssuedInvoice({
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

      const refused = yield* finance
        .amendIssuedInvoice({
          invoiceNo,
          reason: "ZZ",
          lines: [{ invoiceLineId: typed!.id, priceUnitCode: "MSF" }],
        })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("ValidationFailed");

      // A price credit is to 3 decimals too: 100,000 at 0.012, not 0.0123.
      const credit = yield* invoices.createCreditNote({
        invoiceNo,
        narrative: "ZZ overcharge",
        goodsBack: "not_returned",
        lines: [{ invoiceLineId: typed!.id, quantity: 100_000, price: 0.0123 }],
      });
      expect(credit.lines[0]).toMatchObject({ price: 0.012, goodsValue: 1200 });
    }),
  );

  it.effect("orders at a price per 1,000 ft², and prices an item only by the piece", () =>
    Effect.gen(function* () {
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const specs = yield* RpcTest.makeClient(SpecRpcs);
      const { customerCode, specNo } = yield* setup;
      const typed = yield* orders.createOrderFromSpec({
        specNo,
        quantity: 1000,
        price: 50,
        priceUnitCode: "MSF",
        dueOn: DUE,
      });
      expect(typed.line).toMatchObject({ price: 1600, priceUnitCode: "THO", lineValue: 1600 });
      // Without a price the item's own break prices it: 1,000 at 1.50 each.
      const quoted = yield* orders.createOrderFromSpec({
        specNo,
        quantity: 1000,
        priceUnitCode: "MSF",
        dueOn: DUE,
      });
      expect(quoted.line).toMatchObject({ price: 1500, priceUnitCode: "THO", lineValue: 1500 });

      const draft = yield* specs.createSpec({ customerCode });
      const refused = yield* specs
        .updateSpecVersion({ specNo: draft.specNo, priceUnitCode: "MSF" })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("ValidationFailed");
    }),
  );
});
