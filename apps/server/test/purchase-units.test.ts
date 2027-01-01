import { expect, layer } from "@effect/vitest";
import { PurchaseInvoiceRpcs, PurchasingRpcs, priceUnitOf } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { PurchaseInvoiceHandlers } from "../src/purchasing/invoiceHandlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * What a purchase line is worth in each unit a PO offers, from the PO to the stock and the
 * supplier's invoice. The units are the old system's table, which has a tonne as 1,000 (kg), under
 * made-up codes: other tests read the real ones meanwhile.
 */

/** Each unit as the table has it, and what 5 at $900 come to. */
const UNITS = [
  ["EAC", "quantity", 1, 4500],
  ["EA", "quantity", 1, 4500],
  ["CAS", "quantity", 1, 4500],
  ["ROL", "quantity", 1, 4500],
  ["LTR", "quantity", 1, 4500],
  ["MTR", "quantity", 1, 4500],
  ["SM", "quantity", 1, 4500],
  ["SQM", "measure", 1, 4500],
  ["M2", "measure", 1, 4500],
  ["FT2", "measure", 1, 4500],
  ["MSF", "measure", 1000, 4500],
  ["LB", "measure", 1, 4500],
  ["LBS", "weight", 1, 4500],
  ["KG", "weight", 1, 4500],
  ["KGS", "weight", 1, 4500],
  ["TON", "weight", 1, 4500],
  ["TNE", "weight", 1000, 4500],
  ["PAL", "pallet", 1, 4500],
  // These count pieces: 5 of them at $900 per 100, per 1,000 and so on, and $900 for the lot.
  ["HUN", "quantity", 100, 45],
  ["THO", "quantity", 1000, 4.5],
  ["TH", "quantity", 1000, 4.5],
  ["TTH", "quantity", 10_000, 0.45],
  ["HTH", "quantity", 100_000, 0.05],
  ["LOT", "quantity", 0, 900],
] as const;

layer(testLayer(Layer.mergeAll(PurchasingHandlers, PurchaseInvoiceHandlers)))(
  "purchase units",
  (it) => {
    for (const [unit, unitType, perValue, value] of UNITS) {
      it.effect(`values 5 ${unit} at $900`, () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
          const invoices = yield* RpcTest.makeClient(PurchaseInvoiceRpcs);
          const code = zz(unit);
          yield* sql`
            INSERT INTO reference_codes (kind, code, description, attributes)
            VALUES ('unit', ${code}, ${`ZZ ${code}`}, ${JSON.stringify({ unitType, perValue })}::jsonb)
          `;
          // The screens work a value out for themselves, by the same rule.
          const [rule] = yield* sql<{ per: number }>`SELECT unit_per(${code})::float8 AS per`;
          expect(priceUnitOf({ code, attributes: { unitType, perValue } }).perValue).toBe(
            rule!.per,
          );

          const supplierCode = yield* fixtures.supplier();
          const [part] = yield* sql<{ id: number }>`
            INSERT INTO parts (part_no, kind, description, unit_code)
            VALUES (${zz("U")}, 'other', 'ZZ goods', ${code}) RETURNING id
          `;
          const partId = part!.id;
          const po = yield* purchasing.createPurchaseOrder({
            type: "sundry",
            supplierCode,
            lines: [{ partId, description: "ZZ goods", quantity: 5, unitCode: code, price: 900 }],
          });
          expect(po.lines[0]!.value).toBe(value);
          expect(po.totalValue).toBe(value);

          yield* purchasing.receiveGoods({
            poNo: po.poNo,
            lines: [{ poLineId: po.lines[0]!.id, quantity: 5, pallets: [{ quantity: 5 }] }],
          });
          const [inStock] = yield* sql<{ value: number }>`
            SELECT round(sum(quantity * unit_cost), 2)::float8 AS value FROM pallets WHERE part_id = ${partId}
          `;
          expect(inStock!.value).toBe(value);
          const [book] = yield* purchasing.listPurchaseOrderLines({ supplierCode });
          expect(book!.receivedValue).toBe(value);
          const [toMatch] = yield* invoices.listUnallocatedReceipts({ supplierCode });
          expect(toMatch!.unallocatedValue).toBe(value);
          expect(toMatch!.unitCost).toBeCloseTo(value / 5, 8);

          // What a supplier charge is shared out by.
          const [share] = yield* sql<{ value: number }>`
            SELECT purchase_line_value(l)::float8 AS value FROM purchase_order_lines l
            WHERE l.po_no = ${po.poNo}
          `;
          expect(share!.value).toBe(value);
        }),
      );
    }
  },
);
