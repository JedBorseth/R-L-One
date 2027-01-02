import { expect } from "@effect/vitest";
import { QuoteRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type QuoteHandlerFns, todo } from "../src/quoting/handler-types.ts";
import { IncreasesLive, increasesHandlers } from "../src/quoting/increases-handlers.ts";
import {
  applyIncrease,
  customerIncrease,
  deleteIncrease,
  forbidden,
  increaseImpact,
  millIncrease,
  undoIncrease,
} from "./quoting-records.ts";
import { newItem, newSpec, newStyle } from "./records.ts";
import {
  asRoles,
  day,
  firstId,
  fixtures,
  insert,
  layer,
  refusedAs,
  rpc,
  sql,
  testLayer,
  testUser,
  update,
  ZZ_GRADE,
  zz,
} from "./support.ts";

/** The price-increase RPCs on their own; the other quoting RPCs are placeholders here. */
const IncreaseHandlers = QuoteRpcs.toLayer(
  Effect.gen(function* () {
    const placeholders = Object.fromEntries(
      [...QuoteRpcs.requests.keys()].map((tag) => [tag, todo(tag)]),
    ) as unknown as QuoteHandlerFns;
    return { ...placeholders, ...(yield* increasesHandlers) };
  }),
).pipe(Layer.provide(IncreasesLive));

/** A made-up book with invented round prices, and a key the schema does not know. */
const bookBody = {
  tiers: [
    { key: "t1", label: "Tier 1", minMsf: 0 },
    { key: "t2", label: "Tier 2", minMsf: 10 },
  ],
  grades: [
    {
      id: "g1",
      key: ZZ_GRADE,
      label: "ZZ 32",
      wall: "SW",
      flutes: ["C"],
      liner: "kraft",
      prices: [100, null],
      ksm: [1000, null],
    },
  ],
  adders: [{ id: "a1", label: "White", on: "white", perMSF: 10, setup: 50 }],
  surcharges: [{ id: "s1", label: "F flute", pct: 20 }],
  sizeAdders: [{ label: "Narrow", dim: "width", under: 20, SW: 5, DW: 7.5 }],
  setup: [{ label: "Set-up", amount: 40 }],
  insertCharge: { min: 25, pct: 5 },
  zzExtra: "kept",
};

const priceBook = (supplierCode: string | null = null, body = bookBody) => {
  const code = zz("B");
  return sql`
    INSERT INTO board_price_books (code, name, supplier_code, effective_date, body)
    VALUES (${code}, 'ZZ test book', ${supplierCode}, '2026-01-01', ${JSON.stringify(body)}::jsonb)
  `.pipe(Effect.as(code));
};

const bookState = (code: string) =>
  sql<{ body: typeof bookBody; effectiveDate: string }>`
    SELECT body, effective_date::text AS "effectiveDate" FROM board_price_books WHERE code = ${code}
  `.pipe(Effect.map(([book]) => book!));

const breaks = (specVersionId: number) =>
  sql<{ priceEach: number; markupPct: number | null }>`
    SELECT price_each::float8 AS "priceEach", markup_pct::float8 AS "markupPct"
    FROM spec_qty_breaks WHERE spec_version_id = ${specVersionId} ORDER BY seq
  `;

/** A live customer price for a part, with a band from each quantity; gives its id. */
const customerPrice = (
  partId: number,
  customerCode: string,
  prices: ReadonlyArray<readonly [fromQty: number, priceEach: number]>,
) =>
  Effect.gen(function* () {
    const customerPriceId = yield* insert("customer_prices", { customerCode, partId });
    for (const [fromQty, priceEach] of prices) {
      yield* insert("customer_price_bands", { customerPriceId, fromQty, priceEach });
    }
    return customerPriceId;
  });

const bands = (customerPriceId: number) =>
  sql<{ priceEach: number }>`
    SELECT price_each::float8 AS "priceEach" FROM customer_price_bands
    WHERE customer_price_id = ${customerPriceId} ORDER BY from_qty
  `.pipe(Effect.map((rows) => rows.map((r) => r.priceEach)));

const styleNoOf = (styleId: number) =>
  sql<{ styleNo: string }>`SELECT style_no AS "styleNo" FROM styles WHERE id = ${styleId}`.pipe(
    Effect.map(([style]) => style!.styleNo),
  );

