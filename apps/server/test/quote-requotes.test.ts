import { expect, layer } from "@effect/vitest";
import { type CustomerCode, type Quote, RlOneRpcs, type StaffUser } from "@rl-one/domain";
import type { CalcResult } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import { RpcHandlers } from "../src/handlers.ts";
import { as, fixtures, rolledBack, staffNamed, testLayer } from "./support.ts";

/**
 * What a requote, a quote with a cost missing, and a quote for somebody's request must say to the
 * customer, the approver and the rep (docs/quoting.md).
 */

const rpc = RpcTest.makeClient(RlOneRpcs);

const approval = (required: "all" | "off", approvers: ReadonlyArray<string> = []) => ({
  approval: { required, approvers, autoApproveUnder: 0, minMarginPct: 20 },
});

const oneTime = (quote: Quote) =>
  (quote.results as unknown as CalcResult).oneTime.map((c) => [c.kind, c.amount, c.status]);

/** A free-form quote costed by hand, with a die and plates billed once. */
const withTooling = (customerCode: CustomerCode) =>
  Effect.gen(function* () {
    const client = yield* rpc;
    const made = yield* client.createQuote({ quoteType: "custom", customerCode });
    return yield* client.saveQuote({
      quoteNo: made.quoteNo,
      title: "ZZ sleeve",
      inputs: {
        ...(made.inputs as object),
        columns: { mode: "qty", values: [500] },
        board: (made.inputs as { board: ReadonlyArray<object> }).board.map((line) => ({
          ...line,
          costPerSheet: 1,
        })),
        tooling: [
          { desc: "Cutting die", cost: 400, billing: "separate" },
          { desc: "Print plates", cost: 150, billing: "separate" },
        ],
      },
      priceOverrides: { "500": 3 },
    });
  });

const newCustomer = Effect.suspend(() =>
  Effect.map(fixtures.customer(), (code) => code as CustomerCode),
);

