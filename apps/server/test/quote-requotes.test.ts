import { expect } from "@effect/vitest";
import type { CustomerCode, Quote, StaffUser } from "@rl-one/domain";
import type { CalcResult } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import { RpcHandlers } from "../src/handlers.ts";
import { as, fixtures, layer, refusedAs, rpc, staffNamed, testLayer } from "./support.ts";

/**
 * What a requote, a quote with a cost missing, and a quote for somebody's request must say to the
 * customer, the approver and the rep (docs/quoting.md).
 */

const approval = (required: "all" | "off", approvers: ReadonlyArray<string> = []) => ({
  approval: { required, approvers, autoApproveUnder: 0, minMarginPct: 20 },
});

const oneTime = (quote: Quote) =>
  (quote.results as unknown as CalcResult).oneTime.map((c) => [c.kind, c.amount, c.status]);

/** A free-form quote costed by hand, with a die and plates billed once. */
const withTooling = (customerCode: CustomerCode) =>
  Effect.gen(function* () {
    const made = yield* rpc.createQuote({ quoteType: "custom", customerCode });
    return yield* rpc.saveQuote({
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
  it.rolledBack(
    "bills a die and plates once: a requote or copy of an ordered item says so",
    function* () {
      yield* rpc.updateQuotingSettings({ settings: approval("off") });
      const customerCode = yield* newCustomer;
      const quote = yield* withTooling(customerCode);
      expect(oneTime(quote).map(([kind, amount]) => [kind, amount])).toEqual([
        ["die", 400],
        ["plates", 150],
      ]);
      const { quoteNo } = quote;
      yield* rpc.setQuoteStatus({ quoteNo, status: "sent" });
      // Nothing is ordered yet, so nobody has paid: a new version charges for them.
      const early = yield* rpc.requoteQuote({ quoteNo, reason: "pricing", prices: "today" });
      expect(oneTime(early).map(([, amount]) => amount)).toEqual([400, 150]);
      yield* rpc.deleteQuote({ quoteNo: early.quoteNo });

      const { salesOrderNo: orderNo } = yield* rpc.convertQuote({
        quoteNo,
        order: { breakSeq: quote.breaks.find((b) => b.quantity === 500)!.seq },
      });
      const paid = [
        ["die", 0, "paid"],
        ["plates", 0, "paid"],
      ];
      const requote = yield* rpc.requoteQuote({ quoteNo, reason: "pricing", prices: "today" });
      expect(oneTime(requote)).toEqual(paid);
      expect(requote.inputs).toMatchObject({ toolingPaidOn: orderNo });
      const copy = yield* rpc.duplicateQuote({ quoteNo });
      expect(oneTime(copy)).toEqual(paid);
      // Another customer has paid for nothing.
      const theirs = yield* rpc.duplicateQuote({ quoteNo, customerCode: yield* newCustomer });
      expect(oneTime(theirs).map(([, amount]) => amount)).toEqual([400, 150]);

      // A cancelled order paid for nothing either.
      yield* rpc.cancelSalesOrder({ orderNo: orderNo! });
      const after = yield* rpc.duplicateQuote({ quoteNo });
      expect(oneTime(after).map(([, amount]) => amount)).toEqual([400, 150]);
    },
  );

  it.rolledBack(
    "bills a die once when the requote was started before the original was ordered",
    function* () {
      yield* rpc.updateQuotingSettings({ settings: approval("off") });
      const quote = yield* withTooling(yield* newCustomer);
      const { quoteNo } = quote;
      const breakSeq = quote.breaks.find((b) => b.quantity === 500)!.seq;
      yield* rpc.setQuoteStatus({ quoteNo, status: "sent" });
      const started = yield* rpc.requoteQuote({ quoteNo, reason: "pricing", prices: "as_sent" });
      const sameDesign = started.quoteNo;
      expect(oneTime(started).map(([, amount]) => amount)).toEqual([400, 150]);
      const charges = (orderNo: number | null) =>
        rpc
          .getSalesOrder({ orderNo: orderNo! })
          .pipe(Effect.map((order) => order.charges.map((c) => c.value)));

      const first = yield* rpc.convertQuote({ quoteNo, order: { breakSeq } });
      expect(yield* charges(first.salesOrderNo)).toEqual([400, 150]);

      // Opened, it says so already; saved from a screen that has not heard, it still does.
      const paid = [
        ["die", 0, "paid"],
        ["plates", 0, "paid"],
      ];
      const opened = yield* rpc.getQuote({ quoteNo: sameDesign });
      expect(oneTime(opened)).toEqual(paid);
      expect(opened.inputs).toMatchObject({ toolingPaidOn: first.salesOrderNo });
      const saved = yield* rpc.saveQuote({ quoteNo: sameDesign, inputs: started.inputs });
      expect(oneTime(saved)).toEqual(paid);
      expect(saved.breaks.map((b) => b.unitPrice)).toEqual(started.breaks.map((b) => b.unitPrice));
      expect(saved.events.filter((e) => e.action === "tooling_paid")).toHaveLength(1);

      yield* rpc.sendQuote({ quoteNo: sameDesign, method: "phone", recipients: [] });
      const second = yield* rpc.convertQuote({ quoteNo: sameDesign, order: { breakSeq } });
      expect(yield* charges(second.salesOrderNo)).toEqual([]);
    },
  );

  it.rolledBack(
    "sends and converts a requote nobody saved since without the paid die",
    function* () {
      yield* rpc.updateQuotingSettings({ settings: approval("off") });
      const quote = yield* withTooling(yield* newCustomer);
      const { quoteNo } = quote;
      const breakSeq = quote.breaks.find((b) => b.quantity === 500)!.seq;
      yield* rpc.setQuoteStatus({ quoteNo, status: "sent" });
      const requote = yield* rpc.requoteQuote({ quoteNo, reason: "pricing", prices: "as_sent" });
      yield* rpc.convertQuote({ quoteNo, order: { breakSeq } });
      const { salesOrderNo } = yield* rpc.convertQuote({
        quoteNo: requote.quoteNo,
        order: { breakSeq },
      });
      expect((yield* rpc.getSalesOrder({ orderNo: salesOrderNo! })).charges).toEqual([]);
    },
  );

  it.rolledBack(
    "bills the tooling again when the order that was to pay is cancelled",
    function* () {
      yield* rpc.updateQuotingSettings({ settings: approval("off") });
      const quote = yield* withTooling(yield* newCustomer);
      const { quoteNo } = quote;
      const breakSeq = quote.breaks.find((b) => b.quantity === 500)!.seq;
      yield* rpc.setQuoteStatus({ quoteNo, status: "sent" });
      const { salesOrderNo } = yield* rpc.convertQuote({ quoteNo, order: { breakSeq } });
      const orderNo = salesOrderNo!;
      const requote = yield* rpc.requoteQuote({ quoteNo, reason: "pricing", prices: "as_sent" });
      expect(oneTime(requote).map(([, amount]) => amount)).toEqual([0, 0]);
      yield* rpc.sendQuote({ quoteNo: requote.quoteNo, method: "phone", recipients: [] });

      yield* rpc.cancelSalesOrder({ orderNo });
      const opened = yield* rpc.getQuote({ quoteNo: requote.quoteNo });
      expect(oneTime(opened)).toEqual([
        ["die", 400, undefined],
        ["plates", 150, undefined],
      ]);
      expect(opened.inputs).toMatchObject({ toolingBilledAgain: { orderNo, cancelled: true } });
      expect(opened.breaks).toEqual(requote.breaks);
      // Nothing else is on order, so there is nowhere to add it.
      expect((yield* rpc.getSalesOrder({ orderNo })).unbilledTooling).toEqual([]);

      const converted = yield* rpc.convertQuote({
        quoteNo: requote.quoteNo,
        order: { breakSeq },
      });
      const order = yield* rpc.getSalesOrder({ orderNo: converted.salesOrderNo! });
      expect(order.charges.map((c) => c.value)).toEqual([400, 150]);
      const events = converted.quote.events.filter((e) => e.action === "tooling_billed_again");
      expect(events.map((e) => e.note)).toEqual([
        expect.stringContaining(`order ${orderNo} was cancelled, so billed here`),
      ]);
      // Billed there now, so the cancelled order has nothing to say.
      expect((yield* rpc.getSalesOrder({ orderNo })).unbilledTooling).toEqual([]);
    },
  );

  it.rolledBack(
    "leaves a requote already ordered alone, and the cancelled order says who can bill",
    function* () {
      yield* rpc.updateQuotingSettings({ settings: approval("off") });
      const quote = yield* withTooling(yield* newCustomer);
      const { quoteNo } = quote;
      const breakSeq = quote.breaks.find((b) => b.quantity === 500)!.seq;
      yield* rpc.setQuoteStatus({ quoteNo, status: "sent" });
      const first = yield* rpc.convertQuote({ quoteNo, order: { breakSeq } });
      const requote = yield* rpc.requoteQuote({
        quoteNo,
        reason: "pricing",
        prices: "as_sent",
      });
      const second = yield* rpc.convertQuote({
        quoteNo: requote.quoteNo,
        order: { breakSeq },
      });
      const orderNo = first.salesOrderNo!;
      expect((yield* rpc.getSalesOrder({ orderNo })).unbilledTooling).toEqual([]);

      const cancelled = yield* rpc.cancelSalesOrder({ orderNo });
      expect(cancelled.unbilledTooling).toEqual([
        {
          specNo: first.specNo,
          charges: ["Cutting die", "Print plates"],
          orderNos: [second.salesOrderNo],
        },
      ]);
      const sold = yield* rpc.getSalesOrder({ orderNo: second.salesOrderNo! });
      expect(sold.charges).toEqual([]);
      expect(oneTime(yield* rpc.getQuote({ quoteNo: requote.quoteNo }))).toEqual([
        ["die", 0, "paid"],
        ["plates", 0, "paid"],
      ]);

      // The order desk adds the die there: the plates are left.
      yield* rpc.setOrderCharges({
        orderNo: sold.orderNo,
        charges: [{ description: "Cutting die", value: 400, recurring: false }],
      });
      const after = yield* rpc.getSalesOrder({ orderNo });
      expect(after.unbilledTooling.map((t) => t.charges)).toEqual([["Print plates"]]);
    },
  );

  it.rolledBack("keeps charging for a die set back to New", function* () {
    yield* rpc.updateQuotingSettings({ settings: approval("off") });
    const quote = yield* withTooling(yield* newCustomer);
    const { quoteNo } = quote;
    yield* rpc.setQuoteStatus({ quoteNo, status: "sent" });
    const requote = yield* rpc.requoteQuote({ quoteNo, reason: "pricing", prices: "as_sent" });
    yield* rpc.convertQuote({
      quoteNo,
      order: { breakSeq: quote.breaks.find((b) => b.quantity === 500)!.seq },
    });
    const opened = yield* rpc.getQuote({ quoteNo: requote.quoteNo });
    const inputs = opened.inputs as { tooling: ReadonlyArray<{ status?: string }> };
    yield* rpc.saveQuote({
      quoteNo: requote.quoteNo,
      inputs: {
        ...inputs,
        tooling: inputs.tooling.map(({ status: _, ...tool }, i) =>
          i === 0 ? tool : { ...tool, status: "paid" },
        ),
      },
    });
    yield* rpc.sendQuote({ quoteNo: requote.quoteNo, method: "phone", recipients: [] });
    expect(
      oneTime(yield* rpc.getQuote({ quoteNo: requote.quoteNo })).map(([, amount]) => amount),
    ).toEqual([400, 0]);
  });

  it.rolledBack(
    "never approves a quote with no board price without saying its margin is unknown",
    function* () {
      const rep = yield* staffNamed("ZZ Rep", ["sales"]);
      const boss = yield* staffNamed("ZZ Boss", ["estimating"]);
      yield* rpc.updateQuotingSettings({ settings: approval("all", [boss.email]) });
      const customerCode = yield* newCustomer;
      const { quoteNo, inputs } = yield* rpc
        .createQuote({ quoteType: "slotted", customerCode })
        .pipe(as(rep));
      const saved = yield* rpc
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
      const [listed] = yield* rpc.listQuotes({ customerCode }).pipe(as(boss));
      expect(listed).toMatchObject({ costMissing: true, minMarginPct: null });

      yield* rpc.submitQuote({ quoteNo }).pipe(as(rep));
      const refused = yield* rpc
        .decideQuote({ quoteNo, decision: "approved" })
        .pipe(as(boss), Effect.flip);
      expect(refused.message).toContain("margin");
      const send = rpc.sendQuote({ quoteNo, method: "phone", recipients: [] }).pipe(as(rep));
      yield* send.pipe(refusedAs("InvalidState"));

      const approved = yield* rpc
        .decideQuote({ quoteNo, decision: "approved", acceptNoCost: true })
        .pipe(as(boss));
      expect(approved).toMatchObject({ approvalStatus: "approved", approvedWithoutCost: true });
      expect((yield* send).status).toBe("sent");
    },
  );

  it.rolledBack(
    "leaves the version the customer holds open until its requote is sent",
    function* () {
      yield* rpc.updateQuotingSettings({ settings: approval("off") });
      const { quoteNo } = yield* withTooling(yield* newCustomer);
      yield* rpc.setQuoteStatus({ quoteNo, status: "sent" });
      yield* rpc.requoteQuote({ quoteNo, reason: "pricing", prices: "today" });
      // They say yes to what they hold.
      expect((yield* rpc.setQuoteStatus({ quoteNo, status: "won" })).replacedBy).toBeNull();
      const { specNo } = yield* rpc.convertQuote({ quoteNo });
      expect(specNo).not.toBeNull();
    },
  );

  it.rolledBack(
    "keeps a quote for a rep's request under their Mine, and tells them of it",
    function* () {
      const rep = yield* staffNamed("ZZ Rep", ["sales"]);
      const pricer = yield* staffNamed("ZZ Pricer", ["estimating"]);
      const boss = yield* staffNamed("ZZ Boss", ["estimating"]);
      yield* rpc.updateQuotingSettings({ settings: approval("all", [boss.email]) });
      const customerCode = yield* newCustomer;
      const { requestNo } = yield* rpc
        .createQuoteRequest({ title: "ZZ shipper", customerCode })
        .pipe(as(rep));
      const { quoteNo } = yield* rpc
        .createQuote({ quoteType: "partition", customerCode, requestNo })
        .pipe(as(pricer));
      const mine = (user: StaffUser) =>
        rpc.pageQuotes({ mine: true }).pipe(
          as(user),
          Effect.map(({ rows }) => rows.map((q) => q.quoteNo)),
        );
      expect(yield* mine(rep)).toEqual([quoteNo]);
      expect(yield* mine(boss)).toEqual([]);

      const heard = rpc.listNotifications({}).pipe(
        as(rep),
        Effect.map(({ notifications }) =>
          notifications
            .filter((n) => n.recordKey === String(quoteNo))
            .map((n) => [n.kind, n.actorName, n.excerpt]),
        ),
      );
      // Priced, once: submitting it takes nothing back and says nothing twice.
      const { inputs } = yield* rpc.getQuote({ quoteNo });
      yield* rpc.saveQuote({ quoteNo, inputs, priceOverrides: { "1000": 2 } }).pipe(as(pricer));
      const priced = ["request", "ZZ Pricer", "Not sent yet"];
      expect(yield* heard).toEqual([priced]);
      yield* rpc.submitQuote({ quoteNo }).pipe(as(pricer));
      expect(yield* heard).toEqual([priced]);
      yield* rpc.decideQuote({ quoteNo, decision: "rejected", note: "ZZ too low" }).pipe(as(boss));
      expect(yield* heard).toEqual([
        ["approval", "ZZ Boss", expect.stringContaining("ZZ too low")],
        priced,
      ]);
    },
  );
});
