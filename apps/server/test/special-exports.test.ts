import { expect, layer } from "@effect/vitest";
import { SpecialExportRpcs, type SpecStatus, StaffUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { SpecialExportHandlers } from "../src/special-exports/handlers.ts";
import { as, asRoles, fixtures, testLayer, testUser, zz } from "./support.ts";

/** RFC 4180 CSV back into rows of fields (quoted fields may hold commas, quotes, CRLF). */
const parseCsv = (text: string): Array<Array<string>> => {
  const rows: Array<Array<string>> = [];
  let row: Array<string> = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" && text[i + 1] === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
    } else field += ch;
  }
  return rows;
};

/** The file's header and its data rows as objects keyed by header. */
const table = (csv: string) => {
  const [header, ...rows] = parseCsv(csv);
  return {
    header: header!,
    rows: rows.map((r) => Object.fromEntries(header!.map((h, i) => [h, r[i] ?? ""]))),
  };
};

const contact = (
  customerCode: string,
  fields: { surname: string; email?: string; excludeFromMailshots?: boolean; notes?: string },
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO contacts (customer_code, surname, forename, email, exclude_from_mailshots, notes)
      VALUES (${customerCode}, ${fields.surname}, 'Zed', ${fields.email ?? ""},
              ${fields.excludeFromMailshots ?? false}, ${fields.notes ?? ""})
    `.pipe(Effect.orDie);
  });

/** Someone who can open the customer list but not see contact details (no such role ships). */
const salesWithoutContacts = new StaffUser({
  id: testUser.id,
  email: testUser.email,
  name: testUser.name,
  roles: [],
  permissions: ["sales.view"],
});

layer(testLayer(SpecialExportHandlers))("Special Routines exports", (it) => {
  it.effect("exports items one row per quantity break, prices only for prices.view", () =>
    Effect.gen(function* () {
      const exports = yield* RpcTest.makeClient(SpecialExportRpcs);
      const customer = yield* fixtures.customer(zz("X"), { name: "ZZ Société, Ltée" });
      const { specNo } = yield* fixtures.spec(customer);

      const file = yield* exports.exportSpecifications({ customerCode: customer });
      expect(file.filename).toMatch(/^specifications-\d{4}-\d{2}-\d{2}\.csv$/);
      expect(file.rows).toBe(2);
      // The comma in the name is quoted.
      expect(file.csv).toContain('"ZZ Société, Ltée"');
      const { rows } = table(file.csv);
      expect(rows.map((r) => [r.Item, r.Quantity, r["Price each"]])).toEqual([
        [specNo, "500", "2"],
        [specNo, "1000", "1.5"],
      ]);
      expect(rows[0]!["Length (in)"]).toBe("12");
      expect(rows[0]!["Width (in)"]).toBe("10");
      expect(rows[0]!.Status).toBe("Approved");
      // No grade weight: no unit weight.
      expect(rows[0]!["Unit weight (lb)"]).toBe("");

      const dead = yield* exports.exportSpecifications({
        customerCode: customer,
        status: "dead" as SpecStatus,
      });
      expect(dead.rows).toBe(0);
      expect(parseCsv(dead.csv)).toHaveLength(1);

      // The shop floor sees items but not prices; a driver can't open items at all.
      const floor = yield* exports
        .exportSpecifications({ customerCode: customer })
        .pipe(asRoles(["shopfloor"]));
      expect(table(floor.csv).rows.map((r) => r["Price each"])).toEqual(["", ""]);
      const refused = yield* exports
        .exportSpecifications({ customerCode: customer })
        .pipe(asRoles(["driver"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "estimating.view" });
    }),
  );

  it.effect("dates an item made in the evening on that day, by the plant's clock", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const exports = yield* RpcTest.makeClient(SpecialExportRpcs);
      const customer = yield* fixtures.customer(zz("X"));
      const { specId, specVersionId } = yield* fixtures.spec(customer);
      // 5 pm on December 24 in Vancouver, already the 25th in UTC.
      const at = "2026-12-25T01:00:00Z";
      yield* sql`UPDATE specs SET created_at = ${at}::timestamptz WHERE id = ${specId}`;
      yield* sql`UPDATE spec_versions SET created_at = ${at}::timestamptz
                 WHERE id = ${specVersionId}`;
      const { csv } = yield* exports.exportSpecifications({ customerCode: customer });
      expect(table(csv).rows.map((r) => r.Created)).toEqual(["2026-12-24", "2026-12-24"]);
    }),
  );

  it.effect("works out a unit weight from the grade's weight and the blanks", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const exports = yield* RpcTest.makeClient(SpecialExportRpcs);
      const customer = yield* fixtures.customer(zz("X"));
      const { specVersionId } = yield* fixtures.spec(customer);
      const supplierCode = yield* fixtures.supplier();
      const [material] = yield* sql<{ id: number }>`
        INSERT INTO materials (grade, description, lbs_per_msf)
        VALUES (${zz("G")}, 'ZZ grade', 100) RETURNING id
      `;
      const supplierMaterialId = yield* fixtures.supplies(supplierCode, material!.id);
      yield* sql`
        UPDATE spec_versions SET supplier_material_id = ${supplierMaterialId}
        WHERE id = ${specVersionId}
      `;
      // 18 5/16" x 46" is 5.85 ft²: at 100 lb per 1,000 ft², 0.585 lb.
      const weight = () =>
        exports
          .exportSpecifications({ customerCode: customer })
          .pipe(Effect.map((f) => table(f.csv).rows[0]!["Unit weight (lb)"]));
      expect(yield* weight()).toBe("0.585");
      // A second component's blank adds its board: 12" x 12" is 1 ft², 0.1 lb.
      yield* sql`
        UPDATE spec_versions SET blank2_width_16ths = 192, blank2_length_16ths = 192
        WHERE id = ${specVersionId}
      `;
      expect(yield* weight()).toBe("0.685");
    }),
  );

  it.effect("exports customer contacts, email addresses only, or accounts without contacts", () =>
    Effect.gen(function* () {
      const exports = yield* RpcTest.makeClient(SpecialExportRpcs);
      const withContacts = yield* fixtures.customer(zz("X"), { name: "ZZ Contacts Ltd" });
      const without = yield* fixtures.customer(zz("X"), { name: "ZZ Nobody Ltd" });
      yield* contact(withContacts, {
        surname: "Émile",
        email: "zz-emile@example.com",
        notes: 'Says "call first"\nmornings',
      });
      yield* contact(withContacts, { surname: "Nomail" });

      const all = yield* exports.exportCustomerContacts({});
      expect(all.filename).toMatch(/^customer-contacts-/);
      const mine = table(all.csv).rows.filter((r) => r["Account code"] === withContacts);
      expect(mine.map((r) => r.Surname)).toEqual(["Émile", "Nomail"]);
      // A note with quotes and a line break survives the round trip.
      expect(mine[0]!.Notes).toBe('Says "call first"\nmornings');
      expect(mine[0]!.Type).toBe("Customer");
      expect(table(all.csv).rows.some((r) => r["Account code"] === without)).toBe(false);

      const emails = yield* exports.exportCustomerContacts({ emailOnly: true });
      const emailTable = table(emails.csv);
      expect(emailTable.header).toEqual([
        "Account code",
        "Account",
        "Forename",
        "Surname",
        "Email",
      ]);
      expect(
        emailTable.rows.filter((r) => r["Account code"] === withContacts).map((r) => r.Email),
      ).toEqual(["zz-emile@example.com"]);

      const bare = yield* exports.exportCustomerContacts({ withoutContactsOnly: true });
      const bareRows = table(bare.csv).rows;
      expect(bareRows.find((r) => r["Account code"] === without)?.Account).toBe("ZZ Nobody Ltd");
      expect(bareRows.some((r) => r["Account code"] === withContacts)).toBe(false);
      expect(table(bare.csv).header).not.toContain("Surname");

      // Contact details need contacts.view as well as the customer list.
      const refused = yield* exports
        .exportCustomerContacts({})
        .pipe(as(salesWithoutContacts), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "contacts.view" });
      const floor = yield* exports
        .exportCustomerContacts({})
        .pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(floor).toMatchObject({ _tag: "Forbidden", permission: "sales.view" });
    }),
  );

  it.effect("exports marketing contacts by account type, sector and lapsed accounts", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const exports = yield* RpcTest.makeClient(SpecialExportRpcs);
      const sector = yield* fixtures.referenceCode("sector", zz("SE"));
      const lapsed = yield* fixtures.referenceCode("lapsed_reason", zz("LR"));
      const prospect = yield* fixtures.customer(zz("X"), { name: "ZZ Prospect" });
      const customer = yield* fixtures.customer(zz("X"), { name: "ZZ Customer" });
      const gone = yield* fixtures.customer(zz("X"), { name: "ZZ Lapsed" });
      yield* sql`UPDATE customers SET account_type = 'prospect', sector_code = ${sector}
                 WHERE code = ${prospect}`.pipe(Effect.orDie);
      yield* sql`UPDATE customers SET sector_code = ${sector} WHERE code = ${customer}`.pipe(
        Effect.orDie,
      );
      yield* sql`UPDATE customers SET sector_code = ${sector}, lapsed_reason_code = ${lapsed},
                 inactive = true WHERE code = ${gone}`.pipe(Effect.orDie);
      yield* contact(prospect, { surname: "Mailme", email: "zz-p@example.com" });
      yield* contact(prospect, { surname: "Optedout", excludeFromMailshots: true });
      yield* contact(customer, { surname: "Buyer" });
      yield* contact(gone, { surname: "Former" });

      const surnames = (csv: string) =>
        table(csv)
          .rows.filter((r) => r.Sector === sector)
          .map((r) => r.Surname)
          .sort();

      const both = yield* exports.exportMarketingContacts({ sectorCode: sector });
      expect(both.filename).toMatch(/^marketing-contacts-/);
      // Opted out of mailshots: left out. Lapsed and inactive: only when asked for.
      expect(surnames(both.csv)).toEqual(["Buyer", "Mailme"]);
      const prospects = yield* exports.exportMarketingContacts({
        sectorCode: sector,
        accountType: "prospect",
      });
      expect(surnames(prospects.csv)).toEqual(["Mailme"]);
      const lapsedOnly = yield* exports.exportMarketingContacts({
        sectorCode: sector,
        lapsedOnly: true,
      });
      expect(surnames(lapsedOnly.csv)).toEqual(["Former"]);

      // No further contact: the whole account is left out.
      yield* sql`UPDATE customers SET no_further_contact = true WHERE code = ${customer}`.pipe(
        Effect.orDie,
      );
      const after = yield* exports.exportMarketingContacts({ sectorCode: sector });
      expect(surnames(after.csv)).toEqual(["Mailme"]);

      const refused = yield* exports
        .exportMarketingContacts({})
        .pipe(as(salesWithoutContacts), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "contacts.view" });
    }),
  );

  it.effect("exports supplier contacts, keeping leading zeros for Excel", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const exports = yield* RpcTest.makeClient(SpecialExportRpcs);
      const supplier = yield* fixtures.supplier();
      yield* sql`
        INSERT INTO supplier_contacts (supplier_code, surname, forename, contact_code, is_main, email)
        VALUES (${supplier}, 'Seller', 'Zoë', '007', true, 'zz-s@example.com'),
               (${supplier}, 'Backup', '', '', false, '')
      `.pipe(Effect.orDie);

      const file = yield* exports.exportSupplierContacts({});
      expect(file.filename).toMatch(/^supplier-contacts-/);
      const { rows } = table(file.csv);
      const mine = rows.filter((r) => r["Supplier code"] === supplier);
      expect(mine.map((r) => [r.Surname, r.Forename, r["Main contact"]])).toEqual([
        ["Seller", "Zoë", "Yes"],
        ["Backup", "", "No"],
      ]);
      expect(mine[0]!["Contact code"]).toBe('="007"');

      // Gated by the supplier list: the shop floor can't open it.
      const refused = yield* exports
        .exportSupplierContacts({})
        .pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "purchasing.view" });
    }),
  );
});
