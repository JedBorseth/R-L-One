import { expect } from "@effect/vitest";
import type { CustomerCode, Quote, StaffUser } from "@rl-one/domain";
import type { CalcResult } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import {
  approvalRules,
  convertQuote,
  decideQuote,
  duplicateQuote,
  getQuote,
  markQuote,
  newQuote,
  requoteQuote,
  saveQuote,
  sendQuote,
} from "./quoting-records.ts";
import { as, fixtures, refusedAs, rpc, staffNamed, suite } from "./support.ts";

/**
 * What a requote, a quote with a cost missing, and a quote for somebody's request must say to the
 * customer, the approver and the rep (docs/quoting.md).
 */

/** Who must approve, as Setup has it: nobody unless `rules` says so, with a margin of 20% at least. */
const setApproval = (rules: object = {}) => approvalRules({ minMarginPct: 20, ...rules });

const oneTime = (quote: Quote) =>
  (quote.results as unknown as CalcResult).oneTime.map((c) => [c.kind, c.amount, c.status]);

/** What the die and the plates are each billed at on a quote. */
const billed = (quote: Quote) => oneTime(quote).map(([, amount]) => amount);

/** The die and plates, once an order has paid for them. */
const PAID = [
  ["die", 0, "paid"],
  ["plates", 0, "paid"],
];

/** Works out a new version of a quote, at the prices it was sent with. */
const requoted = (quote: number | Quote) => requoteQuote(quote, "pricing", { prices: "as_sent" });

/**
 * A free-form quote costed by hand, with a die and plates billed once, that has been sent. Gives
 * `order`, which orders the 500 it quotes.
 */