layer(testLayer(RpcHandlers), { timeout: 30_000 })("requotes and approvals", (it) => {
  it.effect("bills a die and plates once: a requote or copy of an ordered item says so", () =>
    Effect.gen(function* () {
      const client = yield* rpc;
      yield* client.updateQuotingSettings({ settings: approval("off") });
      const customerCode = yield* newCustomer;
      const quote = yield* withTooling(customerCode);
      expect(oneTime(quote).map(([kind, amount]) => [kind, amount])).toEqual([
        ["die", 400],
        ["plates", 150],
      ]);
      const { quoteNo } = quote;
      yield* client.setQuoteStatus({ quoteNo, status: "sent" });
      // Nothing is ordered yet, so nobody has paid: a new version charges for them.
      const early = yield* client.requoteQuote({ quoteNo, reason: "pricing", prices: "today" });
      expect(oneTime(early).map(([, amount]) => amount)).toEqual([400, 150]);
      yield* client.deleteQuote({ quoteNo: early.quoteNo });

      const { salesOrderNo: orderNo } = yield* client.convertQuote({
        quoteNo,
        order: { breakSeq: quote.breaks.find((b) => b.quantity === 500)!.seq },
      });
      const paid = [
        ["die", 0, "paid"],
        ["plates", 0, "paid"],
      ];
      const requote = yield* client.requoteQuote({ quoteNo, reason: "pricing", prices: "today" });
      expect(oneTime(requote)).toEqual(paid);
      expect(requote.inputs).toMatchObject({ toolingPaidOn: orderNo });
      const copy = yield* client.duplicateQuote({ quoteNo });
      expect(oneTime(copy)).toEqual(paid);
      // Another customer has paid for nothing.
      const theirs = yield* client.duplicateQuote({ quoteNo, customerCode: yield* newCustomer });
      expect(oneTime(theirs).map(([, amount]) => amount)).toEqual([400, 150]);

      // A cancelled order paid for nothing either.
      yield* client.cancelSalesOrder({ orderNo: orderNo! });
      const after = yield* client.duplicateQuote({ quoteNo });
      expect(oneTime(after).map(([, amount]) => amount)).toEqual([400, 150]);
    }).pipe(rolledBack),
  );

  it.effect("never approves a quote with no board price without saying its margin is unknown", () =>
    Effect.gen(function* () {
      const client = yield* rpc;
      const rep = yield* staffNamed("ZZ Rep", ["sales"]);
      const boss = yield* staffNamed("ZZ Boss", ["estimating"]);
      yield* client.updateQuotingSettings({ settings: approval("all", [boss.email]) });
      const customerCode = yield* newCustomer;
      const { quoteNo, inputs } = yield* client
        .createQuote({ quoteType: "slotted", customerCode })
        .pipe(as(rep));
      const saved = yield* client
        .saveQuote({
          quoteNo,
          inputs: {
            ...(inputs as object),
            L: 12,
            W: 10,
            D: 8,
            columns: { mode: "qty", values: [500] },
          },
          priceOverrides: { "500": 4 },
        })
        .pipe(as(rep));
      expect(saved.costMissingWhy).toContain("the material has no price at 500");
      const [listed] = yield* client.listQuotes({ customerCode }).pipe(as(boss));
      expect(listed).toMatchObject({ costMissing: true, minMarginPct: null });

      yield* client.submitQuote({ quoteNo }).pipe(as(rep));
      const refused = yield* client
        .decideQuote({ quoteNo, decision: "approved" })
        .pipe(as(boss), Effect.flip);
      expect(refused.message).toContain("margin");
      const send = client.sendQuote({ quoteNo, method: "phone", recipients: [] }).pipe(as(rep));
      expect((yield* send.pipe(Effect.flip))._tag).toBe("InvalidState");

      const approved = yield* client
        .decideQuote({ quoteNo, decision: "approved", acceptNoCost: true })
        .pipe(as(boss));
      expect(approved).toMatchObject({ approvalStatus: "approved", approvedWithoutCost: true });
      expect((yield* send).status).toBe("sent");
    }).pipe(rolledBack),
  );

  it.effect("leaves the version the customer holds open until its requote is sent", () =>
    Effect.gen(function* () {
      const client = yield* rpc;
      yield* client.updateQuotingSettings({ settings: approval("off") });
      const { quoteNo } = yield* withTooling(yield* newCustomer);
      yield* client.setQuoteStatus({ quoteNo, status: "sent" });
      yield* client.requoteQuote({ quoteNo, reason: "pricing", prices: "today" });
      // They say yes to what they hold.
      expect((yield* client.setQuoteStatus({ quoteNo, status: "won" })).replacedBy).toBeNull();
      const { specNo } = yield* client.convertQuote({ quoteNo });
      expect(specNo).not.toBeNull();
    }).pipe(rolledBack),
  );

  it.effect("keeps a quote for a rep's request under their Mine, and tells them of it", () =>
    Effect.gen(function* () {
      const client = yield* rpc;
      const rep = yield* staffNamed("ZZ Rep", ["sales"]);
      const pricer = yield* staffNamed("ZZ Pricer", ["estimating"]);
      const boss = yield* staffNamed("ZZ Boss", ["estimating"]);
      yield* client.updateQuotingSettings({ settings: approval("all", [boss.email]) });
      const customerCode = yield* newCustomer;
      const { requestNo } = yield* client
        .createQuoteRequest({ title: "ZZ shipper", customerCode })
        .pipe(as(rep));
      const { quoteNo } = yield* client
        .createQuote({ quoteType: "partition", customerCode, requestNo })
        .pipe(as(pricer));
      const mine = (user: StaffUser) =>
        client.pageQuotes({ mine: true }).pipe(
          as(user),
          Effect.map(({ rows }) => rows.map((q) => q.quoteNo)),
        );
      expect(yield* mine(rep)).toEqual([quoteNo]);
      expect(yield* mine(boss)).toEqual([]);

      const heard = client.listNotifications({}).pipe(
        as(rep),
        Effect.map(({ notifications }) =>
          notifications.filter((n) => n.recordKey === String(quoteNo)).map((n) => n.excerpt),
        ),
      );
      yield* client.submitQuote({ quoteNo }).pipe(as(pricer));
      expect(yield* heard).toEqual([expect.stringContaining("Priced by ZZ Pricer")]);
      yield* client
        .decideQuote({ quoteNo, decision: "rejected", note: "ZZ too low" })
        .pipe(as(boss));
      expect((yield* heard)[0]).toContain("ZZ Boss");
    }).pipe(rolledBack),
  );
});
