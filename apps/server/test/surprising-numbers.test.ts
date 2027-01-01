import { expect, layer } from "@effect/vitest";
import {
  encodeSaidYes,
  type IsoDate,
  type NeedsConfirming,
  RlOneRpcs,
  SAID_YES_HEADER,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcClient, RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { fixtures, signedIn, testLayer } from "./support.ts";

/** "Is that right?" (docs/surprising-numbers.md): asked by the server, so no screen can skip it. */

const DUE = "2034-07-15" as IsoDate;

/** Sends a save as the browser does, having said yes to `questions`. */
const sayingYes =
  (...questions: ReadonlyArray<string>) =>
  <A, E, R>(call: Effect.Effect<A, E, R>) =>
    call.pipe(RpcClient.withHeaders({ [SAID_YES_HEADER]: encodeSaidYes(questions) }), signedIn);

/** The question `call` is refused with. */
const question = <A, E, R>(call: Effect.Effect<A, E, R>) =>
  call.pipe(
    signedIn,
    Effect.flip,
    Effect.map((error) => {
      expect(error).toMatchObject({ _tag: "NeedsConfirming" });
      return (error as unknown as NeedsConfirming).question;
    }),
  );

const count = (table: "sales_orders" | "purchase_orders", where: string, code: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return (yield* sql`SELECT 1 FROM ${sql(table)} WHERE ${sql(where)} = ${code}`).length;
  });

layer(testLayer(RpcHandlers), { timeout: 60_000 })("a number that is probably a slip", (it) => {
  const setup = Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(RlOneRpcs);
    const customerCode = yield* fixtures.customer();
    const machine = yield* fixtures.machine();
    // Priced for 500 at 2.00 and 1,000 at 1.50.
    const spec = yield* fixtures.spec(customerCode, { machines: [machine] });
    return { client, customerCode, spec };
  });

  it.effect("asks about an order's quantity, saves nothing, and takes one yes", () =>
    Effect.gen(function* () {
      const { client, customerCode, spec } = yield* setup;
      const enter = client.enterSalesOrder({
        customerCode,
        lines: [{ specNo: spec.specNo, quantity: 50_000, dueOn: DUE }],
      });
      const asked = yield* question(enter);
      expect(asked).toBe(`50,000 is 50 times the most ever ordered of ${spec.specNo}, 1,000.`);
      expect(yield* count("sales_orders", "customer_code", customerCode)).toBe(0);
      // A yes to something else is no yes to this.
      yield* enter.pipe(sayingYes("ZZ another question"), Effect.flip);

      const order = yield* enter.pipe(sayingYes(asked));
      expect(order.lines.map((l) => l.quantity)).toEqual([50_000]);

      // What was agreed stands: another change to the line asks nothing.
      const lineId = order.lines[0]!.id;
      yield* client.updateOrderLine({ lineId, customerPo: "ZZPO-9" }).pipe(signedIn);
      yield* client.amendOrderLine({ lineId, quantity: 40_000 }).pipe(signedIn);
    }),
  );

  it.effect("asks about an amended quantity, a typed price and a charge", () =>
    Effect.gen(function* () {
      const { client, customerCode, spec } = yield* setup;
      const order = yield* client
        .enterSalesOrder({
          customerCode,
          lines: [{ specNo: spec.specNo, quantity: 500, dueOn: DUE }],
        })
        .pipe(signedIn);
      const lineId = order.lines[0]!.id;
      const amend = client.amendOrderLine({ lineId, quantity: 50_000 });
      const more = yield* question(amend);
      expect(more).toContain("50,000 is 50 times");
      const still = yield* client.getSalesOrder({ orderNo: order.orderNo }).pipe(signedIn);
      expect(still.lines[0]!.quantity).toBe(500);

      const dear = yield* question(
        client.amendOrderLine({ lineId, priceOption: "set", price: 200 }),
      );
      expect(dear).toContain("$200.00 each is 100 times the highest price");

      const charges = [{ description: "ZZ die", value: 90_000 }];
      const charge = client.setOrderCharges({ orderNo: order.orderNo, charges });
      const die = yield* question(charge);
      expect(die).toBe("ZZ die at $90,000.00 is a lot for one charge.");
      yield* charge.pipe(sayingYes(die));
      // The same charge beside a new, ordinary one.
      yield* client
        .setOrderCharges({
          orderNo: order.orderNo,
          charges: [...charges, { description: "ZZ plates", value: 300 }],
        })
        .pipe(signedIn);

      yield* amend.pipe(sayingYes(more));
    }),
  );

  it.effect("multiplies a PO line's quantity by its price, and refuses what none could be", () =>
    Effect.gen(function* () {
      const { client } = yield* setup;
      const supplierCode = yield* fixtures.supplier();
      const po = (quantity: number, price: number) =>
        client.createPurchaseOrder({
          type: "sundry",
          supplierCode,
          lines: [{ description: "ZZ tape", quantity, price }],
        });
      const asked = yield* question(po(4_000, 90));
      expect(asked).toBe("4,000 for ZZ tape at $90.00 each comes to $360,000.00.");
      const refused = yield* po(10_000_000, 1_000_000).pipe(signedIn, Effect.flip);
      expect(refused).toMatchObject({
        _tag: "ValidationFailed",
        message: expect.stringContaining("too much for one line"),
      });
      expect(yield* count("purchase_orders", "supplier_code", supplierCode)).toBe(0);

      const order = yield* po(40, 90).pipe(signedIn);
      const line = order.lines[0]!;
      const grown = client.updatePurchaseOrderLine({ id: line.id, quantity: 400_000 });
      const more = yield* question(grown);
      expect(more).toContain("400,000 is 10,000 times the most ever ordered of ZZ tape, 40.");
      expect((yield* grown.pipe(sayingYes(more))).quantity).toBe(400_000);
    }),
  );

  it.effect("asks about a quote's typed price, and says which number is too big", () =>
    Effect.gen(function* () {
      const { client, customerCode } = yield* setup;
      const quote = yield* client
        .createQuote({
          quoteType: "custom",
          customerCode,
          inputs: { columns: { mode: "qty", values: [500] }, unitCost: 3, gpPct: 25 },
        })
        .pipe(signedIn);
      const { quoteNo } = quote;
      const worked = quote.breaks[0]!.calcUnitPrice!;
      const typed = client.saveQuote({ quoteNo, priceOverrides: { 500: worked * 100 } });
      const asked = yield* question(typed);
      expect(asked).toContain("each for 500 is 100 times the");
      yield* typed.pipe(sayingYes(asked));
      // Saved again for its title, it isn't asked again.
      yield* client.saveQuote({ quoteNo, title: "ZZ agreed" }).pipe(signedIn);

      const inputs = quote.inputs as Record<string, unknown>;
      const huge = yield* client
        .saveQuote({
          quoteNo,
          inputs: { ...inputs, columns: { mode: "qty", values: [99_999_999_999] } },
        })
        .pipe(signedIn, Effect.flip);
      expect(huge).toMatchObject({
        _tag: "ValidationFailed",
        message: "The quantity 99,999,999,999 is too big. It can be at most 10,000,000",
      });
    }),
  );
});
