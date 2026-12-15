import { expect, layer } from "@effect/vitest";
import { type IsoDate, QuoteRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { type QuoteHandlerFns, todo } from "../src/quoting/handler-types.ts";
import { IncreasesLive, increasesHandlers } from "../src/quoting/increases-handlers.ts";
import { asRoles, fixtures, testLayer, testUser, zz } from "./support.ts";

/** The price-increase RPCs on their own; the other quoting RPCs are placeholders here. */
const IncreaseHandlers = QuoteRpcs.toLayer(
  Effect.gen(function* () {
    const placeholders = Object.fromEntries(
      [...QuoteRpcs.requests.keys()].map((tag) => [tag, todo(tag)]),
    ) as unknown as QuoteHandlerFns;
    return { ...placeholders, ...(yield* increasesHandlers) };
  }),
).pipe(Layer.provide(IncreasesLive));

const client = RpcTest.makeClient(QuoteRpcs);
const day = (s: string) => s as IsoDate;

/** A made-up book with invented round prices, and a key the schema does not know. */
const bookBody = {
  tiers: [
    { key: "t1", label: "Tier 1", minMsf: 0 },
    { key: "t2", label: "Tier 2", minMsf: 10 },
  ],
  grades: [
    {
      id: "g1",
      key: "ECT32",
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

const priceBook = (supplierCode: string | null = null) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const code = zz("B");
    yield* sql`
      INSERT INTO board_price_books (code, name, supplier_code, effective_date, body)
      VALUES (${code}, 'ZZ test book', ${supplierCode}, '2026-01-01', ${JSON.stringify(bookBody)}::jsonb)
    `;
    return code;
  }).pipe(Effect.orDie);

const bookState = (code: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ body: typeof bookBody; effectiveDate: string }>`
      SELECT body, effective_date::text AS "effectiveDate" FROM board_price_books WHERE code = ${code}
    `;
    return row!;
  }).pipe(Effect.orDie);

const breaks = (specVersionId: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql<{ priceEach: number; markupPct: number | null }>`
      SELECT price_each::float8 AS "priceEach", markup_pct::float8 AS "markupPct"
      FROM spec_qty_breaks WHERE spec_version_id = ${specVersionId} ORDER BY seq
    `;
  }).pipe(Effect.orDie);

/** A live customer price for a spec version's part with two bands. */
const customerPrice = (specVersionId: number, customerCode: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const [row] = yield* sql<{ id: number }>`
      INSERT INTO customer_prices (customer_code, part_id) VALUES (${customerCode}, ${partId})
      RETURNING id
    `;
    yield* sql`
      INSERT INTO customer_price_bands (customer_price_id, from_qty, price_each)
      VALUES (${row!.id}, 0, 12.34), (${row!.id}, 5000, 0.987)
    `;
    return row!.id;
  }).pipe(Effect.orDie);

const bands = (customerPriceId: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ priceEach: number }>`
      SELECT price_each::float8 AS "priceEach" FROM customer_price_bands
      WHERE customer_price_id = ${customerPriceId} ORDER BY from_qty
    `;
    return rows.map((r) => r.priceEach);
  }).pipe(Effect.orDie);

/** An invoice (or credit note) for the customer, `daysAgo` days ago. */
const invoice = (
  customerCode: string,
  goodsTotal: number,
  daysAgo: number,
  options: { type?: string; status?: string; credits?: number } = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ id: number }>`
      INSERT INTO invoices (invoice_no, type, customer_code, invoice_date, goods_total, total,
                            status, credited_invoice_id)
      VALUES (next_number('manual_invoice'),
              ${options.type ?? "manual_invoice"}, ${customerCode},
              current_date - ${daysAgo}::int, ${goodsTotal}, ${goodsTotal},
              ${options.status ?? "pending"}, ${options.credits ?? null})
      RETURNING id
    `;
    return row!.id;
  }).pipe(Effect.orDie);

/** Board received from a supplier 10 days ago: `sheets` sheets at `each` CAD. */
const boardReceipt = (supplierCode: string, sheets: number, each: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [po] = yield* sql<{ poNo: number }>`
      INSERT INTO purchase_orders (po_no, type, category, supplier_code)
      VALUES (next_number('po_board'), 'board', 'raw_material',
              ${supplierCode})
      RETURNING po_no AS "poNo"
    `;
    const [line] = yield* sql<{ id: number }>`
      INSERT INTO purchase_order_lines (po_no, line_no, description, quantity, price)
      VALUES (${po!.poNo}, 1, 'ZZ board', ${sheets}, ${each})
      RETURNING id
    `;
    const [grn] = yield* sql<{ grnNo: number }>`
      INSERT INTO goods_receipts (grn_no, po_no, received_on)
      VALUES (next_number('grn'), ${po!.poNo},
              current_date - 10)
      RETURNING grn_no AS "grnNo"
    `;
    yield* sql`
      INSERT INTO goods_receipt_lines (grn_no, po_line_id, quantity)
      VALUES (${grn!.grnNo}, ${line!.id}, ${sheets})
    `;
  }).pipe(Effect.orDie);

