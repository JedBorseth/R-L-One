import { expect, layer } from "@effect/vitest";
import { type GlobalSearchInput, SEARCH_KINDS, type SearchKind, SearchRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { SearchHandlers } from "../src/search/handlers.ts";
import { asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

const client = RpcTest.makeClient(SearchRpcs);

/** The hits for `query`, as "kind key" in order. */
const keys = (input: GlobalSearchInput) =>
  Effect.gen(function* () {
    const rpc = yield* client;
    const { hits } = yield* rpc.globalSearch(input);
    return hits.map((h) => `${h.kind} ${h.key}`);
  });

/** A word no other record has. */
const word = () => zz("W").toLowerCase();
const number = (sequence: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ n: number }>`SELECT next_number(${sequence}) AS n`;
    return rows[0]!.n;
  }).pipe(Effect.orDie);

/** A sales order with no lines. */
const order = (
  customer: string,
  fields: { customerPo?: string; status?: string; orderDate?: string } = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const orderNo = yield* number("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po, status, order_date)
      VALUES (${orderNo}, ${customer}, ${fields.customerPo ?? ""}, ${fields.status ?? "open"},
              coalesce(${fields.orderDate ?? null}::date, current_date))
    `;
    return orderNo;
  }).pipe(Effect.orDie);

const orderLine = (
  orderNo: number,
  partId: number,
  description: string,
  fields: { lineNo?: number; customerPo?: string } = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: number }>`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, description, order_type, quantity,
                                     price, price_unit_code, due_on, customer_po)
      VALUES (${orderNo}, ${fields.lineNo ?? 1}, ${partId}, ${description}, 'sales_and_works', 100,
              1, 'EAC', current_date, ${fields.customerPo ?? ""})
      RETURNING id
    `;
    return rows[0]!.id;
  }).pipe(Effect.orDie);

const job = (lineId: number, partId: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const woNo = yield* number("job");
    yield* sql`
      INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on)
      VALUES (${woNo}, ${lineId}, ${partId}, 100, current_date)
    `;
    return woNo;
  }).pipe(Effect.orDie);

// A real quote type: other tests list quotes while these are there.
const quote = (customer: string, title: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const quoteNo = yield* number("quote");
    yield* sql`
      INSERT INTO quotes (quote_no, quote_type, quote_code, customer_code, title)
      VALUES (${quoteNo}, 'custom', 'ZZT', ${customer}, ${title})
    `;
    return { quoteNo, reference: `ZZT${String(quoteNo).padStart(4, "0")}` };
  }).pipe(Effect.orDie);

/**
 * More live customers than a search reads newest first (250), all older than now, so a
 * record made after them is the newest and an inactive one is behind them all.
 */
const liveCustomers = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO customers (code, name, created_at)
    SELECT ${zz("F").slice(0, 7)} || lpad(i::text, 3, '0'), 'Test filler', now() - interval '1 hour'
    FROM generate_series(1, 260) i
  `.pipe(Effect.orDie);
});

const inactiveCustomer = (code: string, name = "Test Customer") =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* fixtures.customer(code, { name });
    yield* sql`UPDATE customers SET inactive = true WHERE code = ${code}`.pipe(Effect.orDie);
    return code;
  });

