import { expect, layer } from "@effect/vitest";
import { type IsoDate, QuoteRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { type QuoteHandlerFns, todo } from "../src/quoting/handler-types.ts";
import { IncreasesLive, increasesHandlers } from "../src/quoting/increases-handlers.ts";
import { asRoles, fixtures, rolledBack, testLayer, testUser, ZZ_GRADE, zz } from "./support.ts";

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
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ id: number }>`
      INSERT INTO invoices (invoice_no, type, customer_code, invoice_date, goods_total, total,
                            status, credited_invoice_id, currency_code, exchange_rate)
      VALUES (next_number('manual_invoice'),
              ${options.type ?? "manual_invoice"}, ${customerCode},
              current_date - ${daysAgo}::int, ${goodsTotal}, ${goodsTotal},
              ${options.status ?? "pending"}, ${options.credits ?? null},
              ${options.usdRate === undefined ? "CAD" : "USD"}, ${options.usdRate ?? null})
      RETURNING id
    `;
    if (options.partId !== undefined) {
      yield* sql`
        INSERT INTO invoice_lines (invoice_id, line_no, part_id, quantity, price, goods_value)
        VALUES (${row!.id}, 1, ${options.partId}, ${goodsTotal}, 1, ${goodsTotal})
      `;
    }
    return row!.id;
  }).pipe(Effect.orDie);