layer(testLayer(IncreaseHandlers))("price increase RPCs", (it) => {
  it.effect("saves drafts and refuses what does not fit", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const book = yield* priceBook();
      const a = yield* fixtures.customer(zz("C"), { name: "ZZ Alpha" });
      const b = yield* fixtures.customer(zz("C"), { name: "ZZ Beta" });

      const blankName = yield* rpc
        .savePriceIncrease({
          kind: "supplier",
          name: "   ",
          effectiveDate: day("2026-11-01"),
          defaultPct: 5,
          bookCode: book,
        })
        .pipe(Effect.flip);
      expect(blankName._tag).toBe("ValidationFailed");

      const noBook = yield* rpc
        .savePriceIncrease({
          kind: "supplier",
          name: "ZZ",
          effectiveDate: day("2026-11-01"),
          defaultPct: 5,
        })
        .pipe(Effect.flip);
      expect(noBook._tag).toBe("ValidationFailed");
      const badBook = yield* rpc
        .savePriceIncrease({
          kind: "supplier",
          name: "ZZ",
          effectiveDate: day("2026-11-01"),
          defaultPct: 5,
          bookCode: "ZZNOPE",
        })
        .pipe(Effect.flip);
      expect(badBook).toMatchObject({ _tag: "UnknownReference", field: "bookCode" });
      const typo = yield* rpc
        .savePriceIncrease({
          kind: "supplier",
          name: "ZZ",
          effectiveDate: day("2026-11-01"),
          defaultPct: 895,
          bookCode: book,
        })
        .pipe(Effect.flip);
      expect(typo._tag).toBe("ValidationFailed");

      const unknownCustomer = yield* rpc
        .savePriceIncrease({
          kind: "customer",
          name: "ZZ general",
          effectiveDate: day("2027-01-01"),
          defaultPct: 8,
          customers: [{ customerCode: "ZZNOBODY", pct: 8, reason: "" }],
        })
        .pipe(Effect.flip);
      expect(unknownCustomer).toMatchObject({ _tag: "UnknownReference", value: "ZZNOBODY" });
      const noReason = yield* rpc
        .savePriceIncrease({
          kind: "customer",
          name: "ZZ general",
          effectiveDate: day("2027-01-01"),
          defaultPct: 8,
          customers: [{ customerCode: a, pct: 5, reason: "  " }],
        })
        .pipe(Effect.flip);
      expect(noReason._tag).toBe("ValidationFailed");

      const draft = yield* rpc.savePriceIncrease({
        kind: "customer",
        name: "ZZ general",
        effectiveDate: day("2027-01-01"),
        defaultPct: 8,
        bookCode: book,
        customers: [
          { customerCode: a, pct: 8, reason: "ignored at the default" },
          { customerCode: b, pct: 5, reason: "Contract" },
        ],
      });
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

      const edited = yield* rpc.savePriceIncrease({
        id: draft.id,
        kind: "customer",
        name: "ZZ general (revised)",
        effectiveDate: day("2027-02-01"),
        defaultPct: 6,
        customers: [{ customerCode: b, pct: 6, reason: "" }],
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

      yield* rpc.deletePriceIncrease({ id: draft.id });
      const gone = yield* rpc.deletePriceIncrease({ id: draft.id }).pipe(Effect.flip);
      expect(gone._tag).toBe("NotFound");
    }),
  );

  it.effect("raises a price book and undoes it exactly", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const book = yield* priceBook();

      const inc = yield* rpc.savePriceIncrease({
        kind: "supplier",
        name: "ZZ mill 5%",
        effectiveDate: day("2026-11-01"),
        defaultPct: 5,
        bookCode: book,
      });
      const applied = yield* rpc.applyPriceIncrease({ id: inc.id });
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

      const again = yield* rpc.applyPriceIncrease({ id: inc.id }).pipe(Effect.flip);
      expect(again._tag).toBe("InvalidState");
      const del = yield* rpc.deletePriceIncrease({ id: inc.id }).pipe(Effect.flip);
      expect(del._tag).toBe("InvalidState");

      const undone = yield* rpc.undoPriceIncrease({ id: inc.id });
      expect(undone).toMatchObject({ status: "draft", appliedAt: null, appliedBy: null });
      const restored = yield* bookState(book);
      expect(restored).toEqual({ body: bookBody, effectiveDate: "2026-01-01" });
      const twice = yield* rpc.undoPriceIncrease({ id: inc.id }).pipe(Effect.flip);
      expect(twice._tag).toBe("InvalidState");

      // Stacked supplier increases can be undone in reverse order.
      const second = yield* rpc.savePriceIncrease({
        kind: "supplier",
        name: "ZZ mill +10%",
        effectiveDate: day("2026-12-01"),
        defaultPct: 10,
        bookCode: book,
      });
      yield* rpc.applyPriceIncrease({ id: inc.id });
      yield* rpc.applyPriceIncrease({ id: second.id });
      expect((yield* bookState(book)).body.grades[0]!.prices[0]).toBe(115.5);
      expect((yield* rpc.undoPriceIncrease({ id: inc.id }).pipe(Effect.flip))._tag).toBe(
        "InvalidState",
      );
      yield* rpc.undoPriceIncrease({ id: second.id });
      expect((yield* bookState(book)).body.grades[0]!.prices[0]).toBe(105);
      yield* rpc.undoPriceIncrease({ id: inc.id });
      expect(yield* bookState(book)).toEqual({ body: bookBody, effectiveDate: "2026-01-01" });

      // With set-up charges, then a later edit to the book blocks the undo.
      yield* rpc.savePriceIncrease({
        id: inc.id,
        kind: "supplier",
        name: "ZZ mill 10%",
        effectiveDate: day("2026-11-01"),
        defaultPct: 10,
        bookCode: book,
        includeSetup: true,
      });
      yield* rpc.applyPriceIncrease({ id: inc.id });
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
      const blocked = yield* rpc.undoPriceIncrease({ id: inc.id }).pipe(Effect.flip);
      expect(blocked._tag).toBe("InvalidState");
      expect((yield* bookState(book)).body.zzExtra).toBe("edited");
    }),
  );

  it.effect("records a supplier increase already in the list without changing the book", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const book = yield* priceBook();
      const inc = yield* rpc.savePriceIncrease({
        kind: "supplier",
        name: "ZZ in the list",
        effectiveDate: day("2026-11-01"),
        defaultPct: 7.71,
        bookCode: book,
        recordOnly: true,
      });
      const applied = yield* rpc.applyPriceIncrease({ id: inc.id });
      expect(applied).toMatchObject({ status: "applied", recordOnly: true });
      expect(yield* bookState(book)).toEqual({ body: bookBody, effectiveDate: "2026-01-01" });
      const undone = yield* rpc.undoPriceIncrease({ id: inc.id });
      expect(undone.status).toBe("draft");
    }),
  );

  it.effect("raises customers' current spec and band prices, and undoes them", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const a = yield* fixtures.customer();
      const b = yield* fixtures.customer();
      const outside = yield* fixtures.customer();
      const approved = yield* fixtures.spec(a);
      const live = yield* fixtures.spec(b, { status: "live" });
      const pending = yield* fixtures.spec(a, { status: "pending" });
      const notCovered = yield* fixtures.spec(outside);
      const bandA = yield* customerPrice(approved.specVersionId, a);

      const missingCustomers = yield* rpc.savePriceIncrease({
        kind: "customer",
        name: "ZZ empty",
        effectiveDate: day("2020-01-01"),
        defaultPct: 8,
      });
      const empty = yield* rpc.applyPriceIncrease({ id: missingCustomers.id }).pipe(Effect.flip);
      expect(empty._tag).toBe("ValidationFailed");

      const inc = yield* rpc.savePriceIncrease({
        kind: "customer",
        name: "ZZ general",
        effectiveDate: day("2020-01-01"),
        defaultPct: 8,
        customers: [
          { customerCode: a, pct: 8, reason: "" },
          { customerCode: b, pct: 5, reason: "Contract" },
        ],
      });
      yield* rpc.applyPriceIncrease({ id: inc.id });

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
      // 12.34 × 1.08 = 13.3272 (cents over $10); 0.987 × 1.08 = 1.06596 (3 dp).
      expect(yield* bands(bandA)).toEqual([13.33, 1.066]);
      const history = yield* sql<{ oldPrice: number; newPrice: number; reason: string }>`
        SELECT old_price::float8 AS "oldPrice", new_price::float8 AS "newPrice", reason
        FROM customer_price_history WHERE customer_price_id = ${bandA} ORDER BY old_price DESC
      `;
      expect(history).toEqual([
        { oldPrice: 12.34, newPrice: 13.33, reason: "Price increase: ZZ general" },
        { oldPrice: 0.987, newPrice: 1.066, reason: "Price increase: ZZ general" },
      ]);

      yield* rpc.undoPriceIncrease({ id: inc.id });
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
    }),
  );

  it.effect("only undoes an increase whose prices have not changed since", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const a = yield* fixtures.customer();
      const spec = yield* fixtures.spec(a);
      const save = (name: string) =>
        rpc.savePriceIncrease({
          kind: "customer",
          name,
          effectiveDate: day("2020-01-01"),
          defaultPct: 10,
          customers: [{ customerCode: a, pct: 10, reason: "" }],
        });
      const first = yield* save("ZZ first");
      const second = yield* save("ZZ second");
      yield* rpc.applyPriceIncrease({ id: first.id });
      yield* rpc.applyPriceIncrease({ id: second.id });
      // 2.00 → 2.20 → 2.42
      expect((yield* breaks(spec.specVersionId))[0]!.priceEach).toBe(2.42);

      const blocked = yield* rpc.undoPriceIncrease({ id: first.id }).pipe(Effect.flip);
      expect(blocked._tag).toBe("InvalidState");
      yield* rpc.undoPriceIncrease({ id: second.id });
      yield* rpc.undoPriceIncrease({ id: first.id });
      expect((yield* breaks(spec.specVersionId))[0]!.priceEach).toBe(2);

      // A price edited by hand after the increase blocks its undo.
      yield* rpc.applyPriceIncrease({ id: first.id });
      yield* sql`
        UPDATE spec_qty_breaks SET price_each = 2.25 WHERE spec_version_id = ${spec.specVersionId} AND seq = 1
      `;
      const edited = yield* rpc.undoPriceIncrease({ id: first.id }).pipe(Effect.flip);
      expect(edited._tag).toBe("InvalidState");
      expect((yield* breaks(spec.specVersionId))[0]!.priceEach).toBe(2.25);
    }),
  );

  it.effect("checks the impact: sales, revenue increase, specs and board cost", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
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
        effectiveDate: day(new Date().toISOString().slice(0, 10)),
        defaultPct: 5,
        bookCode: book,
        recordOnly: true,
      });
      const millImpact = yield* rpc.priceIncreaseImpact({ id: mill.id });
      expect(millImpact).toMatchObject({
        rows: [],
        totalRevenueIncrease: 0,
        boardCostIncrease: 1000,
      });

      const inc = yield* rpc.savePriceIncrease({
        kind: "customer",
        name: "ZZ impact",
        effectiveDate: day("2099-01-01"),
        defaultPct: 8,
        customers: [
          { customerCode: b, pct: 4, reason: "Small account" },
          { customerCode: a, pct: 8, reason: "" },
        ],
      });
      const before = yield* rpc.priceIncreaseImpact({ id: inc.id });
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
      yield* rpc.applyPriceIncrease({ id: mill.id });
      const after = yield* rpc.priceIncreaseImpact({ id: inc.id });
      expect(
        (after.boardCostIncrease ?? Number.NaN) - (before.boardCostIncrease ?? Number.NaN),
      ).toBeCloseTo(1000, 2);
      yield* rpc.undoPriceIncrease({ id: mill.id });

      const missing = yield* rpc.priceIncreaseImpact({ id: 999999999 }).pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );

  it.effect("hides the board cost without costs.view and refuses changes without prices.edit", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const inc = yield* rpc.savePriceIncrease({
        kind: "customer",
        name: "ZZ access",
        effectiveDate: day("2099-01-01"),
        defaultPct: 3,
      });

      // Sales see selling prices but not costs; estimating see both.
      const sales = yield* rpc.priceIncreaseImpact({ id: inc.id }).pipe(asRoles(["sales"]));
      expect(sales.boardCostIncrease).toBeNull();
      const estimating = yield* rpc
        .priceIncreaseImpact({ id: inc.id })
        .pipe(asRoles(["estimating"]));
      expect(estimating.boardCostIncrease).toEqual(expect.any(Number));

      const refused = yield* rpc
        .applyPriceIncrease({ id: inc.id })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "prices.edit" });
      const hidden = yield* rpc.listPriceIncreases({}).pipe(asRoles(["readonly"]), Effect.flip);
      expect(hidden).toMatchObject({ _tag: "Forbidden", permission: "prices.view" });
      yield* rpc.deletePriceIncrease({ id: inc.id });
    }),
  );
});