/** An invoice (or credit note) for the customer, `daysAgo` days ago. */
const invoice = (
  customerCode: string,
  goodsTotal: number,
  daysAgo: number,
  options: {
    type?: string;
    status?: string;
    credits?: number;
    /** C$ per US$1, for an invoice in US dollars. */
    usdRate?: number;
    /** Invoice every dollar of goods as a line for this part. */
    partId?: number;
  } = {},
) =>
  Effect.gen(function* () {
    const invoiceId = yield* firstId(sql`
      INSERT INTO invoices (invoice_no, type, customer_code, invoice_date, goods_total, total,
                            status, credited_invoice_id, currency_code, exchange_rate)
      VALUES (next_number('manual_invoice'),
              ${options.type ?? "manual_invoice"}, ${customerCode},
              current_date - ${daysAgo}::int, ${goodsTotal}, ${goodsTotal},
              ${options.status ?? "pending"}, ${options.credits ?? null},
              ${options.usdRate === undefined ? "CAD" : "USD"}, ${options.usdRate ?? null})
      RETURNING id
    `);
    if (options.partId !== undefined) {
      const line = { lineNo: 1, partId: options.partId, quantity: goodsTotal, price: 1 };
      yield* insert("invoice_lines", { invoiceId, ...line, goodsValue: goodsTotal });
    }
    return invoiceId;
  });

/** Board received from a supplier 10 days ago: `sheets` sheets at `each` CAD. */
const boardReceipt = (supplierCode: string, sheets: number, each: number) =>
  Effect.gen(function* () {
    const [po] = yield* sql<{ poNo: number }>`
      INSERT INTO purchase_orders (po_no, type, category, supplier_code)
      VALUES (next_number('purchase'), 'board', 'raw_material',
              ${supplierCode})
      RETURNING po_no AS "poNo"
    `;
    const ordered = { lineNo: 1, description: "ZZ board", quantity: sheets, price: each };
    const poLineId = yield* insert("purchase_order_lines", { poNo: po!.poNo, ...ordered });
    const [grn] = yield* sql<{ grnNo: number }>`
      INSERT INTO goods_receipts (grn_no, po_no, received_on)
      VALUES (next_number('grn'), ${po!.poNo},
              current_date - 10)
      RETURNING grn_no AS "grnNo"
    `;
    yield* insert("goods_receipt_lines", { grnNo: grn!.grnNo, poLineId, quantity: sheets });
  });

