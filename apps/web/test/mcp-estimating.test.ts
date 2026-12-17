import { businessDate } from "@rl-one/domain";
import { beforeAll, describe, expect, it } from "vitest";
import { callRpc, callTool, handlerAs, pool, staff, toolJson, zz } from "./support/mcp.ts";

const today = businessDate();
const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
const estimating = handlerAs(() => staff(["estimating"]));
const sales = handlerAs(() => staff(["sales"]));
// Production staff see items, quotes and samples, but not prices, and change none of them.
const production = handlerAs(() => staff(["production"]));

const lostReason = zz();
beforeAll(() =>
  callRpc(["admin"], "upsertReferenceCode", {
    kind: "lost_reason",
    code: lostReason,
    description: "ZZ too dear",
  }),
);

const customer = async () => {
  const code = zz();
  await pool.query("INSERT INTO customers (code, name) VALUES ($1, 'ZZ MCP Customer')", [code]);
  return code;
};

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

const numbers = (rows: ReadonlyArray<{ quoteNo: number }>) => rows.map((row) => row.quoteNo);

describe("the quote tools", () => {
  it("find the quotes waiting for a customer, and count them", async () => {
    const customerCode = await customer();
    const draft = await quote(customerCode);
    const sent = await sentQuote(customerCode, "ZZ tray");

    const waiting = await toolJson(sales, "listQuotes", { customerCode, status: "sent" });
    expect(waiting).toEqual([
      expect.objectContaining({ quoteNo: sent.quoteNo, status: "sent", replacedBy: null }),
    ]);
    expect(waiting[0].topTotal).toBeGreaterThan(0);
    expect(numbers(await toolJson(sales, "listQuotes", { customerCode }))).toEqual([
      sent.quoteNo,
      draft.quoteNo,
    ]);
    // By the reference people use, and by quote date.
    expect(
      numbers(await toolJson(sales, "listQuotes", { search: sent.reference, customerCode })),
    ).toEqual([sent.quoteNo]);
    expect(await toolJson(sales, "listQuotes", { customerCode, to: yesterday })).toEqual([]);

    expect(await toolJson(sales, "summarizeQuotes", { customerCode })).toMatchObject({
      draftCount: 1,
      sentCount: 1,
      openCount: 1,
      openValue: waiting[0].topTotal,
      wonCount: 0,
      lostCount: 0,
    });
    // As the description says: without prices the values are 0, not blank.
    expect(await toolJson(production, "summarizeQuotes", { customerCode })).toMatchObject({
      openCount: 1,
      openValue: 0,
    });
  });

  it("read one quote, without prices for those who may not see them", async () => {
    const { quoteNo, reference } = await sentQuote(await customer());
    const full = await toolJson(estimating, "getQuote", { quoteNo });
    expect(full).toMatchObject({ quoteNo, reference, status: "sent" });
    expect(full.breaks[0].unitPrice).toBeGreaterThan(0);
    const blanked = await toolJson(production, "getQuote", { quoteNo });
    expect(blanked).toMatchObject({ quoteNo, topTotal: null, inputs: null, results: null });
  });

  it("mark a quote lost with its reason, and close its follow-up", async () => {
    const customerCode = await customer();
    const { quoteNo } = await sentQuote(customerCode);
    const other = await sentQuote(customerCode);
    // A follow-up of our own, whatever the quoting settings raise when a quote is sent.
    await pool.query(
      `INSERT INTO crm_tasks (customer_code, task_type_code, due_on, quote_id)
       SELECT $1, (SELECT code FROM reference_codes WHERE kind = 'crm_task_type' LIMIT 1), $2, id
       FROM quotes WHERE quote_no = $3
         AND NOT EXISTS (SELECT 1 FROM crm_tasks WHERE quote_id = quotes.id)`,
      [customerCode, today, quoteNo],
    );

    const noReason = await callTool(sales, "markQuoteLost", { quoteNo });
    expect(noReason.isError).toBe(true);
    expect(noReason.text).toContain("Pick why the quote was lost");
    const forbidden = await callTool(production, "markQuoteLost", {
      quoteNo,
      lostReasonCode: lostReason,
    });
    expect(forbidden.isError).toBe(true);
    expect(forbidden.text).toContain('"estimating.edit"');

    const lost = await toolJson(sales, "markQuoteLost", {
      quoteNo,
      lostReasonCode: lostReason,
      note: "ZZ went elsewhere",
      // The tool can only ever mark a quote lost.
      status: "won",
    });
    expect(lost).toMatchObject({
      status: "lost",
      lostReasonCode: lostReason,
      lostReason: "ZZ too dear",
      lostNote: "ZZ went elsewhere",
      followUp: null,
    });
    expect(
      numbers(await toolJson(sales, "listQuotes", { customerCode, lostReasonCode: lostReason })),
    ).toEqual([quoteNo]);
    expect((await toolJson(sales, "getQuote", { quoteNo: other.quoteNo })).status).toBe("sent");

    const again = await callTool(sales, "markQuoteLost", { quoteNo, lostReasonCode: lostReason });
    expect(again.isError).toBe(true);
    expect(again.text).toContain("already lost");
  });
});

