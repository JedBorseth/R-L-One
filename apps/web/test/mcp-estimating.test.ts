import { beforeAll, describe, expect, it } from "vitest";
import {
  as,
  callRpc,
  insert,
  listed,
  newCustomer,
  pool,
  refused,
  today,
  toolJson,
  zz,
} from "./support/mcp.ts";

const sales = as("sales");
// Production staff see items, quotes and samples, but not prices, and change none of them.
const production = as("production");

const lostReason = zz();
beforeAll(() =>
  callRpc(["admin"], "upsertReferenceCode", {
    kind: "lost_reason",
    code: lostReason,
    description: "ZZ too dear",
  }),
);

const quote = (customerCode: string, title = "ZZ shipper") =>
  callRpc(["admin"], "createQuote", {
    quoteType: "slotted",
    customerCode,
    title,
    // A typed board price, so it prices without a price book and can be sent.
    inputs: { msfOverride: 100 },
  });

const sentQuote = async (customerCode: string, title?: string) => {
  const { quoteNo } = await quote(customerCode, title);
  return callRpc(["admin"], "setQuoteStatus", { quoteNo, status: "sent" });
};

describe("the quote tools", () => {
  it("list the quotes waiting for an approver, whatever else is asked for", async () => {
    const customerCode = await newCustomer();
    await quote(customerCode, "ZZ not submitted");
    const { quoteNo } = await quote(customerCode, "ZZ submitted");
    await pool.query("UPDATE quotes SET approval_status = 'submitted' WHERE quote_no = $1", [
      quoteNo,
    ]);
    const asked = { customerCode, approvalStatus: "none" };
    expect(await listed(sales, "listQuoteApprovals", asked, "quoteNo")).toEqual([quoteNo]);
  });

  it("total the open quotes, with values only for those who see prices", async () => {
    const customerCode = await newCustomer();
    await quote(customerCode);
    const sent = await sentQuote(customerCode, "ZZ tray");

    expect(await toolJson(sales, "summarizeQuotes", { customerCode })).toMatchObject({
      openValue: sent.topTotal,
    });
    // As the description says: without prices the values are 0, not blank.
    expect(await toolJson(production, "summarizeQuotes", { customerCode })).toMatchObject({
      openCount: 1,
      openValue: 0,
    });
  });

  it("mark a quote lost with its reason", async () => {
    const customerCode = await newCustomer();
    const { quoteNo } = await sentQuote(customerCode);
    const other = await sentQuote(customerCode);
    const reason = { quoteNo, lostReasonCode: lostReason };
    await refused(production, "markQuoteLost", reason, '"estimating.edit"');

    const lost = await toolJson(sales, "markQuoteLost", {
      ...reason,
      note: "ZZ went elsewhere",
      // The tool can only ever mark a quote lost.
      status: "won",
    });
    expect(lost).toMatchObject({
      status: "lost",
      lostReasonCode: lostReason,
      lostReason: "ZZ too dear",
      lostNote: "ZZ went elsewhere",
    });
    expect((await toolJson(sales, "getQuote", { quoteNo: other.quoteNo })).status).toBe("sent");

    await refused(sales, "markQuoteLost", reason, "already lost");
  });
});

describe("the quote request tools", () => {
  it("log a request for the people who quote, and price nothing", async () => {
    const customerCode = await newCustomer();
    const asked = { title: "ZZ tray", details: "ZZ 500 or 1,000", customerCode };
    await refused(production, "createQuoteRequest", asked, "");
    await refused(sales, "createQuoteRequest", { title: "ZZ tray" }, "");

    const made = await toolJson(sales, "createQuoteRequest", { ...asked, dueOn: today });
    expect(made).toMatchObject({ ...asked, status: "new", dueOn: today, quotes: [] });
    expect(
      await listed(sales, "listQuoteRequests", { customerCode, status: "open" }, "requestNo"),
    ).toEqual([made.requestNo]);
  });
});

describe("the sample tools", () => {
  it("list the samples waiting for an answer, and record one", async () => {
    const customerCode = await newCustomer();
    const { specNo } = await callRpc(["admin"], "createSpec", { customerCode, length16ths: 192 });
    const sample = () => callRpc(["sales"], "createSpecSample", { specNo, quantity: 2 });
    const [first, second] = [await sample(), await sample()];
    const pending = () => listed(sales, "listSpecSamples", { customerCode, status: "pending" });
    expect(await pending()).toEqual([second.id, first.id]);

    const answer = { id: first.id, status: "rejected", repliedBy: "ZZ Buyer", replyNotes: "ZZ" };
    await refused(production, "replySpecSample", answer, '"estimating.edit"');

    const before = await toolJson(sales, "getSpec", { specNo });
    expect(await toolJson(sales, "replySpecSample", answer)).toMatchObject({
      status: "rejected",
      repliedBy: "ZZ Buyer",
      repliedOn: today,
    });
    expect(await pending()).toEqual([second.id]);
    expect(await toolJson(sales, "getSpec", { specNo })).toEqual(before);

    const again = { id: first.id, status: "approved" };
    await refused(sales, "replySpecSample", again, "already rejected");
  });
});

describe("the price and stock sheet tools", () => {
  it("list a customer's live prices and why they changed", async () => {
    const [customerCode, other] = [await newCustomer(), await newCustomer()];
    const part = () => insert("parts", { part_no: zz(), kind: "other", description: "ZZ part" });
    const partId = await part();
    const price = (code: string, priceEach: number, fields: object = {}) =>
      callRpc(["estimating"], "setCustomerPriceBands", {
        customerCode: code,
        partId,
        bands: [{ fromQty: 500, priceEach }],
        reason: "ZZ new price",
        ...fields,
      });
    await price(customerCode, 1.1);
    const list = await price(customerCode, 1.25);
    const old = await price(customerCode, 2, { partId: await part(), live: false });
    await price(other, 9);

    expect(await toolJson(sales, "listCustomerPrices", { customerCode })).toEqual([list]);
    expect(
      await toolJson(sales, "listCustomerPrices", { customerCode, includeInactive: true }),
    ).toEqual(expect.arrayContaining([list, old]));

    const history = await toolJson(sales, "listCustomerPriceHistory", { customerCode, partId });
    expect(history).toEqual([
      expect.objectContaining({ oldPrice: 1.1, newPrice: 1.25, reason: "ZZ new price" }),
      expect.objectContaining({ oldPrice: null, newPrice: 1.1 }),
    ]);

    for (const name of ["listCustomerPrices", "listCustomerPriceHistory"]) {
      await refused(production, name, { customerCode }, '"prices.view"');
    }
  });
});