layer(testLayer(IncreaseHandlers))("price increase RPCs", (it) => {
  const test = it.rolledBack;

  it("saves drafts and refuses what does not fit", function* () {
    const book = yield* priceBook();
    const a = yield* fixtures.customer(zz("C"), { name: "ZZ Alpha" });
    const b = yield* fixtures.customer(zz("C"), { name: "ZZ Beta" });

    yield* millIncrease(book, 5, { name: "   " }).pipe(refusedAs("ValidationFailed"));

    yield* rpc
      .savePriceIncrease({
        kind: "supplier",
        name: "ZZ",
        effectiveDate: day("2026-11-01"),
        defaultPct: 5,
      })
      .pipe(refusedAs("ValidationFailed"));
    yield* millIncrease("ZZNOPE", 5, { name: "ZZ" }).pipe(
      refusedAs("UnknownReference", { field: "bookCode" }),
    );
    yield* millIncrease(book, 895, { name: "ZZ" }).pipe(refusedAs("ValidationFailed"));

    yield* customerIncrease(["ZZNOBODY"], 8, {
      name: "ZZ general",
      effectiveDate: day("2027-01-01"),
    }).pipe(refusedAs("UnknownReference", { value: "ZZNOBODY" }));
    yield* customerIncrease([{ customerCode: a, pct: 5, reason: "  " }], 8, {
      name: "ZZ general",
      effectiveDate: day("2027-01-01"),
    }).pipe(refusedAs("ValidationFailed"));

    const draft = yield* customerIncrease(
      [
        { customerCode: a, pct: 8, reason: "ignored at the default" },
        { customerCode: b, pct: 5, reason: "Contract" },
      ],
      8,
      { name: "ZZ general", effectiveDate: day("2027-01-01"), bookCode: book },
    );
    expect(draft).toMatchObject({
      kind: "customer",
      status: "draft",
      bookCode: null,
      defaultPct: 8,
      appliedAt: null,
      customers: [
        { customerCode: a, customerName: "ZZ Alpha", pct: 8, reason: "" },
        { customerCode: b, customerName: "ZZ Beta", pct: 5, reason: "Contract" },
      ],
    });

    const edited = yield* customerIncrease([b], 6, {
      id: draft.id,
      name: "ZZ general (revised)",
      effectiveDate: day("2027-02-01"),
    });
    expect(edited).toMatchObject({
      id: draft.id,
      name: "ZZ general (revised)",
      effectiveDate: "2027-02-01",
      customers: [{ customerCode: b, pct: 6 }],
    });
    const listed = yield* rpc.listPriceIncreases({ kind: "customer" });
    expect(listed.find((x) => x.id === draft.id)?.name).toBe("ZZ general (revised)");
    expect(listed.every((x) => x.kind === "customer")).toBe(true);

    yield* deleteIncrease(draft);
    yield* deleteIncrease(draft).pipe(refusedAs("NotFound"));
  });

  it("raises a price book and undoes it exactly", function* () {
    const book = yield* priceBook();

    const inc = yield* millIncrease(book, 5, {
      name: "ZZ mill 5%",
      effectiveDate: day("2026-11-01"),
    });
    const applied = yield* applyIncrease(inc);
    expect(applied).toMatchObject({ status: "applied", appliedBy: testUser.name });
    expect(applied.appliedAt).not.toBeNull();

    const raised = yield* bookState(book);
    expect(raised.effectiveDate).toBe("2026-11-01");
    expect(raised.body.grades[0]).toMatchObject({ prices: [105, null], ksm: [1050, null] });
    expect(raised.body.adders[0]).toMatchObject({ perMSF: 10.5, setup: 50 });
    expect(raised.body.sizeAdders[0]).toMatchObject({ SW: 5.25, DW: 7.875 });
    expect(raised.body.surcharges[0]!.pct).toBe(20);
    expect(raised.body.setup[0]!.amount).toBe(40);
    expect(raised.body.insertCharge.min).toBe(25);
    expect(raised.body.zzExtra).toBe("kept");
    const history = yield* sql<{ reason: string; body: typeof bookBody }>`
      SELECT reason, body FROM board_price_book_history WHERE book_code = ${book} ORDER BY id
    `;
    expect(history.map((h) => h.reason)).toEqual(["Price increase: ZZ mill 5%"]);
    expect(history[0]!.body).toEqual(bookBody);

    yield* applyIncrease(inc).pipe(refusedAs("InvalidState"));
    yield* deleteIncrease(inc).pipe(refusedAs("InvalidState"));

    const undone = yield* undoIncrease(inc);
    expect(undone).toMatchObject({ status: "draft", appliedAt: null, appliedBy: null });
    expect(yield* bookState(book)).toEqual({ body: bookBody, effectiveDate: "2026-01-01" });
    yield* undoIncrease(inc).pipe(refusedAs("InvalidState"));

    // Stacked supplier increases can be undone in reverse order.
    const second = yield* millIncrease(book, 10, { effectiveDate: day("2026-12-01") });
    yield* applyIncrease(inc);
    yield* applyIncrease(second);
    expect((yield* bookState(book)).body.grades[0]!.prices[0]).toBe(115.5);
    yield* undoIncrease(inc).pipe(refusedAs("InvalidState"));
    yield* undoIncrease(second);
    expect((yield* bookState(book)).body.grades[0]!.prices[0]).toBe(105);
    yield* undoIncrease(inc);
    expect(yield* bookState(book)).toEqual({ body: bookBody, effectiveDate: "2026-01-01" });

    // With set-up charges, then a later edit to the book blocks the undo.
    yield* millIncrease(book, 10, {
      id: inc.id,
      effectiveDate: day("2026-11-01"),
      includeSetup: true,
    });
    yield* applyIncrease(inc);
    const withSetup = yield* bookState(book);
    expect(withSetup.body.adders[0]).toMatchObject({ perMSF: 11, setup: 55 });
    expect(withSetup.body.setup[0]!.amount).toBe(44);
    expect(withSetup.body.insertCharge.min).toBe(27.5);
    yield* sql`
      INSERT INTO board_price_book_history (book_code, effective_date, body, reason)
      SELECT code, effective_date, body, 'ZZ edit' FROM board_price_books WHERE code = ${book}
    `;
    yield* sql`
      UPDATE board_price_books SET body = jsonb_set(body, '{zzExtra}', '"edited"')
      WHERE code = ${book}
    `;
    yield* undoIncrease(inc).pipe(refusedAs("InvalidState"));
    expect((yield* bookState(book)).body.zzExtra).toBe("edited");
  });

  it("records a supplier increase already in the list without changing the book", function* () {
    const book = yield* priceBook();
    const inc = yield* millIncrease(book, 7.71, { recordOnly: true });
    const applied = yield* applyIncrease(inc);
    expect(applied).toMatchObject({ status: "applied", recordOnly: true });
    expect(yield* bookState(book)).toEqual({ body: bookBody, effectiveDate: "2026-01-01" });
    expect(yield* undoIncrease(inc)).toMatchObject({ status: "draft" });
  });

  it("raises customers' current item and band prices, and undoes them", function* () {
    const { customerCode: a, partId, ...approved } = yield* newItem();
    const { customerCode: b, ...live } = yield* newSpec({ status: "live" });
    const pending = yield* fixtures.spec(a, { status: "pending" });
    const notCovered = yield* newSpec();
    const bandA = yield* customerPrice(partId, a, [
      [0, 12.34],
      [5000, 0.987],
    ]);

    const missingCustomers = yield* customerIncrease([], 8);
    yield* applyIncrease(missingCustomers).pipe(refusedAs("ValidationFailed"));

    const inc = yield* customerIncrease([a, { customerCode: b, pct: 5, reason: "Contract" }], 8, {
      name: "ZZ general",
    });
    yield* applyIncrease(inc);

    // 2.00 and 1.50 on costs of 1300 and 1000 per 1000.
    expect(yield* breaks(approved.specVersionId)).toEqual([
      { priceEach: 2.16, markupPct: 66.15 },
      { priceEach: 1.62, markupPct: 62 },
    ]);
    expect(yield* breaks(live.specVersionId)).toEqual([
      { priceEach: 2.1, markupPct: 61.54 },
      { priceEach: 1.575, markupPct: 57.5 },
    ]);
    expect(yield* breaks(pending.specVersionId)).toEqual([
      { priceEach: 2, markupPct: 53.85 },
      { priceEach: 1.5, markupPct: 50 },
    ]);
    expect((yield* breaks(notCovered.specVersionId))[0]!.priceEach).toBe(2);
    // 12.34 × 1.08 = 13.3272 and 0.987 × 1.08 = 1.06596, both to 3 dp.
    expect(yield* bands(bandA)).toEqual([13.327, 1.066]);
    const history = yield* sql<{ oldPrice: number; newPrice: number; reason: string }>`
      SELECT old_price::float8 AS "oldPrice", new_price::float8 AS "newPrice", reason
      FROM customer_price_history WHERE customer_price_id = ${bandA} ORDER BY old_price DESC
    `;
    expect(history).toEqual([
      { oldPrice: 12.34, newPrice: 13.327, reason: "Price increase: ZZ general" },
      { oldPrice: 0.987, newPrice: 1.066, reason: "Price increase: ZZ general" },
    ]);

    yield* undoIncrease(inc);
    expect(yield* breaks(approved.specVersionId)).toEqual([
      { priceEach: 2, markupPct: 53.85 },
      { priceEach: 1.5, markupPct: 50 },
    ]);
    expect((yield* breaks(live.specVersionId))[1]).toEqual({ priceEach: 1.5, markupPct: 50 });
    expect(yield* bands(bandA)).toEqual([12.34, 0.987]);
    const undoRows = yield* sql<{ n: number }>`
      SELECT count(*)::int AS n FROM customer_price_history
      WHERE customer_price_id = ${bandA} AND reason = 'Undo price increase: ZZ general'
    `;
    expect(undoRows[0]!.n).toBe(2);
  });

  it("raises a price per 1,000 or for a lot by the %, not in steps of a dollar", function* () {
    const { customerCode: customer, ...perThousand } = yield* newSpec();
    const lot = yield* fixtures.spec(customer);
    const lotUnit = yield* fixtures.referenceCode("unit", zz("L"), {
      unitType: "quantity",
      perValue: 0,
    });
    const price = (id: number, unit: string, prices: ReadonlyArray<number>) =>
      Effect.gen(function* () {
        yield* sql`UPDATE spec_versions SET price_unit_code = ${unit} WHERE id = ${id}`;
        for (const [i, each] of prices.entries()) {
          yield* update("spec_qty_breaks", { specVersionId: id, seq: i + 1 }, { priceEach: each });
        }
      });
    // $45.70 and $10.40 per 1,000; $1,000.00 and $1,100.00 for lots of 500 and 1,000.
    yield* price(perThousand.specVersionId, "THO", [0.0457, 0.0104]);
    yield* price(lot.specVersionId, lotUnit, [2, 1.1]);
    const inc = yield* customerIncrease([customer], 4);

    // The letter says what approving it then does.
    const [letter] = yield* rpc.priceIncreaseLetters({ id: inc.id });
    const told = letter!.items.map((i) => i.newPrice);
    expect(told.toSorted()).toEqual([0.01082, 0.04753, 1.144, 2.08]);
    yield* applyIncrease(inc);
    const each = (id: number) => Effect.map(breaks(id), (rows) => rows.map((b) => b.priceEach));
    expect(yield* each(perThousand.specVersionId)).toEqual([0.04753, 0.01082]);
    expect(yield* each(lot.specVersionId)).toEqual([2.08, 1.144]);
    yield* undoIncrease(inc);
    expect(yield* each(perThousand.specVersionId)).toEqual([0.0457, 0.0104]);
  });

  it("refuses to save a draft over a colleague's change", function* () {
    const customer = yield* fixtures.customer();
    const fields = {
      kind: "customer" as const,
      name: "ZZ two people",
      effectiveDate: day("2020-01-01"),
      defaultPct: 5,
      customers: [{ customerCode: customer, pct: 5, reason: "" }],
    };
    const { id } = yield* rpc.savePriceIncrease(fields);
    const theirs = {
      ...fields,
      defaultPct: 8,
      customers: [{ customerCode: customer, pct: 8, reason: "" }],
    };
    yield* rpc.savePriceIncrease({ ...theirs, id, seen: fields });
    yield* rpc
      .savePriceIncrease({ ...fields, id, notes: "ZZ mine", seen: fields })
      .pipe(refusedAs("InvalidState"));
    // Their own save sent again after a lost answer is not somebody else's.
    const again = yield* rpc.savePriceIncrease({ ...theirs, id, seen: fields });
    expect(again).toMatchObject({ defaultPct: 8, notes: "" });
    yield* deleteIncrease({ id });
  });

  it("writes letters only to customers whose prices change", function* () {
    const raised = yield* fixtures.customer();
    const without = yield* fixtures.customer();
    yield* fixtures.spec(raised);
    const { id } = yield* customerIncrease([raised, without], 5);
    const letters = yield* rpc.priceIncreaseLetters({ id });
    expect(letters.map((l) => l.customerCode)).toEqual([raised]);
    expect(yield* rpc.priceIncreaseLetters({ id, customerCode: without })).toEqual([]);
    yield* deleteIncrease({ id });
  });

  it("only undoes an increase whose prices have not changed since", function* () {
    const { customerCode: a, ...spec } = yield* newSpec();
    const save = (name: string) => customerIncrease([a], 10, { name });
    const first = yield* save("ZZ first");
    const second = yield* save("ZZ second");
    yield* applyIncrease(first);
    yield* applyIncrease(second);
    // 2.00 → 2.20 → 2.42
    expect((yield* breaks(spec.specVersionId))[0]!.priceEach).toBe(2.42);

    yield* undoIncrease(first).pipe(refusedAs("InvalidState"));
    yield* undoIncrease(second);
    yield* undoIncrease(first);
    expect((yield* breaks(spec.specVersionId))[0]!.priceEach).toBe(2);

    // A price edited by hand after the increase blocks its undo.
    yield* applyIncrease(first);
    yield* sql`
      UPDATE spec_qty_breaks SET price_each = 2.25 WHERE spec_version_id = ${spec.specVersionId} AND seq = 1
    `;
    yield* undoIncrease(first).pipe(refusedAs("InvalidState"));
    expect((yield* breaks(spec.specVersionId))[0]!.priceEach).toBe(2.25);
  });

  it("checks the impact: sales, revenue increase, items and board cost", function* () {
    const a = yield* fixtures.customer(zz("C"), { name: "ZZ Big" });
    const b = yield* fixtures.customer(zz("C"), { name: "ZZ Small" });
    yield* fixtures.spec(a);
    yield* fixtures.spec(a, { status: "live" });
    yield* fixtures.spec(a, { status: "pending" });
    const first = yield* invoice(a, 10000, 30);
    yield* invoice(a, 5000, 200);
    yield* invoice(a, 1000, 20, { type: "credit_note", credits: first });
    yield* invoice(a, 9999, 400);
    yield* invoice(a, 7777, 10, { status: "void" });
    yield* invoice(b, 2000, 5);

    const supplier = yield* fixtures.supplier();
    yield* boardReceipt(supplier, 1000, 20);
    const book = yield* priceBook(supplier);
    const mill = yield* rpc.savePriceIncrease({
      kind: "supplier",
      name: "ZZ mill",
      // Just before the customer increase below, and long after any other test's: the board
      // cost counts mill increases since the last customer increase, whoever's it was.
      effectiveDate: day("2098-12-01"),
      defaultPct: 5,
      bookCode: book,
      recordOnly: true,
    });
    const millImpact = yield* increaseImpact(mill);
    expect(millImpact).toMatchObject({
      rows: [],
      totalRevenueIncrease: 0,
      boardCostIncrease: 1000,
    });

    const inc = yield* customerIncrease(
      [{ customerCode: b, pct: 4, reason: "Small account" }, a],
      8,
      { effectiveDate: day("2099-01-01") },
    );
    const before = yield* increaseImpact(inc);
    expect(before.rows.map((r) => ({ ...r }))).toEqual([
      {
        customerCode: a,
        customerName: "ZZ Big",
        pct: 8,
        annualSales: 14000,
        revenueIncrease: 1120,
        specCount: 2,
      },
      {
        customerCode: b,
        customerName: "ZZ Small",
        pct: 4,
        annualSales: 2000,
        revenueIncrease: 80,
        specCount: 0,
      },
    ]);
    expect(before.totalRevenueIncrease).toBe(1200);

    // Recording the mill's 5% on 20,000 of board adds 1,000 to the board cost increase.
    yield* applyIncrease(mill);
    const after = yield* increaseImpact(inc);
    expect(
      (after.boardCostIncrease ?? Number.NaN) - (before.boardCostIncrease ?? Number.NaN),
    ).toBeCloseTo(1000, 2);
    yield* undoIncrease(mill);

    yield* increaseImpact({ id: 999999999 }).pipe(refusedAs("NotFound"));
  });

  test("counts only the sales of the items a limited increase raises", function* () {
    const styleId = yield* newStyle("ZZ tray");
    const styleNo = yield* styleNoOf(styleId);
    const { customerCode: a, partId: trayPart } = yield* newItem({
      status: "live",
      version: { styleId },
    });
    const box = yield* newItem({ customerCode: a, status: "live" });
    const first = yield* invoice(a, 6000, 30, { partId: trayPart });
    yield* invoice(a, 1000, 20, { partId: trayPart, type: "credit_note", credits: first });
    yield* invoice(a, 95_000, 30, { partId: box.partId });

    const impactOf = (limits: { readonly styleNo?: string }) =>
      Effect.gen(function* () {
        const inc = yield* customerIncrease([a], 10, {
          effectiveDate: day("2099-01-01"),
          ...limits,
        });
        return yield* increaseImpact(inc);
      });
    expect((yield* impactOf({})).rows[0]).toMatchObject({
      annualSales: 100_000,
      revenueIncrease: 10_000,
      specCount: 2,
    });
    const trays = yield* impactOf({ styleNo });
    expect(trays.rows[0]).toMatchObject({ annualSales: 5000, revenueIncrease: 500, specCount: 1 });
    expect(trays.totalRevenueIncrease).toBe(500);
  });

  test("counts US dollar sales at the rate they were invoiced at", function* () {
    const a = yield* fixtures.customer();
    yield* invoice(a, 10_000, 30, { usdRate: 1.25 });
    yield* invoice(a, 1000, 30, { usdRate: 1.3 });
    const inc = yield* customerIncrease([a], 10, { effectiveDate: day("2099-01-01") });
    const impact = yield* increaseImpact(inc);
    expect(impact.rows[0]).toMatchObject({ annualSales: 13_800, revenueIncrease: 1380 });
  });

  it("hides the board cost without costs.view and refuses changes without prices.edit", function* () {
    const inc = yield* customerIncrease([], 3, { effectiveDate: day("2099-01-01") });

    // Sales see selling prices but not costs; estimating see both.
    const sales = yield* increaseImpact(inc).pipe(asRoles(["sales"]));
    expect(sales.boardCostIncrease).toBeNull();
    const estimating = yield* increaseImpact(inc).pipe(asRoles(["estimating"]));
    expect(estimating.boardCostIncrease).toEqual(expect.any(Number));

    yield* applyIncrease(inc).pipe(forbidden("sales", "prices.edit"));
    yield* rpc.listPriceIncreases({}).pipe(forbidden("readonly", "prices.view"));
    yield* deleteIncrease(inc);
  });

  it("limits a supplier increase to some grades and rounds their prices", function* () {
    const body = {
      ...bookBody,
      grades: [
        { ...bookBody.grades[0]!, id: "g1", label: "ZZ 32", prices: [100.2, 90] },
        { ...bookBody.grades[0]!, id: "g2", label: "ZZ 44", prices: [120, null] },
      ],
    };
    const code = yield* priceBook(null, body as unknown as typeof bookBody);

    yield* millIncrease(code, 5, { name: "ZZ", gradeIds: ["nope"] }).pipe(
      refusedAs("UnknownReference", { field: "gradeIds" }),
    );
    yield* millIncrease(code, 5, { name: "ZZ", gradeIds: ["g1"], includeSetup: true }).pipe(
      refusedAs("ValidationFailed"),
    );

    const inc = yield* millIncrease(code, 5, { gradeIds: ["g1"], rounding: "up" });
    expect(inc).toMatchObject({ gradeIds: ["g1"], rounding: "up" });

    // 100.2 × 1.05 = 105.21 → 106; 90 × 1.05 = 94.5 → 95. ZZ 44 is not in the range.
    const preview = yield* increaseImpact(inc);
    expect(preview.tierLabels).toEqual(["Tier 1", "Tier 2"]);
    expect(preview.grades.map((g) => ({ ...g }))).toEqual([
      { gradeId: "g1", label: "ZZ 32", oldPrices: [100.2, 90], newPrices: [106, 95] },
    ]);
    const hidden = yield* increaseImpact(inc).pipe(asRoles(["sales"]));
    expect(hidden.grades).toEqual([]);

    yield* applyIncrease(inc);
    const raised = yield* bookState(code);
    expect(raised.body.grades.map((g) => g.prices)).toEqual([
      [106, 95],
      [120, null],
    ]);
    // A grade range leaves the adders and size adders alone.
    expect(raised.body.adders[0]!.perMSF).toBe(10);
    expect(raised.body.sizeAdders[0]!.SW).toBe(5);
    const applied = yield* increaseImpact(inc);
    expect(applied.grades[0]!.newPrices).toEqual([106, 95]);

    yield* undoIncrease(inc);
    expect((yield* bookState(code)).body).toEqual(body);

    // Nearest and down, over the whole book.
    for (const [rounding, expected] of [
      ["nearest", [105, 95]],
      ["down", [105, 94]],
    ] as const) {
      yield* millIncrease(code, 5, { id: inc.id, name: `ZZ ${rounding}`, rounding });
      yield* applyIncrease(inc);
      const book = yield* bookState(code);
      expect(book.body.grades[0]!.prices).toEqual(expected);
      expect(book.body.adders[0]!.perMSF).toBe(10.5);
      yield* undoIncrease(inc);
    }
    expect((yield* bookState(code)).body).toEqual(body);
  });

  it("limits a customer increase by style, product type, stock, status and date", function* () {
    const rsc = yield* newStyle("ZZ shipper");
    const styleNo = yield* styleNoOf(rsc);
    const chip = yield* newStyle("ZZ chipboard");
    yield* update("styles", { id: chip }, { nonCorrugated: true });
    const { customerCode: a, ...styled } = yield* newItem({ version: { styleId: rsc } });
    const chipboard = yield* newItem({ customerCode: a, version: { styleId: chip } });
    const plain = yield* fixtures.spec(a, { status: "live" });
    const pending = yield* fixtures.spec(a, { status: "unapproved" });

    yield* sql`UPDATE specs SET created_at = '2020-06-01' WHERE id = ${plain.specId}`;
    yield* insert("pallets", { partId: chipboard.partId, quantity: 250 });
    const bandStyled = yield* customerPrice(styled.partId, a, [
      [0, 12.34],
      [5000, 0.987],
    ]);
    const noSpec = { partNo: zz("P"), kind: "other", description: "ZZ no spec", customerCode: a };
    const orphanPrice = yield* customerPrice(yield* insert("parts", noSpec), a, [[0, 5]]);

    yield* customerIncrease([], 10, { name: "ZZ", styleNo: "ZZNOSTYLE" }).pipe(
      refusedAs("UnknownReference", { field: "styleNo" }),
    );

    const firstPrices = () =>
      Effect.gen(function* () {
        const out: Record<string, number> = {};
        for (const [k, spec] of Object.entries({ styled, chipboard, plain, pending })) {
          out[k] = (yield* breaks(spec.specVersionId))[0]!.priceEach;
        }
        out.band = (yield* bands(bandStyled))[0]!;
        out.orphan = (yield* bands(orphanPrice))[0]!;
        return out;
      });
    const untouched = { styled: 2, chipboard: 2, plain: 2, pending: 2, band: 12.34, orphan: 5 };

    const cases: ReadonlyArray<
      readonly [string, Record<string, unknown>, Record<string, number>, number]
    > = [
      ["no limits", {}, { styled: 2.2, chipboard: 2.2, plain: 2.2, band: 13.574, orphan: 5.5 }, 3],
      ["style", { styleNo: styleNo.toLowerCase() }, { styled: 2.2, band: 13.574 }, 1],
      ["corrugated", { productType: "corrugated" }, { styled: 2.2, plain: 2.2, band: 13.574 }, 2],
      ["non-corrugated", { productType: "non_corrugated" }, { chipboard: 2.2 }, 1],
      ["stocked", { stockedOnly: true }, { chipboard: 2.2 }, 1],
      ["live", { specStatus: "live" }, { plain: 2.2 }, 1],
      ["pending", { specStatus: "pending" }, { pending: 2.2 }, 1],
      ["raised before", { raisedBefore: "2021-01-01" }, { plain: 2.2 }, 1],
    ];
    for (const [label, limits, raised, specCount] of cases) {
      const inc = yield* customerIncrease([a], 10, { name: `ZZ ${label}`, ...limits });
      const impact = yield* increaseImpact(inc);
      expect(impact.rows[0]!.specCount, label).toBe(specCount);
      const letters = yield* rpc.priceIncreaseLetters({ id: inc.id });
      yield* applyIncrease(inc);
      expect(yield* firstPrices(), label).toEqual({ ...untouched, ...raised });
      const after = yield* rpc.priceIncreaseLetters({ id: inc.id });
      expect(
        after[0]!.items.map((i) => [i.partNo, i.basis, i.quantity, i.newPrice]),
        label,
      ).toEqual(letters[0]!.items.map((i) => [i.partNo, i.basis, i.quantity, i.newPrice]));
      yield* undoIncrease(inc);
      expect(yield* firstPrices(), label).toEqual(untouched);
      yield* deleteIncrease(inc);
    }
  });

  it("covers prospects only when the increase includes them", function* () {
    const prospect = yield* fixtures.customer(zz("C"), { name: "ZZ Prospect" });
    yield* sql`UPDATE customers SET account_type = 'prospect' WHERE code = ${prospect}`;
    const spec = yield* fixtures.spec(prospect);
    const base = {
      kind: "customer" as const,
      name: "ZZ prospects",
      effectiveDate: day("2020-01-01"),
      defaultPct: 10,
      customers: [{ customerCode: prospect, pct: 10, reason: "" }],
    };
    yield* rpc.savePriceIncrease(base).pipe(refusedAs("ValidationFailed"));
    const inc = yield* rpc.savePriceIncrease({ ...base, includeProspects: true });
    expect(inc).toMatchObject({
      includeProspects: true,
      customers: [{ customerCode: prospect, prospect: true }],
    });
    yield* applyIncrease(inc);
    expect((yield* breaks(spec.specVersionId))[0]!.priceEach).toBe(2.2);
    yield* undoIncrease(inc);
  });
});