describe("the sample tools", () => {
  it("list the samples waiting for an answer, and record one", async () => {
    const customerCode = await customer();
    const { specNo } = await callRpc(["admin"], "createSpec", { customerCode, length16ths: 192 });
    const sample = () => callRpc(["sales"], "createSpecSample", { specNo, quantity: 2 });
    const [first, second] = [await sample(), await sample()];
    const pending = async (): Promise<ReadonlyArray<number>> =>
      (await toolJson(sales, "listSpecSamples", { customerCode, status: "pending" })).map(
        (row: { id: number }) => row.id,
      );
    expect(await pending()).toEqual([second.id, first.id]);

    const answer = { id: first.id, status: "rejected", repliedBy: "ZZ Buyer", replyNotes: "ZZ" };
    const forbidden = await callTool(production, "replySpecSample", answer);
    expect(forbidden.isError).toBe(true);
    expect(forbidden.text).toContain('"estimating.edit"');

    const before = await toolJson(sales, "getSpec", { specNo });
    expect(await toolJson(sales, "replySpecSample", answer)).toMatchObject({
      status: "rejected",
      repliedBy: "ZZ Buyer",
      repliedOn: today,
    });
    expect(await pending()).toEqual([second.id]);
    expect(await toolJson(sales, "getSpec", { specNo })).toEqual(before);

    const again = await callTool(sales, "replySpecSample", { id: first.id, status: "approved" });
    expect(again.isError).toBe(true);
    expect(again.text).toContain("already rejected");
  });
});

describe("the price and stock sheet tools", () => {
  it("list a customer's live prices and why they changed", async () => {
    const [customerCode, other] = [await customer(), await customer()];
    const part = async () =>
      (
        await pool.query<{ id: number }>(
          "INSERT INTO parts (part_no, kind, description) VALUES ($1, 'other', 'ZZ part') RETURNING id",
          [zz()],
        )
      ).rows[0]!.id;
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
      const forbidden = await callTool(production, name, { customerCode });
      expect(forbidden.isError, name).toBe(true);
      expect(forbidden.text).toContain('"prices.view"');
    }
  });

  it("find the free stock sheets of one board", async () => {
    await pool.query("INSERT INTO flutes (code) VALUES ('C') ON CONFLICT (code) DO NOTHING");
    // A strength nobody makes, so only this test's board matches.
    const ect = 100000 + Math.floor(Math.random() * 900000);
    const { rows: materials } = await pool.query<{ id: number }>(
      `INSERT INTO materials (grade, flute_code, description)
       VALUES ($1, 'C', 'ZZ board') RETURNING id`,
      [`ECT ${ect} C`],
    );
    const sheet = async (quantity: number) => {
      const { rows } = await pool.query<{ id: number }>(
        `INSERT INTO parts (part_no, kind, description, material_id, deckle_16ths, chop_16ths,
                            is_stock_board)
         VALUES ($1, 'board', 'ZZ sheet', $2, 768, 1536, true) RETURNING id`,
        [zz(), materials[0]!.id],
      );
      if (quantity > 0) {
        await pool.query(
          "INSERT INTO pallets (part_id, location_code, quantity) VALUES ($1, $2, $3)",
          [rows[0]!.id, "WHSE", quantity],
        );
      }
      return rows[0]!.id;
    };
    const partId = await sheet(250);
    await sheet(0);
    const board = { wall: "SW", flute: "C", grade: `ECT${ect}`, liner: "kraft" };
    expect(await toolJson(production, "listStockSheets", board)).toEqual([
      expect.objectContaining({ partId, sheetW: 48, sheetL: 96, onHand: 250, locations: ["WHSE"] }),
    ]);
    expect(await toolJson(production, "listStockSheets", { ...board, flute: null })).toHaveLength(
      1,
    );
    expect(await toolJson(production, "listStockSheets", { ...board, liner: "white" })).toEqual([]);
  });
});
