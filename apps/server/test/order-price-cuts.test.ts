import { expect, layer } from "@effect/vitest";
import { type CustomerCode, type IsoDate, RlOneRpcs, type StaffUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import { RpcHandlers } from "../src/handlers.ts";
import { as, fixtures, rolledBack, staffNamed, testLayer } from "./support.ts";

/** Order line prices typed below the quoted one (docs/sales.md, "A price below the quoted one"). */

const rpc = RpcTest.makeClient(RlOneRpcs);
const DUE = "2033-03-04" as IsoDate;

/** A rep and the approver of quotes, with a minimum margin, and an item sold at 1.50, costing 1. */
const setup = (minMarginPct: number) =>
  Effect.gen(function* () {
    const client = yield* rpc;
    const rep = yield* staffNamed("ZZ Rep", ["sales"]);
    const boss = yield* staffNamed("ZZ Boss", ["sales", "estimating"]);
    const approver = { approvers: [boss.email], autoApproveUnder: 0, minMarginPct };
    yield* client.updateQuotingSettings({
      settings: { approval: { required: "all", ...approver } },
    });
    const customerCode = (yield* fixtures.customer()) as CustomerCode;
    const { specNo } = yield* fixtures.spec(customerCode);
    return { client, rep, boss, customerCode, line: { specNo, quantity: 1000, dueOn: DUE } };
  });

const bell = (user: StaffUser, orderNo: number) =>
  Effect.gen(function* () {
    const page = yield* (yield* rpc).listNotifications({}).pipe(as(user));
    return page.notifications
      .filter((n) => n.recordKind === "salesOrder" && n.recordKey === String(orderNo))
      .map((n) => n.excerpt);
  });

layer(testLayer(RpcHandlers), { timeout: 30_000 })("order line price cuts", (it) => {
  it.effect("asks why a price is below the quoted one, keeps it and tells the approvers", () =>
    Effect.gen(function* () {
      const { client, rep, boss, customerCode, line } = yield* setup(10);
      const cut = { ...line, price: 1.3 };
      const preview = yield* client.previewOrderLine({ ...cut, versionNo: 1 }).pipe(as(rep));
      expect(preview.priceCut).toEqual({ from: 1.5, needsApproval: null });
      const refused = yield* client
        .enterSalesOrder({ customerCode, lines: [{ ...cut, priceReason: "  " }] })
        .pipe(as(rep), Effect.flip);
      expect(refused).toMatchObject({ _tag: "OrderLineRefused", line: 1 });
      expect(refused.message).toContain("Say why the price is below");

      const order = yield* client
        .enterSalesOrder({
          customerCode,
          // A price on file needs no reason, nor does one above it.
          lines: [{ ...cut, priceReason: "ZZ matched a rival" }, line, { ...line, price: 1.6 }],
        })
        .pipe(as(rep));
      expect(order.lines.map((l) => l.price)).toEqual([1.3, 1.5, 1.6]);
      expect(order.priceChanges).toEqual([]);
      expect(order.priceCuts).toMatchObject([
        {
          lineNo: 1,
          fromPrice: 1.5,
          price: 1.3,
          reason: "ZZ matched a rival",
          status: "applied",
          by: "ZZ Rep",
        },
      ]);
      expect(yield* bell(boss, order.orderNo)).toEqual([
        expect.stringMatching(/^Price cut\. .*\$1\.5 to \$1\.3\. Reason: ZZ matched a rival$/),
      ]);
      expect(yield* bell(rep, order.orderNo)).toEqual([]);
    }).pipe(rolledBack),
  );

  it.effect("keeps the quoted price until an approver agrees to one under the minimum margin", () =>
    Effect.gen(function* () {
      const { client, rep, boss, customerCode, line } = yield* setup(20);
      const entered = yield* client
        .enterSalesOrder({
          customerCode,
          lines: [{ ...line, price: 1.1, priceReason: "ZZ big account" }],
        })
        .pipe(as(rep));
      const { orderNo } = entered;
      const lineId = entered.lines[0]!.id;
      // $1.10 against a cost of $1.00 is 9.1%.
      expect(entered.lines[0]).toMatchObject({ price: 1.5, priceSource: "break" });
      expect(entered.priceChanges).toMatchObject([
        { kind: "cut", oldPrice: 1.5, newPrice: 1.1, reason: "ZZ big account" },
      ]);
      expect(entered.priceChanges[0]!.approvalWhy).toContain("9.1%, below the 20% minimum");

      // Another price takes the place of the one waiting, and the same rule holds on the order.
      const amend = (price: number, note?: string) =>
        client
          .amendOrderLine({
            lineId,
            priceOption: "set",
            price,
            ...(note === undefined ? {} : { note }),
          })
          .pipe(as(rep));
      expect((yield* amend(1.05).pipe(Effect.flip))._tag).toBe("ValidationFailed");
      const again = yield* amend(1.05, "ZZ lower still");
      expect(again.lines[0]!.price).toBe(1.5);
      expect(again.priceChanges).toMatchObject([{ newPrice: 1.05, reason: "ZZ lower still" }]);

      const { id } = again.priceChanges[0]!;
      const decide = (approve: boolean) => client.decideOrderLinePriceChange({ id, approve });
      // Setting prices is not enough: it takes someone who may approve a quote at that price.
      const manager = yield* staffNamed("ZZ Manager", ["manager"]);
      expect(yield* decide(true).pipe(as(manager), Effect.flip)).toMatchObject({
        _tag: "Forbidden",
        permission: "quotes.approve",
      });
      expect(yield* decide(true).pipe(as(boss))).toMatchObject({
        price: 1.05,
        priceSource: "manual",
      });
      const after = yield* client.getSalesOrder({ orderNo });
      expect(after.priceChanges).toEqual([]);
      expect(after.priceCuts).toMatchObject([{ status: "approved", decidedBy: "ZZ Boss" }]);
      expect(yield* bell(rep, orderNo)).toEqual(["Line 1's price was approved by ZZ Boss"]);

      // An approver's own low price needs nobody else, and the quoted one put back needs nothing.
      const back = yield* client.amendOrderLine({ lineId, priceOption: "reprice" }).pipe(as(rep));
      expect(back.priceCuts).toEqual([]);
      const own = yield* client
        .amendOrderLine({ lineId, priceOption: "set", price: 1, note: "ZZ clearing stock" })
        .pipe(as(boss));
      expect(own.lines[0]!.price).toBe(1);
    }).pipe(rolledBack),
  );
});