layer(testLayer(SearchHandlers))("global search", (it) => {
  it.effect("needs every word, in any order and any case", () =>
    Effect.gen(function* () {
      const [first, second] = [word(), word()];
      const customer = yield* fixtures.customer(undefined, { name: `${first} Box ${second}` });
      yield* fixtures.customer(undefined, { name: `${first} Crates` });

      expect(yield* keys({ query: `${second} ${first.toUpperCase()}` })).toEqual([
        `customer ${customer}`,
      ]);
      expect(yield* keys({ query: first })).toHaveLength(2);
      // Half a word, and spaces around it.
      expect(yield* keys({ query: `  ${second.slice(0, 8)}  ` })).toEqual([`customer ${customer}`]);
      expect(yield* keys({ query: "   " })).toEqual([]);
    }),
  );

  it.effect("finds a pallet by the number on its tag, and says where it is", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const customer = yield* fixtures.customer();
      const { specVersionId } = yield* fixtures.spec(customer);
      const partId = yield* fixtures.finishedPart(specVersionId, customer);
      const at = yield* fixtures.referenceCode("location", zz("L"));
      const [pallet] = yield* sql<{ id: number }>`
        INSERT INTO pallets (part_id, location_code, quantity) VALUES (${partId}, ${at}, 40)
        RETURNING id
      `.pipe(Effect.orDie);
      const id = pallet!.id;
      for (const query of [String(id), `#${id}`, `P${id}`, `p${id}`]) {
        const { hits } = yield* rpc.globalSearch({ query });
        expect(hits.find((h) => h.kind === "pallet")).toMatchObject({
          key: String(id),
          number: `#${id}`,
          subtitle: `At ${at} · 40 on it`,
        });
      }
      // A box size or part of a number is not a pallet.
      expect((yield* rpc.globalSearch({ query: `${id}x` })).hits.map((h) => h.kind)).not.toContain(
        "pallet",
      );
      // Used up, it still says where it was.
      yield* sql`UPDATE pallets SET quantity = 0 WHERE id = ${id}`.pipe(Effect.orDie);
      const { hits } = yield* rpc.globalSearch({ query: `#${id}`, kinds: ["pallet"] });
      expect(hits.map((h) => h.subtitle)).toEqual([`Used up; last at ${at}`]);
    }),
  );

  it.effect("tells one record from another without naming a price", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const name = `Test ${word()}`;
      const customer = yield* fixtures.customer(undefined, { name });
      const { specVersionId } = yield* fixtures.spec(customer);
      const partId = yield* fixtures.finishedPart(specVersionId, customer);
      const orderNo = yield* order(customer, { customerPo: "4471", orderDate: "2026-03-02" });
      yield* orderLine(orderNo, partId, "Printed RSC");
      yield* orderLine(orderNo, partId, "Pad", { lineNo: 2 });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE sales_order_lines SET due_on = date '2026-04-01' + line_no
                 WHERE order_no = ${orderNo}`;
      const soonest = "2026-04-02";

      const { hits, approximate } = yield* rpc.globalSearch({ query: String(orderNo) });
      expect(approximate).toBe(false);
      expect(hits[0]).toEqual({
        kind: "order",
        key: String(orderNo),
        number: String(orderNo),
        title: name,
        subtitle: "PO 4471 · Printed RSC +1 more",
        accountCode: customer,
        status: "open",
        isOpen: true,
        date: "2026-03-02",
        dueOn: soonest,
      });
    }),
  );

  it.effect("finds a board PO by the number on its load tag, item code and all", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const supplier = yield* fixtures.supplier();
      const poNo = yield* number("purchase");
      yield* sql`INSERT INTO purchase_orders (po_no, type, category, supplier_code, currency_code)
                 VALUES (${poNo}, 'board', 'raw_material', ${supplier}, 'CAD')`;
      // Trello card 120: the supplier's PO reference is the PO number, a dash and the code.
      for (const query of [`${poNo}-Z1014A`, ` ${poNo} - z1014a `, String(poNo)]) {
        expect((yield* keys({ query, kinds: ["purchase_order"] }))[0]).toBe(
          `purchase_order ${poNo}`,
        );
      }
    }).pipe(rolledBack),
  );

  it.effect("puts an exact number, and its group, first", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const customer = yield* fixtures.customer();
      const code = word();
      // Customers and orders are listed above parts, until a part is what was typed.
      yield* fixtures.customer(undefined, { name: `Maker of ${code}` });
      const orderNo = yield* order(customer, { customerPo: code });
      const parts = yield* sql<{ id: number }>`
        INSERT INTO parts (part_no, kind, description)
        VALUES (${`X${code}`}, 'other', ''), (${code}, 'other', ''), (${`${code}-2`}, 'other', '')
        RETURNING id
      `.pipe(Effect.orDie);
      const [inside, exact, prefix] = parts.map((p) => `part ${p.id}`);

      const found = yield* keys({ query: code });
      // The part itself, then numbers that start with it, then the newest that mention it.
      expect(found.slice(0, 3)).toEqual([exact, prefix, inside]);
      expect(found[3]).toMatch(/^customer /);
      expect(found[4]).toBe(`order ${orderNo}`);
      // Short of the whole number, groups keep their usual order.
      const partial = yield* keys({ query: code.slice(0, 9) });
      expect(partial[0]).toMatch(/^customer /);
      expect(partial[1]).toBe(`order ${orderNo}`);
    }),
  );

  it.effect("lists open records before finished ones, then the newest", () =>
    Effect.gen(function* () {
      const customer = yield* fixtures.customer();
      const po = word();
      const made = [];
      for (const [status, orderDate] of [
        ["complete", "2026-05-01"],
        ["open", "2026-01-01"],
        ["open", "2026-02-01"],
        ["cancelled", "2026-06-01"],
        ["open", "2026-02-01"],
        ["complete", "2026-04-01"],
      ] as const) {
        made.push(`order ${yield* order(customer, { customerPo: po, status, orderDate })}`);
      }
      const [may, january, february, cancelled, laterFebruary] = made;
      // Five of the six, the order number settling a shared date.
      expect(yield* keys({ query: po })).toEqual([
        laterFebruary,
        february,
        january,
        cancelled,
        may,
      ]);
    }),
  );

  it.effect("finds a number of one or two digits only by itself", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rpc = yield* client;
      for (const query of ["7", "77"]) {
        yield* sql`
          INSERT INTO tooling (kind, number, condition) VALUES ('die', ${query}, 'good')
          ON CONFLICT DO NOTHING
        `.pipe(Effect.orDie);
        const customer = yield* fixtures.customer(undefined, { name: `Unit ${query} Packing` });
        const found = yield* rpc.globalSearch({ query });
        expect(found.hits.filter((h) => h.kind === "die").map((h) => h.number)).toContain(query);
        expect(found.hits.map((h) => h.key)).not.toContain(customer);
        // With another word it is looked for like any other.
        expect(yield* keys({ query: `${query} unit packing ${customer}` })).toEqual([
          `customer ${customer}`,
        ]);
      }
    }),
  );

  it.effect("finds a match older than the newest documents it reads first", () =>
    rolledBack(
      Effect.gen(function* () {
        const name = word();
        // Two live matches among the newest customers, three far behind them.
        const old = [];
        for (let i = 0; i < 3; i++) old.push(yield* inactiveCustomer(zz("C"), `Test ${name}`));
        yield* liveCustomers;
        const live = [
          yield* fixtures.customer(undefined, { name: `Test ${name}` }),
          yield* fixtures.customer(undefined, { name: `Test ${name}` }),
        ];
        const found = yield* keys({ query: name, kinds: ["customer"] });
        expect(found.slice(0, 2).sort()).toEqual(live.map((c) => `customer ${c}`).sort());
        expect(found.slice(2).sort()).toEqual(old.map((c) => `customer ${c}`).sort());
      }),
    ),
  );

  it.effect("looks for two letters only in the newest records, and as a whole code", () =>
    rolledBack(
      Effect.gen(function* () {
        const letters = "QJ";
        const exact = yield* inactiveCustomer(letters);
        const older = yield* inactiveCustomer(`${letters}${zz().slice(2, 8)}`);
        yield* liveCustomers;
        const newest = yield* fixtures.customer(`${letters}${zz().slice(2, 8)}`);
        const found = yield* keys({ query: letters.toLowerCase(), kinds: ["customer"] });
        // The code typed whole, wherever it is, then codes that start with it among the newest.
        expect(found.slice(0, 2)).toEqual([`customer ${exact}`, `customer ${newest}`]);
        expect(found).not.toContain(`customer ${older}`);
        // Three letters are looked up in every record.
        expect(yield* keys({ query: older.slice(0, 3), kinds: ["customer"] })).toContain(
          `customer ${older}`,
        );
      }),
    ),
  );

  it.effect("looks for a phone number's digits only where phone numbers are", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const customer = yield* fixtures.customer();
      const last = String(Math.floor(Math.random() * 1e7)).padStart(7, "0");
      const digits = `778${last}`;
      const phone = `778-${last.slice(0, 3)}-${last.slice(3)}`;
      const contacts = yield* sql<{ id: number }>`
        INSERT INTO contacts (customer_code, surname, mobile) VALUES (${customer}, 'Zzperson', ${phone})
        RETURNING id
      `.pipe(Effect.orDie);
      const orderNo = yield* order(customer, { customerPo: digits });
      const contact = `contact ${contacts[0]!.id}`;

      // Punctuated, it is a phone number, which orders don't hold.
      expect(yield* keys({ query: `(778) ${last.slice(0, 3)} ${last.slice(3)}` })).toEqual([
        contact,
      ]);
      // As bare digits, it is also a number anything may hold.
      expect(new Set(yield* keys({ query: digits }))).toEqual(
        new Set([contact, `order ${orderNo}`]),
      );
    }),
  );

  it.effect("finds a trip by its number and by who and what is on it", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const name = word();
      const customer = yield* fixtures.customer(undefined, { name });
      const { specVersionId } = yield* fixtures.spec(customer);
      const partId = yield* fixtures.finishedPart(specVersionId, customer);
      const orderNo = yield* order(customer);
      const lineId = yield* orderLine(orderNo, partId, "Carton");
      const tripNo = yield* number("trip");
      const truck = zz("K");
      yield* sql`INSERT INTO trucks (code, name, floor_spots, max_weight_lb)
                 VALUES (${truck}, 'ZZ Truck', 10, 1000)`;
      yield* sql`INSERT INTO trips (trip_no, trip_date, truck_code)
                 VALUES (${tripNo}, current_date, ${truck})`;
      yield* sql`INSERT INTO trip_order_lines (trip_no, seq, sales_order_line_id)
                 VALUES (${tripNo}, 1, ${lineId})`;
      for (const query of [`rt-${tripNo}`, String(tripNo), name, `${truck} ${orderNo}`]) {
        expect((yield* keys({ query, kinds: ["trip"] }))[0], query).toBe(`trip ${tripNo}`);
      }
    }).pipe(rolledBack),
  );

  it.effect("finds a quote by its letters and number, or the number alone", () =>
    Effect.gen(function* () {
      const customer = yield* fixtures.customer();
      const title = word();
      const { quoteNo, reference } = yield* quote(customer, title);
      const hit = `quote ${quoteNo}`;
      expect((yield* keys({ query: reference.toLowerCase() }))[0]).toBe(hit);
      expect((yield* keys({ query: String(quoteNo), kinds: ["quote"] }))[0]).toBe(hit);
      expect((yield* keys({ query: String(quoteNo).padStart(4, "0"), kinds: ["quote"] }))[0]).toBe(
        hit,
      );
      const rpc = yield* client;
      const { hits } = yield* rpc.globalSearch({ query: title });
      expect(hits).toMatchObject([{ number: reference, key: String(quoteNo), status: "draft" }]);
    }),
  );

  it.effect("takes a code ending in a digit and an X, then a number, as two words", () =>
    Effect.gen(function* () {
      const customer = yield* fixtures.customer(`${zz("C").slice(0, 8)}5X`);
      const orderNo = yield* order(customer);
      for (const query of [`${customer} ${orderNo}`, `${orderNo} ${customer}`]) {
        expect(yield* keys({ query, kinds: ["order"] }), query).toEqual([`order ${orderNo}`]);
      }
    }),
  );

  it.effect("finds an item by its number, one of its versions, or its OrderlineBOX number", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const customer = yield* fixtures.customer();
      const { specId, specNo } = yield* fixtures.spec(customer);
      const old = 1_000_000_000 + specId;
      yield* sql`UPDATE specs SET spec_no = ${old}, latest_version = 2 WHERE id = ${specId}`;
      yield* sql`INSERT INTO spec_versions (spec_id, version_no) VALUES (${specId}, 2)`;
      for (const query of [specNo, specNo.toLowerCase(), `${specNo}.1`, String(old)])
        expect((yield* keys({ query, kinds: ["spec"] }))[0], query).toBe(`spec ${specNo}`);
    }),
  );

  it.effect("finds sizes and phone numbers however they are written", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const customer = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customer);
      const code = customer.toLowerCase();
      // 21 3/8 x 38 x 2, in sixteenths.
      yield* sql`
        UPDATE spec_versions SET length_16ths = 342, width_16ths = 608, depth_16ths = 32
        WHERE id = ${spec.specVersionId}
      `.pipe(Effect.orDie);
      for (const size of [
        "21 3/8x38x2",
        "21-3/8x38",
        "21.375 x 38 x 2",
        '21 3/8" × 38"',
        // As screens show it.
        "21.375 × 38 × 2",
        "21.375 × 38 × 2 in",
        "21.375″ × 38″ × 2″",
      ]) {
        expect(yield* keys({ query: `${code} ${size}`, kinds: ["spec"] }), size).toEqual([
          `spec ${spec.specNo}`,
        ]);
      }
      expect(yield* keys({ query: `${code} 21x38x2`, kinds: ["spec"] })).toEqual([]);
      // A description holds a size one way only: in decimals, or in fractions if saved earlier.
      for (const written of ["14.25 × 12 × 9.5", "14 1/4 × 12 × 9 1/2"]) {
        const saved = yield* fixtures.customer(undefined, { name: `${word()} ${written} ID` });
        for (const size of ["14 1/4", "14-1/4 x 12", "14.25 × 12 × 9.5", "14.25x12x9 1/2", "9.5"]) {
          expect(yield* keys({ query: `${saved} ${size}` }), `${size} in ${written}`).toEqual([
            `customer ${saved}`,
          ]);
        }
        expect(yield* keys({ query: `${saved} 14.5x12` })).toEqual([]);
      }
      // The same goes for a size written in a description.
      const tray = yield* fixtures.customer(undefined, { name: `${word()} 24 x 355 mL tray` });
      for (const size of ["24 x 355", "24x355 ml", "24 × 355 mL tray", "355"]) {
        expect(yield* keys({ query: `${tray} ${size}` }), size).toEqual([`customer ${tray}`]);
      }

      const last = String(Math.floor(Math.random() * 1e7)).padStart(7, "0");
      const phone = `(604) ${last.slice(0, 3)}-${last.slice(3)}`;
      yield* sql`UPDATE customers SET phone = ${phone} WHERE code = ${customer}`.pipe(Effect.orDie);
      for (const typed of [phone, `604${last}`, `+1 604.${last.slice(0, 3)}.${last.slice(3)}`]) {
        expect(yield* keys({ query: typed, kinds: ["customer"] }), typed).toContain(
          `customer ${customer}`,
        );
      }
    }),
  );

  it.effect("finds an invoice for several orders by each one's number and PO", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const customer = yield* fixtures.customer();
      const [goodsPo, chargePo] = [word(), word()];
      const goods = yield* order(customer, { customerPo: goodsPo });
      const charge = yield* order(customer, { customerPo: chargePo });
      const invoiceNo = yield* number("invoice");
      // One line bills goods, the other only a charge, which no order line stands behind.
      yield* sql`
        WITH i AS (
          INSERT INTO invoices (invoice_no, type, customer_code, currency_code)
          VALUES (${invoiceNo}, 'invoice', ${customer}, 'CAD') RETURNING id
        )
        INSERT INTO invoice_lines (invoice_id, line_no, description, quantity, price,
                                   price_unit_code, goods_value, sales_order_no, customer_po)
        SELECT i.id, l.* FROM i, (VALUES
          (1, 'Carton', 5, 1, 'EAC', 5, ${goods}::int, ${goodsPo}),
          (2, 'Plates', 1, 9, 'EAC', 9, ${charge}::int, ${chargePo})) l
      `.pipe(Effect.orDie);
      const invoices = (query: string) => keys({ query, kinds: ["invoice"] });
      for (const query of [goodsPo, chargePo, `${customer} ${goods}`, `${customer} ${charge}`]) {
        expect(yield* invoices(query), query).toEqual([`invoice ${invoiceNo}`]);
      }
    }),
  );

  it.effect("finds a supplier's invoice by its number, our reference and the PO it bills", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rpc = yield* client;
      const supplier = yield* fixtures.supplier();
      const [invoiceNo, internalRef] = [zz("INV"), zz("REF")];
      const poNo = yield* number("purchase");
      const grnNo = yield* number("grn");
      yield* Effect.all([
        sql`INSERT INTO purchase_orders (po_no, type, category, supplier_code, currency_code)
            VALUES (${poNo}, 'sundry', 'sundries', ${supplier}, 'CAD')`,
        sql`INSERT INTO purchase_order_lines (po_no, line_no, description, quantity, unit_code, price)
            VALUES (${poNo}, 1, 'Tape', 5, 'EAC', 1)`,
        sql`INSERT INTO goods_receipts (grn_no, po_no) VALUES (${grnNo}, ${poNo})`,
        sql`INSERT INTO goods_receipt_lines (grn_no, po_line_id, quantity)
            SELECT ${grnNo}, id, 5 FROM purchase_order_lines WHERE po_no = ${poNo}`,
        sql`INSERT INTO purchase_invoices (supplier_code, invoice_no, internal_ref, invoice_date,
                                           currency_code)
            VALUES (${supplier}, ${invoiceNo}, ${internalRef}, current_date, 'CAD')`,
        sql`INSERT INTO purchase_invoice_lines (invoice_id, grn_line_id, quantity, value)
            SELECT pi.id, gl.id, 5, 5 FROM purchase_invoices pi, goods_receipt_lines gl
            WHERE pi.supplier_code = ${supplier} AND gl.grn_no = ${grnNo}`,
      ]).pipe(Effect.orDie);
      const found = (query: string) => rpc.globalSearch({ query, kinds: ["supplier_invoice"] });
      for (const query of [invoiceNo, internalRef, `${supplier} ${poNo}`]) {
        expect((yield* found(query)).hits, query).toMatchObject([
          { number: invoiceNo, accountCode: supplier, status: "entered", isOpen: true },
        ]);
      }
      // Its screen shows costs, which sales can't see.
      expect((yield* found(invoiceNo).pipe(asRoles(["sales"]))).hits).toEqual([]);
    }),
  );

  it.effect("leaves out kinds the caller may not open", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const shared = word();
      const customer = yield* fixtures.customer(undefined, { name: `Test ${shared}` });
      yield* order(customer);
      const supplier = yield* fixtures.supplier();
      yield* sql`UPDATE suppliers SET name = ${`Test ${shared}`} WHERE code = ${supplier}`.pipe(
        Effect.orDie,
      );
      const { specVersionId } = yield* fixtures.spec(customer);
      yield* fixtures.finishedPart(specVersionId, customer);

      const kindsFor = (query: string, role?: "shopfloor") =>
        rpc.globalSearch({ query }).pipe(
          role === undefined ? (call) => call : asRoles([role]),
          Effect.map(({ hits }) => hits.map((h) => h.kind)),
        );
      expect(yield* kindsFor(shared)).toEqual(["customer", "order", "spec", "supplier", "part"]);
      // The shop floor has no customers, suppliers or purchase orders.
      expect(yield* kindsFor(shared, "shopfloor")).toEqual(["order", "spec", "part"]);
      // Nor does a typing mistake show it their names.
      const typo = `${shared.slice(0, 8)}${shared[8] === "q" ? "k" : "q"}`;
      expect(yield* kindsFor(typo, "shopfloor")).toEqual([]);
    }),
  );

  it.effect("takes % and _ and \\ as typed", () =>
    Effect.gen(function* () {
      const a = word();
      const b = word();
      const customer = yield* fixtures.customer(undefined, { name: `${a} 50%_off\\${b}` });
      yield* fixtures.customer(undefined, { name: `${a} 50 off ${b}` });
      for (const query of [`${a} 50%`, `${a} %_o`, `${a} off\\`, `${a} \\${b}`]) {
        expect(yield* keys({ query }), query).toEqual([`customer ${customer}`]);
      }
      // As a wildcard this would match both names; as typed it only resembles them.
      const rpc = yield* client;
      expect((yield* rpc.globalSearch({ query: `${a}%${b}` })).approximate).toBe(true);
    }),
  );

  it.effect("offers accounts with a similar name when nothing matches", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rpc = yield* client;
      const name = word();
      const customer = yield* fixtures.customer(undefined, { name: `${name} Packaging` });
      // Two letters swapped in the middle.
      const typo = `${name.slice(0, 6)}${name[7]}${name[6]}${name.slice(8)}`;
      const query = typo === name ? `${name}q` : typo;
      const found = yield* rpc.globalSearch({ query });
      expect(found.approximate).toBe(true);
      expect(found.hits.map((h) => h.key)).toContain(customer);
      expect(new Set(found.hits.map((h) => h.kind))).not.toContain("order");
      // Suppliers too.
      const supplier = yield* fixtures.supplier();
      yield* sql`UPDATE suppliers SET name = ${`${name} Mills`} WHERE code = ${supplier}`.pipe(
        Effect.orDie,
      );
      const suppliers = yield* rpc.globalSearch({ query, kinds: ["supplier"] });
      // Closest first: another test's random name can be a little like it too.
      expect(suppliers.approximate).toBe(true);
      expect(suppliers.hits[0]?.key).toBe(supplier);

      // The words must be like a name, and the kinds asked for must include accounts.
      const nothing = { hits: [], approximate: false };
      expect(yield* rpc.globalSearch({ query: "qqqqjjjjxxxx" })).toEqual(nothing);
      expect(yield* rpc.globalSearch({ query, kinds: ["order"] })).toEqual(nothing);
    }),
  );

  it.effect("follows a customer's new name and code to everything that shows them", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rpc = yield* client;
      const before = word();
      const after = word();
      const code = yield* fixtures.customer(undefined, { name: `Test ${before}` });
      const { specNo, specVersionId } = yield* fixtures.spec(code);
      const partId = yield* fixtures.finishedPart(specVersionId, code);
      const orderNo = yield* order(code);
      const woNo = yield* job(yield* orderLine(orderNo, partId, "Carton"), partId);
      const { quoteNo } = yield* quote(code, "Tray");
      const contacts = yield* sql<{ id: number }>`
        INSERT INTO contacts (customer_code, surname) VALUES (${code}, 'Zzperson') RETURNING id
      `.pipe(Effect.orDie);
      const records = [
        `order ${orderNo}`,
        `job ${woNo}`,
        `quote ${quoteNo}`,
        `spec ${specNo}`,
        `part ${partId}`,
        `contact ${contacts[0]!.id}`,
      ];
      expect(yield* keys({ query: before })).toEqual([`customer ${code}`, ...records]);

      yield* sql`UPDATE customers SET name = ${`Test ${after}`} WHERE code = ${code}`.pipe(
        Effect.orDie,
      );
      expect(yield* keys({ query: after })).toEqual([`customer ${code}`, ...records]);
      // Nothing has the old name any more; names like it may still be offered.
      const old = yield* rpc.globalSearch({ query: before, kinds: ["order", "job", "customer"] });
      expect(old.approximate || old.hits.length === 0).toBe(true);

      const newCode = zz("N");
      yield* sql`UPDATE customers SET code = ${newCode} WHERE code = ${code}`.pipe(Effect.orDie);
      const { hits } = yield* rpc.globalSearch({ query: newCode });
      expect(hits.map((h) => `${h.kind} ${h.key}`)).toEqual([`customer ${newCode}`, ...records]);
      expect(new Set(hits.map((h) => h.accountCode))).toEqual(new Set([newCode]));
      expect(yield* keys({ query: code, kinds: ["customer", "order", "spec"] })).toEqual([]);
    }),
  );

  it.effect("finds a quote by what the customer calls the item, and shows it", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rpc = yield* client;
      const customer = yield* fixtures.customer();
      const { quoteNo } = yield* quote(customer, "ZZ shipper");
      const ref = word();
      expect(yield* keys({ query: ref, kinds: ["quote"] })).toEqual([]);
      yield* sql`UPDATE quotes SET your_ref = ${ref} WHERE quote_no = ${quoteNo}`.pipe(
        Effect.orDie,
      );
      const { hits } = yield* rpc.globalSearch({ query: ref, kinds: ["quote"] });
      expect(hits.map((h) => `${h.kind} ${h.key}`)).toEqual([`quote ${quoteNo}`]);
      expect(hits[0]!.subtitle).toContain(ref);
    }).pipe(rolledBack),
  );

  it.effect("follows lines and contacts as they are added, changed and deleted", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const customer = yield* fixtures.customer();
      const { specVersionId } = yield* fixtures.spec(customer);
      const partId = yield* fixtures.finishedPart(specVersionId, customer);
      const orderNo = yield* order(customer);
      const found = [`order ${orderNo}`];
      const [goods, changed, reference, surname, email] = [word(), word(), word(), word(), word()];

      const lineId = yield* orderLine(orderNo, partId, `Box ${goods}`);
      expect(yield* keys({ query: goods })).toEqual(found);
      yield* sql`UPDATE sales_order_lines SET description = ${changed} WHERE id = ${lineId}`.pipe(
        Effect.orDie,
      );
      expect(yield* keys({ query: changed })).toEqual(found);
      expect(yield* keys({ query: goods, kinds: ["order"] })).toEqual([]);
      // The customer's reference is the spec's, so it changes there.
      yield* sql`
        UPDATE spec_versions SET customer_ref = ${reference} WHERE id = ${specVersionId}
      `.pipe(Effect.orDie);
      expect(yield* keys({ query: reference, kinds: ["order"] })).toEqual(found);
      yield* sql`DELETE FROM sales_order_lines WHERE id = ${lineId}`.pipe(Effect.orDie);
      expect(yield* keys({ query: changed, kinds: ["order"] })).toEqual([]);

      const contacts = yield* sql<{ id: number }>`
        INSERT INTO contacts (customer_code, surname) VALUES (${customer}, ${surname}) RETURNING id
      `.pipe(Effect.orDie);
      const { id } = contacts[0]!;
      expect(yield* keys({ query: surname })).toEqual([`contact ${id}`]);
      yield* sql`UPDATE contacts SET email = ${`${email}@example.com`} WHERE id = ${id}`.pipe(
        Effect.orDie,
      );
      expect(yield* keys({ query: email })).toEqual([`contact ${id}`]);
      yield* sql`DELETE FROM contacts WHERE id = ${id}`.pipe(Effect.orDie);
      expect(yield* keys({ query: surname, kinds: ["contact"] })).toEqual([]);
    }),
  );

  it.effect("keeps both changes when two people change one order at once", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const customer = yield* fixtures.customer();
      const { specVersionId } = yield* fixtures.spec(customer);
      const partId = yield* fixtures.finishedPart(specVersionId, customer);
      const orderNo = yield* order(customer);
      const words = Array.from({ length: 8 }, word);
      yield* Effect.all(
        words.map((w, i) =>
          sql.withTransaction(
            orderLine(orderNo, partId, w, { lineNo: i + 1 }).pipe(
              Effect.andThen(sql`SELECT pg_sleep(0.02)`),
            ),
          ),
        ),
        { concurrency: "unbounded" },
      ).pipe(Effect.orDie);
      expect(yield* keys({ query: words.join(" ") })).toEqual([`order ${orderNo}`]);
    }),
  );

  it.effect(
    "keeps every document as its definition says, through a spread of changes",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const [customer, other] = [yield* fixtures.customer(), yield* fixtures.customer()];
        const supplier = yield* fixtures.supplier();
        const { specId, specVersionId } = yield* fixtures.spec(customer);
        const partId = yield* fixtures.finishedPart(specVersionId, customer);
        const orderNo = yield* order(customer, { customerPo: "ZZ-1" });
        const lineId = yield* orderLine(orderNo, partId, "Carton");
        const woNo = yield* job(lineId, partId);
        yield* quote(customer, "Tray");
        const despatchNo = yield* number("bol");
        const poNo = yield* number("purchase");
        const grnNo = yield* number("grn");
        const [tripNo, collectionNo] = [yield* number("trip"), yield* number("trip")];
        const [truck, driver] = [zz("K"), zz("V")];
        const die = zz("D");
        const newCode = zz("N");
        const newSupplier = zz("T");

        const setUp = [
          sql`INSERT INTO despatch_notes (despatch_no, customer_code) VALUES (${despatchNo}, ${customer})`,
          sql`INSERT INTO despatch_lines (despatch_no, sales_order_line_id, part_id, quantity)
            VALUES (${despatchNo}, ${lineId}, ${partId}, 5)`,
          sql`INSERT INTO invoices (invoice_no, type, customer_code, despatch_no, currency_code)
            VALUES (${despatchNo}, 'invoice', ${customer}, ${despatchNo}, 'CAD')`,
          sql`INSERT INTO invoice_lines (invoice_id, line_no, sales_order_line_id, description,
                                       quantity, price, price_unit_code, goods_value)
            SELECT id, 1, ${lineId}, 'Carton', 5, 1, 'EAC', 5 FROM invoices
            WHERE invoice_no = ${despatchNo}`,
          sql`INSERT INTO purchase_orders (po_no, type, category, supplier_code, currency_code)
            VALUES (${poNo}, 'sundry', 'sundries', ${supplier}, 'CAD')`,
          sql`INSERT INTO purchase_order_lines (po_no, line_no, description, quantity, unit_code, price)
            VALUES (${poNo}, 1, 'Tape', 5, 'EAC', 1), (${poNo}, 2, 'Glue', 5, 'EAC', 1)`,
          sql`INSERT INTO goods_receipts (grn_no, po_no) VALUES (${grnNo}, ${poNo})`,
          sql`INSERT INTO goods_receipt_lines (grn_no, po_line_id, quantity)
            SELECT ${grnNo}, id, 5 FROM purchase_order_lines WHERE po_no = ${poNo} AND line_no = 2`,
          sql`INSERT INTO purchase_invoices (supplier_code, invoice_no, invoice_date, currency_code)
            VALUES (${supplier}, 'ZZINV-1', current_date, 'CAD')`,
          sql`INSERT INTO purchase_invoice_lines (invoice_id, grn_line_id, quantity, value)
            SELECT pi.id, gl.id, 5, 5 FROM purchase_invoices pi, goods_receipt_lines gl
            WHERE pi.supplier_code = ${supplier} AND gl.grn_no = ${grnNo}`,
          sql`INSERT INTO contacts (customer_code, surname) VALUES (${customer}, 'Zzperson')`,
          sql`INSERT INTO supplier_contacts (supplier_code, surname) VALUES (${supplier}, 'Zzperson')`,
          sql`INSERT INTO tooling (kind, number, condition) VALUES ('die', ${die}, 'good')`,
          sql`INSERT INTO trucks (code, name, floor_spots, max_weight_lb)
            VALUES (${truck}, 'ZZ Truck', 10, 1000)`,
          sql`INSERT INTO drivers (code, name) VALUES (${driver}, 'ZZ Driver')`,
          sql`INSERT INTO trips (trip_no, trip_date, truck_code, driver_code, kind)
            VALUES (${tripNo}, current_date, ${truck}, ${driver}, 'delivery'),
                   (${collectionNo}, current_date, ${truck}, NULL, 'collection')`,
          sql`INSERT INTO trip_stops (trip_no, seq, despatch_no) VALUES (${tripNo}, 1, ${despatchNo})`,
          sql`INSERT INTO trip_order_lines (trip_no, seq, sales_order_line_id)
            VALUES (${tripNo}, 2, ${lineId})`,
          sql`INSERT INTO trip_pickups (trip_no, seq, supplier_code) VALUES (${tripNo}, 3, ${supplier})`,
          sql`INSERT INTO trip_collections (trip_no, seq, purchase_order_line_id)
            SELECT ${collectionNo}, 1, id FROM purchase_order_lines
            WHERE po_no = ${poNo} AND line_no = 2`,
          sql`INSERT INTO customer_returns (despatch_no, customer_code, reason)
            VALUES (${despatchNo}, ${customer}, 'damaged')`,
          sql`INSERT INTO customer_return_lines (return_id, despatch_line_id, sales_order_line_id,
                                               part_id, quantity, disposition)
            SELECT r.id, dl.id, dl.sales_order_line_id, dl.part_id, 1, 'scrap'
            FROM customer_returns r JOIN despatch_lines dl ON dl.despatch_no = r.despatch_no
            WHERE r.customer_code = ${customer}`,
          sql`INSERT INTO supplier_returns (grn_line_id, quantity)
            SELECT id, 1 FROM goods_receipt_lines WHERE grn_no = ${grnNo}`,
          sql`INSERT INTO spec_samples (spec_id, sample_no, version_no, requested_on)
            VALUES (${specId}, 1, 1, current_date)`,
          sql`INSERT INTO status_links (token_hash, token_hint, customer_code, allow_requests)
            VALUES (md5(${customer}) || md5(${customer} || 'x'), 'zzzz', ${customer}, true)`,
          sql`INSERT INTO portal_requests (kind, customer_code, status_link_id, contact_name,
                                         spec_id, quantity, wanted_on, customer_po)
            SELECT 'order', ${customer}, id, 'Zzperson', ${specId}, 5, current_date, 'ZZ-9'
            FROM status_links WHERE customer_code = ${customer}`,
          sql`INSERT INTO quote_requests (customer_code, title) VALUES (${customer}, 'Tray')`,
          sql`INSERT INTO supplier_requests (supplier_code, description) VALUES (${supplier}, 'Lid')`,
          sql`INSERT INTO supplier_request_items (request_no, seq, spec_id, description)
            SELECT request_no, n, ${specId}, 'Lid ' || n
            FROM supplier_requests, generate_series(1, 2) n WHERE supplier_code = ${supplier}`,
          sql`INSERT INTO complaints (customer_code, order_no, reason_code, raised_on)
            VALUES (${customer}, ${orderNo}, 'LATE', current_date)`,
        ];
        // Each reaches documents beyond the row it changes, or takes one away.
        const changes = [
          sql`UPDATE sales_orders SET customer_po = 'ZZ-2', status = 'complete' WHERE order_no = ${orderNo}`,
          sql`UPDATE sales_order_lines SET customer_po = 'ZZ-3', description = 'Lid' WHERE id = ${lineId}`,
          sql`INSERT INTO spec_versions (spec_id, version_no, description, length_16ths, customer_ref)
            VALUES (${specId}, 2, 'Second', 100, 'ZZ-REF')`,
          sql`UPDATE specs SET latest_version = 2 WHERE id = ${specId}`,
          sql`UPDATE spec_versions SET alt_ref = 'ZZ-ALT', description = 'First again'
            WHERE id = ${specVersionId}`,
          sql`UPDATE parts SET part_no = part_no || '-Z', description = 'Part again' WHERE id = ${partId}`,
          sql`UPDATE works_orders SET status = 'complete', due_on = due_on + 3 WHERE wo_no = ${woNo}`,
          sql`UPDATE quotes SET status = 'won', item_no = 'ZZU' || quote_no WHERE customer_code = ${customer}`,
          sql`UPDATE quotes SET your_ref = 'ZZ-BOX32' WHERE customer_code = ${customer}`,
          sql`UPDATE invoice_lines SET sales_order_no = ${orderNo}, customer_po = 'ZZ-4'
            WHERE sales_order_line_id = ${lineId}`,
          sql`UPDATE invoices SET status = 'posted' WHERE invoice_no = ${despatchNo}`,
          sql`UPDATE despatch_notes SET haulier = 'ZZ Freight' WHERE despatch_no = ${despatchNo}`,
          sql`UPDATE goods_receipts SET cancelled_at = now() WHERE grn_no = ${grnNo}`,
          sql`DELETE FROM purchase_order_lines WHERE po_no = ${poNo} AND line_no = 1`,
          sql`UPDATE purchase_invoices SET status = 'posted', internal_ref = 'ZZREF'
            WHERE supplier_code = ${supplier}`,
          sql`UPDATE trucks SET name = 'ZZ Van' WHERE code = ${truck}`,
          sql`UPDATE drivers SET name = 'ZZ Relief' WHERE code = ${driver}`,
          sql`UPDATE trips SET status = 'dispatched', trip_date = trip_date + 1 WHERE trip_no = ${tripNo}`,
          sql`UPDATE specs SET item_no = item_no || 'Z' WHERE id = ${specId}`,
          sql`UPDATE spec_samples SET status = 'approved' WHERE spec_id = ${specId}`,
          sql`UPDATE portal_requests SET status = 'declined', decided_at = now()
            WHERE customer_code = ${customer}`,
          sql`UPDATE quote_requests SET title = 'Lid', closed_at = now()
            WHERE customer_code = ${customer}`,
          sql`UPDATE supplier_requests SET sent_at = now(), sent_method = 'phone'
            WHERE supplier_code = ${supplier}`,
          sql`UPDATE supplier_requests SET cancelled_at = now() WHERE supplier_code = ${supplier}`,
          sql`UPDATE complaints SET status = 'closed', closed_at = now(), reason_code = 'SIZE'
            WHERE customer_code = ${customer}`,
          sql`UPDATE customer_returns SET cancelled_at = now() WHERE customer_code = ${customer}`,
          sql`UPDATE customers SET name = 'Test Renamed', inactive = true WHERE code = ${customer}`,
          sql`UPDATE customers SET code = ${newCode}, name = 'Test Moved' WHERE code = ${customer}`,
          sql`UPDATE suppliers SET code = ${newSupplier}, name = 'Test Mill' WHERE code = ${supplier}`,
          sql`DELETE FROM purchase_invoice_lines WHERE invoice_id IN (
              SELECT id FROM purchase_invoices WHERE supplier_code = ${newSupplier})`,
          sql`UPDATE sales_orders SET customer_code = ${other} WHERE order_no = ${orderNo}`,
          sql`UPDATE despatch_notes SET customer_code = ${other} WHERE despatch_no = ${despatchNo}`,
          sql`DELETE FROM trip_order_lines WHERE trip_no = ${tripNo}`,
          sql`DELETE FROM trip_stops WHERE trip_no = ${tripNo}`,
          sql`UPDATE tooling SET condition = 'retired', retired_on = current_date
            WHERE number = ${die}`,
          sql`DELETE FROM supplier_contacts WHERE supplier_code = ${newSupplier}`,
          sql`DELETE FROM invoice_lines WHERE sales_order_line_id = ${lineId}`,
          sql`DELETE FROM quotes WHERE customer_code = ${newCode}`,
          sql`DELETE FROM supplier_request_items WHERE seq = 2 AND spec_id = ${specId}`,
          sql`DELETE FROM trips WHERE trip_no = ${tripNo}`,
        ];

        const columns = sql.literal(
          "kind, key, number, title, subtitle, account_code, status, is_open, doc_date, seq, number_alt, haystack",
        );
        // Dies and plates share the tooling register's definition, and both kinds of trip one. A
        // pallet has no document: it is found by its number alone.
        const shared: ReadonlyArray<SearchKind> = ["die", "plate", "collection_trip", "pallet"];
        const views = [...SEARCH_KINDS.filter((k) => !shared.includes(k)), "tooling"];
        const accounts = [customer, other, supplier, newCode, newSupplier];
        const mine = sql`(${sql.in("account_code", accounts)} 
        OR ${sql.in("number", [die, `RT-${tripNo}`, `RT-${collectionNo}`])})`;
        const definition = sql.join(
          " UNION ALL ",
          false,
        )(views.map((v) => sql`SELECT ${columns} FROM ${sql(`search_${v}_docs`)} WHERE ${mine}`));
        const drift = sql<{ kind: SearchKind; key: string }>`
        WITH stored AS (SELECT ${columns} FROM search_documents WHERE ${mine}),
             defined AS (${definition})
        (SELECT * FROM defined EXCEPT SELECT * FROM stored)
        UNION ALL
        (SELECT * FROM stored EXCEPT SELECT * FROM defined)
      `;
        for (const statement of [...setUp, ...changes]) {
          yield* statement.pipe(Effect.orDie);
          expect(yield* drift.pipe(Effect.orDie), statement.compile()[0]).toEqual([]);
        }
        const kinds = yield* sql<{ kind: string }>`
        SELECT DISTINCT kind FROM search_documents WHERE ${mine}
      `.pipe(Effect.orDie);
        // The quote, the supplier's contact, the plate and the trip are gone or never were.
        const gone: ReadonlyArray<SearchKind> = [
          "quote",
          "supplier_contact",
          "plate",
          "trip",
          "pallet",
        ];
        expect(kinds.map((k) => k.kind).sort()).toEqual(
          SEARCH_KINDS.filter((k) => !gone.includes(k)).sort(),
        );
      }),
    // A statement at a time over every kind's definition.
    30_000,
  );
});