const sentWithTooling = (customerCode?: CustomerCode) =>
  Effect.gen(function* () {
    const made = yield* newQuote("custom", {
      customerCode: customerCode ?? (yield* fixtures.customer()),
    });
    const quote = yield* saveQuote(made, {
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
    yield* markQuote(quote, "sent");
    const { seq } = quote.breaks.find((b) => b.quantity === 500)!;
    return { quote, quoteNo: quote.quoteNo, order: { order: { breakSeq: seq } } };
  });

suite("requotes and approvals", (it) => {
  const test = it.rolledBack;

  test("bills a die and plates once: a requote or copy of an ordered item says so", function* () {
    yield* setApproval();
    const { quote, quoteNo, order } = yield* sentWithTooling();
    expect(oneTime(quote).map(([kind, amount]) => [kind, amount])).toEqual([
      ["die", 400],
      ["plates", 150],
    ]);
    // Nothing is ordered yet, so nobody has paid: a new version charges for them.
    const early = yield* requoteQuote(quoteNo, "pricing", { prices: "today" });
    expect(billed(early)).toEqual([400, 150]);
    yield* rpc.deleteQuote({ quoteNo: early.quoteNo });

    const { salesOrderNo: orderNo } = yield* convertQuote(quoteNo, order);
    const requote = yield* requoteQuote(quoteNo, "pricing", { prices: "today" });
    expect(oneTime(requote)).toEqual(PAID);
    expect(requote.inputs).toMatchObject({ toolingPaidOn: orderNo });
    const copy = yield* duplicateQuote(quoteNo);
    expect(oneTime(copy)).toEqual(PAID);
    // Another customer has paid for nothing.
    const theirs = yield* duplicateQuote(quoteNo, { customerCode: yield* fixtures.customer() });
    expect(billed(theirs)).toEqual([400, 150]);

    // A cancelled order paid for nothing either.
    yield* rpc.cancelSalesOrder({ orderNo: orderNo! });
    const after = yield* duplicateQuote(quoteNo);
    expect(billed(after)).toEqual([400, 150]);
  });

  test("bills a die once when the requote was started before the original was ordered", function* () {
    yield* setApproval();
    const { quoteNo, order } = yield* sentWithTooling();
    const started = yield* requoted(quoteNo);
    const sameDesign = started.quoteNo;

    expect(billed(started)).toEqual([400, 150]);
    const charges = (orderNo: number | null) =>
      Effect.map(rpc.getSalesOrder({ orderNo: orderNo! }), (sold) =>
        sold.charges.map((c) => c.value),
      );

    const first = yield* convertQuote(quoteNo, order);
    expect(yield* charges(first.salesOrderNo)).toEqual([400, 150]);

    // Opened, it says so already; saved from a screen that has not heard, it still does.

    const opened = yield* rpc.getQuote({ quoteNo: sameDesign });
    expect(oneTime(opened)).toEqual(PAID);
    expect(opened.inputs).toMatchObject({ toolingPaidOn: first.salesOrderNo });
    const saved = yield* saveQuote(sameDesign, { inputs: started.inputs });
    expect(oneTime(saved)).toEqual(PAID);
    expect(saved.breaks.map((b) => b.unitPrice)).toEqual(started.breaks.map((b) => b.unitPrice));
    expect(saved.events.filter((e) => e.action === "tooling_paid")).toHaveLength(1);

    yield* sendQuote(sameDesign, [], { method: "phone" });
    const second = yield* convertQuote(sameDesign, order);
    expect(yield* charges(second.salesOrderNo)).toEqual([]);
  });

  test("sends and converts a requote nobody saved since without the paid die", function* () {
    yield* setApproval();
    const { quoteNo, order } = yield* sentWithTooling();
    const requote = yield* requoted(quoteNo);
    yield* convertQuote(quoteNo, order);
    const { salesOrderNo } = yield* convertQuote(requote, order);
    expect((yield* rpc.getSalesOrder({ orderNo: salesOrderNo! })).charges).toEqual([]);
  });

  test("bills the tooling again when the order that was to pay is cancelled", function* () {
    yield* setApproval();
    const { quoteNo, order } = yield* sentWithTooling();
    const { salesOrderNo } = yield* convertQuote(quoteNo, order);
    const orderNo = salesOrderNo!;
    const requote = yield* requoted(quoteNo);
    expect(billed(requote)).toEqual([0, 0]);
    yield* sendQuote(requote, [], { method: "phone" });

    yield* rpc.cancelSalesOrder({ orderNo });
    const opened = yield* getQuote(requote);
    expect(oneTime(opened)).toEqual([
      ["die", 400, undefined],
      ["plates", 150, undefined],
    ]);
    expect(opened.inputs).toMatchObject({ toolingBilledAgain: { orderNo, cancelled: true } });
    expect(opened.breaks).toEqual(requote.breaks);
    // Nothing else is on order, so there is nowhere to add it.
    expect((yield* rpc.getSalesOrder({ orderNo })).unbilledTooling).toEqual([]);

    const converted = yield* convertQuote(requote, order);
    const sold = yield* rpc.getSalesOrder({ orderNo: converted.salesOrderNo! });
    expect(sold.charges.map((c) => c.value)).toEqual([400, 150]);
    const events = converted.quote.events.filter((e) => e.action === "tooling_billed_again");
    expect(events.map((e) => e.note)).toEqual([
      expect.stringContaining(`order ${orderNo} was cancelled, so billed here`),
    ]);
    // Billed there now, so the cancelled order has nothing to say.
    expect((yield* rpc.getSalesOrder({ orderNo })).unbilledTooling).toEqual([]);
  });

  test("leaves a requote already ordered alone, and the cancelled order says who can bill", function* () {
    yield* setApproval();
    const { quoteNo, order } = yield* sentWithTooling();
    const first = yield* convertQuote(quoteNo, order);
    const requote = yield* requoted(quoteNo);
    const second = yield* convertQuote(requote, order);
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
    expect(oneTime(yield* getQuote(requote))).toEqual(PAID);

    // The order desk adds the die there: the plates are left.
    yield* rpc.setOrderCharges({
      orderNo: sold.orderNo,
      charges: [{ description: "Cutting die", value: 400, recurring: false }],
    });
    const after = yield* rpc.getSalesOrder({ orderNo });
    expect(after.unbilledTooling.map((t) => t.charges)).toEqual([["Print plates"]]);
  });

  test("keeps charging for a die set back to New", function* () {
    yield* setApproval();
    const { quoteNo, order } = yield* sentWithTooling();
    const requote = yield* requoted(quoteNo);
    yield* convertQuote(quoteNo, order);
    const opened = yield* getQuote(requote);
    const inputs = opened.inputs as { tooling: ReadonlyArray<{ status?: string }> };
    yield* saveQuote(requote, {
      inputs: {
        ...inputs,
        tooling: inputs.tooling.map(({ status: _, ...tool }, i) =>
          i === 0 ? tool : { ...tool, status: "paid" },
        ),
      },
    });
    yield* sendQuote(requote, [], { method: "phone" });
    expect(billed(yield* getQuote(requote))).toEqual([400, 0]);
  });

  test("never approves a quote with no board price without saying its margin is unknown", function* () {
    const rep = yield* staffNamed("ZZ Rep", ["sales"]);
    const boss = yield* staffNamed("ZZ Boss", ["estimating"]);
    yield* setApproval({ required: "all", approvers: [boss.email] });
    const customerCode = yield* fixtures.customer();
    const { quoteNo, inputs } = yield* newQuote("slotted", { customerCode }).pipe(as(rep));
    const saved = yield* saveQuote(quoteNo, {
      inputs: {
        ...(inputs as object),
        L: 12,
        W: 10,
        D: 8,
        columns: { mode: "qty", values: [500] },
      },
      priceOverrides: { "500": 4 },
    }).pipe(as(rep));
    expect(saved.costMissingWhy).toContain("the material has no price at 500");
    const [listed] = yield* rpc.listQuotes({ customerCode }).pipe(as(boss));
    expect(listed).toMatchObject({ costMissing: true, minMarginPct: null });

    yield* rpc.submitQuote({ quoteNo }).pipe(as(rep));
    const refused = yield* decideQuote(quoteNo, "approved").pipe(as(boss), Effect.flip);
    expect(refused.message).toContain("margin");
    const send = sendQuote(quoteNo, [], { method: "phone" }).pipe(as(rep));
    yield* send.pipe(refusedAs("InvalidState"));

    const approved = yield* decideQuote(quoteNo, "approved", { acceptNoCost: true }).pipe(as(boss));
    expect(approved).toMatchObject({ approvalStatus: "approved", approvedWithoutCost: true });
    expect((yield* send).status).toBe("sent");
  });

  test("leaves the version the customer holds open until its requote is sent", function* () {
    yield* setApproval();
    const { quoteNo } = yield* sentWithTooling();
    yield* requoteQuote(quoteNo, "pricing", { prices: "today" });
    // They say yes to what they hold.
    expect((yield* markQuote(quoteNo, "won")).replacedBy).toBeNull();
    const { specNo } = yield* convertQuote(quoteNo);
    expect(specNo).not.toBeNull();
  });

  test("keeps a quote for a rep's request under their Mine, and tells them of it", function* () {
    const rep = yield* staffNamed("ZZ Rep", ["sales"]);
    const pricer = yield* staffNamed("ZZ Pricer", ["estimating"]);
    const boss = yield* staffNamed("ZZ Boss", ["estimating"]);
    yield* setApproval({ required: "all", approvers: [boss.email] });
    const customerCode = yield* fixtures.customer();
    const { requestNo } = yield* rpc
      .createQuoteRequest({ title: "ZZ shipper", customerCode })
      .pipe(as(rep));
    const { quoteNo } = yield* newQuote("partition", { customerCode, requestNo }).pipe(as(pricer));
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
    const { inputs } = yield* getQuote(quoteNo);
    yield* saveQuote(quoteNo, { inputs, priceOverrides: { "1000": 2 } }).pipe(as(pricer));
    const priced = ["request", "ZZ Pricer", "Not sent yet"];
    expect(yield* heard).toEqual([priced]);
    yield* rpc.submitQuote({ quoteNo }).pipe(as(pricer));
    expect(yield* heard).toEqual([priced]);
    yield* decideQuote(quoteNo, "rejected", { note: "ZZ too low" }).pipe(as(boss));
    expect(yield* heard).toEqual([
      ["approval", "ZZ Boss", expect.stringContaining("ZZ too low")],
      priced,
    ]);
  });
});