/** Board received from a supplier 10 days ago: `sheets` sheets at `each` CAD. */
const boardReceipt = (supplierCode: string, sheets: number, each: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [po] = yield* sql<{ poNo: number }>`
      INSERT INTO purchase_orders (po_no, type, category, supplier_code)
      VALUES (next_number('purchase'), 'board', 'raw_material',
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

  it.effect("raises customers' current item and band prices, and undoes them", () =>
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

  it.effect("raises a price per 1,000 or for a lot by the %, not in steps of a dollar", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const customer = yield* fixtures.customer();
      const perThousand = yield* fixtures.spec(customer);
      const lot = yield* fixtures.spec(customer);
      const lotUnit = yield* fixtures.referenceCode("unit", zz("L"), {
        unitType: "quantity",
        perValue: 0,
      });
      const price = (id: number, unit: string, prices: ReadonlyArray<number>) =>
        Effect.gen(function* () {
          yield* sql`UPDATE spec_versions SET price_unit_code = ${unit} WHERE id = ${id}`;
          for (const [i, each] of prices.entries()) {
            yield* sql`
              UPDATE spec_qty_breaks SET price_each = ${each}
              WHERE spec_version_id = ${id} AND seq = ${i + 1}
            `;
          }
        });
      // $45.70 and $10.40 per 1,000; $1,000.00 and $1,100.00 for lots of 500 and 1,000.
      yield* price(perThousand.specVersionId, "THO", [0.0457, 0.0104]);
      yield* price(lot.specVersionId, lotUnit, [2, 1.1]);
      const inc = yield* rpc.savePriceIncrease({
        kind: "customer",
        name: "ZZ per 1,000",
        effectiveDate: day("2020-01-01"),
        defaultPct: 4,
        customers: [{ customerCode: customer, pct: 4, reason: "" }],
      });

      // The letter says what approving it then does.
      const [letter] = yield* rpc.priceIncreaseLetters({ id: inc.id });
      const told = letter!.items.map((i) => i.newPrice);
      expect(told.toSorted()).toEqual([0.01082, 0.04753, 1.144, 2.08]);
      yield* rpc.applyPriceIncrease({ id: inc.id });
      const each = (id: number) => Effect.map(breaks(id), (rows) => rows.map((b) => b.priceEach));
      expect(yield* each(perThousand.specVersionId)).toEqual([0.04753, 0.01082]);
      expect(yield* each(lot.specVersionId)).toEqual([2.08, 1.144]);
      yield* rpc.undoPriceIncrease({ id: inc.id });
      expect(yield* each(perThousand.specVersionId)).toEqual([0.0457, 0.0104]);
    }),
  );

  it.effect("refuses to save a draft over a colleague's change", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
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
      const late = yield* rpc
        .savePriceIncrease({ ...fields, id, notes: "ZZ mine", seen: fields })
        .pipe(Effect.flip);
      expect(late._tag).toBe("InvalidState");
      // Their own save sent again after a lost answer is not somebody else's.
      const again = yield* rpc.savePriceIncrease({ ...theirs, id, seen: fields });
      expect(again).toMatchObject({ defaultPct: 8, notes: "" });
      yield* rpc.deletePriceIncrease({ id });
    }),
  );

  it.effect("writes letters only to customers whose prices change", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const raised = yield* fixtures.customer();
      const without = yield* fixtures.customer();
      yield* fixtures.spec(raised);
      const { id } = yield* rpc.savePriceIncrease({
        kind: "customer",
        name: "ZZ letters",
        effectiveDate: day("2020-01-01"),
        defaultPct: 5,
        customers: [raised, without].map((customerCode) => ({ customerCode, pct: 5, reason: "" })),
      });
      const letters = yield* rpc.priceIncreaseLetters({ id });
      expect(letters.map((l) => l.customerCode)).toEqual([raised]);
      expect(yield* rpc.priceIncreaseLetters({ id, customerCode: without })).toEqual([]);
      yield* rpc.deletePriceIncrease({ id });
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

  it.effect("checks the impact: sales, revenue increase, items and board cost", () =>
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
        // Just before the customer increase below, and long after any other test's: the board
        // cost counts mill increases since the last customer increase, whoever's it was.
        effectiveDate: day("2098-12-01"),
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

  it.effect("counts only the sales of the items a limited increase raises", () =>
    rolledBack(
      Effect.gen(function* () {
        const rpc = yield* client;
        const sql = yield* SqlClient.SqlClient;
        const a = yield* fixtures.customer();
        const flute = zz().slice(0, 6);
        const styleNo = zz("S");
        yield* sql`INSERT INTO flutes (code) VALUES (${flute})`;
        const [style] = yield* sql<{ id: number }>`
          INSERT INTO styles (style_no, flute_code, description)
          VALUES (${styleNo}, ${flute}, 'ZZ tray') RETURNING id
        `;
        const tray = yield* fixtures.spec(a, { status: "live" });
        const box = yield* fixtures.spec(a, { status: "live" });
        yield* sql`UPDATE spec_versions SET style_id = ${style!.id} WHERE id = ${tray.specVersionId}`;
        const trayPart = yield* fixtures.finishedPart(tray.specVersionId, a);
        const first = yield* invoice(a, 6000, 30, { partId: trayPart });
        yield* invoice(a, 1000, 20, { partId: trayPart, type: "credit_note", credits: first });
        yield* invoice(a, 95_000, 30, {
          partId: yield* fixtures.finishedPart(box.specVersionId, a),
        });

        const impactOf = (limits: { readonly styleNo?: string }) =>
          Effect.gen(function* () {
            const inc = yield* rpc.savePriceIncrease({
              kind: "customer",
              name: "ZZ 10%",
              effectiveDate: day("2099-01-01"),
              defaultPct: 10,
              customers: [{ customerCode: a, pct: 10, reason: "" }],
              ...limits,
            });
            return yield* rpc.priceIncreaseImpact({ id: inc.id });
          });
        expect((yield* impactOf({})).rows[0]).toMatchObject({
          annualSales: 100_000,
          revenueIncrease: 10_000,
          specCount: 2,
        });
        const trays = yield* impactOf({ styleNo });
        expect(trays.rows[0]).toMatchObject({
          annualSales: 5000,
          revenueIncrease: 500,
          specCount: 1,
        });
        expect(trays.totalRevenueIncrease).toBe(500);
      }),
    ),
  );

  it.effect("counts US dollar sales at the rate they were invoiced at", () =>
    rolledBack(
      Effect.gen(function* () {
        const rpc = yield* client;
        const a = yield* fixtures.customer();
        yield* invoice(a, 10_000, 30, { usdRate: 1.25 });
        yield* invoice(a, 1000, 30, { usdRate: 1.3 });
        const inc = yield* rpc.savePriceIncrease({
          kind: "customer",
          name: "ZZ 10%",
          effectiveDate: day("2099-01-01"),
          defaultPct: 10,
          customers: [{ customerCode: a, pct: 10, reason: "" }],
        });
        const impact = yield* rpc.priceIncreaseImpact({ id: inc.id });
        expect(impact.rows[0]).toMatchObject({ annualSales: 13_800, revenueIncrease: 1380 });
      }),
    ),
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

  it.effect("limits a supplier increase to some grades and rounds their prices", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const code = zz("B");
      const body = {
        ...bookBody,
        grades: [
          { ...bookBody.grades[0]!, id: "g1", label: "ZZ 32", prices: [100.2, 90] },
          { ...bookBody.grades[0]!, id: "g2", label: "ZZ 44", prices: [120, null] },
        ],
      };
      yield* sql`
        INSERT INTO board_price_books (code, name, effective_date, body)
        VALUES (${code}, 'ZZ two grades', '2026-01-01', ${JSON.stringify(body)}::jsonb)
      `;

      const unknownGrade = yield* rpc
        .savePriceIncrease({
          kind: "supplier",
          name: "ZZ",
          effectiveDate: day("2026-11-01"),
          defaultPct: 5,
          bookCode: code,
          gradeIds: ["nope"],
        })
        .pipe(Effect.flip);
      expect(unknownGrade).toMatchObject({ _tag: "UnknownReference", field: "gradeIds" });
      const withSetup = yield* rpc
        .savePriceIncrease({
          kind: "supplier",
          name: "ZZ",
          effectiveDate: day("2026-11-01"),
          defaultPct: 5,
          bookCode: code,
          gradeIds: ["g1"],
          includeSetup: true,
        })
        .pipe(Effect.flip);
      expect(withSetup._tag).toBe("ValidationFailed");

      const inc = yield* rpc.savePriceIncrease({
        kind: "supplier",
        name: "ZZ 32 only, up",
        effectiveDate: day("2026-11-01"),
        defaultPct: 5,
        bookCode: code,
        gradeIds: ["g1"],
        rounding: "up",
      });
      expect(inc).toMatchObject({ gradeIds: ["g1"], rounding: "up" });

      // 100.2 × 1.05 = 105.21 → 106; 90 × 1.05 = 94.5 → 95. ZZ 44 is not in the range.
      const preview = yield* rpc.priceIncreaseImpact({ id: inc.id });
      expect(preview.tierLabels).toEqual(["Tier 1", "Tier 2"]);
      expect(preview.grades.map((g) => ({ ...g }))).toEqual([
        { gradeId: "g1", label: "ZZ 32", oldPrices: [100.2, 90], newPrices: [106, 95] },
      ]);
      const hidden = yield* rpc.priceIncreaseImpact({ id: inc.id }).pipe(asRoles(["sales"]));
      expect(hidden.grades).toEqual([]);

      yield* rpc.applyPriceIncrease({ id: inc.id });
      const raised = yield* bookState(code);
      expect(raised.body.grades.map((g) => g.prices)).toEqual([
        [106, 95],
        [120, null],
      ]);
      // A grade range leaves the adders and size adders alone.
      expect(raised.body.adders[0]!.perMSF).toBe(10);
      expect(raised.body.sizeAdders[0]!.SW).toBe(5);
      const applied = yield* rpc.priceIncreaseImpact({ id: inc.id });
      expect(applied.grades[0]!.newPrices).toEqual([106, 95]);

      yield* rpc.undoPriceIncrease({ id: inc.id });
      expect((yield* bookState(code)).body).toEqual(body);

      // Nearest and down, over the whole book.
      for (const [rounding, expected] of [
        ["nearest", [105, 95]],
        ["down", [105, 94]],
      ] as const) {
        yield* rpc.savePriceIncrease({
          id: inc.id,
          kind: "supplier",
          name: `ZZ ${rounding}`,
          effectiveDate: day("2026-11-01"),
          defaultPct: 5,
          bookCode: code,
          rounding,
        });
        yield* rpc.applyPriceIncrease({ id: inc.id });
        const book = yield* bookState(code);
        expect(book.body.grades[0]!.prices).toEqual(expected);
        expect(book.body.adders[0]!.perMSF).toBe(10.5);
        yield* rpc.undoPriceIncrease({ id: inc.id });
      }
      expect((yield* bookState(code)).body).toEqual(body);
    }),
  );

  it.effect("limits a customer increase by style, product type, stock, status and date", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const a = yield* fixtures.customer();
      const flute = zz().slice(0, 6);
      yield* sql`INSERT INTO flutes (code) VALUES (${flute})`;
      const styleNo = zz("S");
      const [rsc] = yield* sql<{ id: number }>`
        INSERT INTO styles (style_no, flute_code, description) VALUES (${styleNo}, ${flute}, 'ZZ shipper')
        RETURNING id
      `;
      const [chip] = yield* sql<{ id: number }>`
        INSERT INTO styles (style_no, flute_code, description, non_corrugated)
        VALUES (${zz("N")}, ${flute}, 'ZZ chipboard', true)
        RETURNING id
      `;
      const styled = yield* fixtures.spec(a);
      const chipboard = yield* fixtures.spec(a);
      const plain = yield* fixtures.spec(a, { status: "live" });
      const pending = yield* fixtures.spec(a, { status: "unapproved" });
      yield* sql`UPDATE spec_versions SET style_id = ${rsc!.id} WHERE id = ${styled.specVersionId}`;
      yield* sql`UPDATE spec_versions SET style_id = ${chip!.id} WHERE id = ${chipboard.specVersionId}`;
      yield* sql`UPDATE specs SET created_at = '2020-06-01' WHERE id = ${plain.specId}`;
      const stockPart = yield* fixtures.finishedPart(chipboard.specVersionId, a);
      yield* sql`INSERT INTO pallets (part_id, quantity) VALUES (${stockPart}, 250)`;
      const bandStyled = yield* customerPrice(styled.specVersionId, a);
      const orphanPart = yield* sql<{ id: number }>`
        INSERT INTO parts (part_no, kind, description, customer_code)
        VALUES (${zz("P")}, 'other', 'ZZ no spec', ${a}) RETURNING id
      `;
      const [orphanPrice] = yield* sql<{ id: number }>`
        INSERT INTO customer_prices (customer_code, part_id) VALUES (${a}, ${orphanPart[0]!.id})
        RETURNING id
      `;
      yield* sql`
        INSERT INTO customer_price_bands (customer_price_id, from_qty, price_each)
        VALUES (${orphanPrice!.id}, 0, 5)
      `;

      const unknownStyle = yield* rpc
        .savePriceIncrease({
          kind: "customer",
          name: "ZZ",
          effectiveDate: day("2020-01-01"),
          defaultPct: 10,
          styleNo: "ZZNOSTYLE",
        })
        .pipe(Effect.flip);
      expect(unknownStyle).toMatchObject({ _tag: "UnknownReference", field: "styleNo" });

      const firstPrices = () =>
        Effect.gen(function* () {
          const out: Record<string, number> = {};
          for (const [k, spec] of Object.entries({ styled, chipboard, plain, pending })) {
            out[k] = (yield* breaks(spec.specVersionId))[0]!.priceEach;
          }
          out.band = (yield* bands(bandStyled))[0]!;
          out.orphan = (yield* bands(orphanPrice!.id))[0]!;
          return out;
        });
      const untouched = { styled: 2, chipboard: 2, plain: 2, pending: 2, band: 12.34, orphan: 5 };

      const cases: ReadonlyArray<
        readonly [string, Record<string, unknown>, Record<string, number>, number]
      > = [
        [
          "no limits",
          {},
          { styled: 2.2, chipboard: 2.2, plain: 2.2, band: 13.574, orphan: 5.5 },
          3,
        ],
        ["style", { styleNo: styleNo.toLowerCase() }, { styled: 2.2, band: 13.574 }, 1],
        ["corrugated", { productType: "corrugated" }, { styled: 2.2, plain: 2.2, band: 13.574 }, 2],
        ["non-corrugated", { productType: "non_corrugated" }, { chipboard: 2.2 }, 1],
        ["stocked", { stockedOnly: true }, { chipboard: 2.2 }, 1],
        ["live", { specStatus: "live" }, { plain: 2.2 }, 1],
        ["pending", { specStatus: "pending" }, { pending: 2.2 }, 1],
        ["raised before", { raisedBefore: "2021-01-01" }, { plain: 2.2 }, 1],
      ];
      for (const [label, limits, raised, specCount] of cases) {
        const inc = yield* rpc.savePriceIncrease({
          kind: "customer",
          name: `ZZ ${label}`,
          effectiveDate: day("2020-01-01"),
          defaultPct: 10,
          customers: [{ customerCode: a, pct: 10, reason: "" }],
          ...limits,
        });
        const impact = yield* rpc.priceIncreaseImpact({ id: inc.id });
        expect(impact.rows[0]!.specCount, label).toBe(specCount);
        const letters = yield* rpc.priceIncreaseLetters({ id: inc.id });
        yield* rpc.applyPriceIncrease({ id: inc.id });
        expect(yield* firstPrices(), label).toEqual({ ...untouched, ...raised });
        const after = yield* rpc.priceIncreaseLetters({ id: inc.id });
        expect(
          after[0]!.items.map((i) => [i.partNo, i.basis, i.quantity, i.newPrice]),
          label,
        ).toEqual(letters[0]!.items.map((i) => [i.partNo, i.basis, i.quantity, i.newPrice]));
        yield* rpc.undoPriceIncrease({ id: inc.id });
        expect(yield* firstPrices(), label).toEqual(untouched);
        yield* rpc.deletePriceIncrease({ id: inc.id });
      }
    }),
  );

  it.effect("covers prospects only when the increase includes them", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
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
      const refused = yield* rpc.savePriceIncrease(base).pipe(Effect.flip);
      expect(refused._tag).toBe("ValidationFailed");
      const inc = yield* rpc.savePriceIncrease({ ...base, includeProspects: true });
      expect(inc).toMatchObject({
        includeProspects: true,
        customers: [{ customerCode: prospect, prospect: true }],
      });
      yield* rpc.applyPriceIncrease({ id: inc.id });
      expect((yield* breaks(spec.specVersionId))[0]!.priceEach).toBe(2.2);
      yield* rpc.undoPriceIncrease({ id: inc.id });
    }),
  );
});
