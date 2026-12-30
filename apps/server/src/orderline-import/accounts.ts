/** Customer and prospect accounts, their contacts and delivery addresses. */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { accountCode, accountTaxCode, creditStatus, num, parseAddress, text } from "./mapping.ts";
import { ensureCode, importContacts } from "./master.ts";
import {
  count,
  currentCode,
  decodeIdRows,
  decodeInserted,
  IMPORT_USER,
  keyOf,
  MERGED_WARNING,
  noteKnown,
  ownership,
  RENAMED_WARNING,
  type Run,
  record,
  remember,
  warn,
} from "./Run.ts";
import type { Customer, Prospect } from "./Snapshot.ts";

const decodeAddresses = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ key: Schema.String, id: Schema.Int })),
);

export const loadDeliveryAddresses = (run: Run) =>
  Effect.gen(function* () {
    const rows = yield* run.sql`
      SELECT customer_code || '/' || number AS key, id FROM delivery_addresses
    `.pipe(Effect.flatMap(decodeAddresses), Effect.orDie);
    for (const r of rows) run.ids.deliveryAddresses.set(r.key, r.id);
  });

/** The id of a customer's delivery address by its OrderlineBOX number, if imported. */
export const deliveryAddressId = (run: Run, customer: string, number: number | null | undefined) =>
  number === null || number === undefined
    ? null
    : (run.ids.deliveryAddresses.get(`${customer}/${number}`) ?? null);

const customerColumns = (run: Run, c: Customer) =>
  Effect.gen(function* () {
    const address = parseAddress(c.address, 4);
    if (!address.placed && (c.address ?? []).some((l) => text(l) !== ""))
      warn(run, "Addresses without a recognised province or state", `customer ${c.code}`);
    const credit = creditStatus(c.credit_status);
    if (credit === null)
      warn(run, "Unknown credit status (set to clear)", `${c.code}: ${text(c.credit_status)}`);
    return {
      name: text(c.name) || text(c.code),
      account_type: "customer",
      address_lines: [...address.lines],
      city: address.city,
      region: address.region,
      country: address.country,
      postcode: text(c.postcode),
      phone: text(c.phone),
      fax: text(c.fax),
      email: text(c.email),
      rep_code: yield* ensureCode(run, "rep", c.rep_code),
      classification_code: yield* ensureCode(run, "classification", c.class_code),
      delivery_code: yield* ensureCode(run, "delivery_code", c.delivery_code),
      delivery_instructions: text(c.delivery_instructions),
      credit_limit: num(c.credit_limit),
      credit_status: credit ?? "clear",
      tax_code: yield* ensureCode(run, "tax_code", accountTaxCode(c.tax_code)),
      tax_number: text(c.tax_number),
      email_invoices: c.email_invoices === true,
      inactive: c.inactive === true,
      alt_code: text(c.alt_code),
    };
  });

const prospectColumns = (run: Run, p: Prospect) =>
  Effect.gen(function* () {
    const address = parseAddress(p.address, 4);
    return {
      name: text(p.name) || text(p.code),
      account_type: "prospect",
      address_lines: [...address.lines],
      city: address.city,
      region: address.region,
      country: address.country,
      postcode: text(p.postcode),
      phone: text(p.phone),
      fax: text(p.fax),
      email: text(p.email),
      rep_code: yield* ensureCode(run, "rep", p.rep_code),
      area_code: yield* ensureCode(run, "area", p.area_code),
      sales_coordinator_code: yield* ensureCode(run, "sales_coordinator", p.sales_coordinator_code),
      delivery_code: yield* ensureCode(run, "delivery_code", p.delivery_code),
      sector_code: yield* ensureCode(run, "sector", p.sector),
      enquiry_source_code: yield* ensureCode(run, "enquiry_source", p.enquiry_source),
      currency_code: (yield* ensureCode(run, "currency", text(p.currency) || "CAD")) ?? "CAD",
      tax_code: yield* ensureCode(run, "tax_code", accountTaxCode(p.tax_code)),
    };
  });

/** `source` is the code OrderlineBOX knows the account by, which is what an import remembers. */
const upsertAccount = (run: Run, code: string, columns: Record<string, unknown>, source: string) =>
  Effect.gen(function* () {
    const [r] = yield* run.sql`
      INSERT INTO customers ${run.sql.insert({ code, ...columns, created_by: IMPORT_USER.id })}
      ON CONFLICT (code) DO UPDATE SET ${run.sql.update({ ...columns, updated_at: new Date() })}
      WHERE NOT (customers.account_type = 'customer' AND EXCLUDED.account_type = 'prospect')
      RETURNING (xmax = 0) AS inserted
    `.pipe(Effect.flatMap(decodeInserted));
    if (r === undefined) {
      // OrderlineBOX still has it as a prospect; RL One made it a customer, and it stays one.
      count(run, "customers", "skipped");
      warn(run, "Prospects made customers in RL One (left as customers)", `prospect ${source}`);
    } else count(run, "customers", r.inserted ? "inserted" : "updated");
    run.ids.customers.add(code);
    yield* remember(run, "customer", source, 0);
  });

/**
 * The RL One code of each snapshot account, after dropping marks RL One's codes can't
 * hold. Where two OrderlineBOX codes would become one ("#ZZ100" and "ZZ100"), the one
 * already in RL One's form keeps it and the other is not imported. An account renamed in
 * RL One keeps its new code, also against a later OrderlineBOX account keyed under that code.
 */
const accountCodes = (run: Run): Map<string, string> => {
  const byCode = new Map<string, string>();
  const raws = [...run.snapshot.customers, ...run.snapshot.prospects].map((r) => text(r.data.code));
  /** Whether an earlier import brought the account this OrderlineBOX code names. */
  const owns = (raw: string) => keyOf(run, "customer", accountCode(raw) ?? "") !== undefined;
  for (const raw of raws) {
    const source = accountCode(raw);
    // A merged duplicate's details never overwrite the account that took its records.
    if (source === null || run.mergedCustomers.has(source)) continue;
    const code = currentCode(run, "customer", source);
    const taken = byCode.get(code);
    if (
      taken === undefined ||
      (owns(raw) && !owns(taken)) ||
      (owns(raw) === owns(taken) && taken !== accountCode(taken) && raw.toUpperCase() === source)
    )
      byCode.set(code, raw);
  }
  const out = new Map<string, string>();
  for (const [code, raw] of byCode) out.set(raw, code);
  return out;
};

/** Whether an account may be written; reports it when it may not. */
const writable = (
  run: Run,
  raw: string,
  kind: string,
  codes: ReadonlyMap<string, string>,
): string | null => {
  const code = codes.get(text(raw)) ?? null;
  const source = accountCode(raw);
  if (source !== null && run.mergedCustomers.has(source)) {
    count(run, "customers", "skipped");
    warn(run, MERGED_WARNING, `${kind} ${source} -> ${currentCode(run, "customer", source)}`);
    return null;
  }
  if (code === null || source === null) {
    count(run, "customers", "skipped");
    warn(
      run,
      "Account codes RL One cannot hold (not imported)",
      source === null
        ? `${kind} ${raw}`
        : `${kind} ${raw} (${currentCode(run, "customer", source)} is taken)`,
    );
    return null;
  }
  if (code !== source) warn(run, RENAMED_WARNING, `${kind} ${source} -> ${code}`);
  if (source !== text(raw).toUpperCase())
    warn(run, "Account codes changed to fit RL One", `${kind} ${raw} -> ${source}`);
  if (ownership(run, "customer", source, run.ids.customers.has(code)) === "foreign") {
    count(run, "customers", "skipped");
    warn(run, "Already in RL One, not from an import (left as is)", `${kind} ${code}`);
    return null;
  }
  return code;
};

export const importCustomers = Effect.fn("OrderlineImport.customers")(function* (run: Run) {
  const codes = accountCodes(run);
  // An account made in RL One that OrderlineBOX has too is left as it is, but is known by this
  // code from now on, so a change of its code in RL One is remembered.
  for (const [raw, code] of codes) {
    const source = accountCode(raw);
    if (source !== null && run.ids.customers.has(code)) yield* noteKnown(run, "customer", source);
  }
  const customerCodes = new Set<string>();
  for (const { data: c } of run.snapshot.customers) {
    const code = writable(run, c.code, "customer", codes);
    if (code === null) continue;
    customerCodes.add(code);
    const source = accountCode(c.code) ?? code;
    yield* record(
      run,
      "customers",
      code,
      Effect.gen(function* () {
        yield* upsertAccount(run, code, yield* customerColumns(run, c), source);
        yield* importContacts(run, "contact", code, c.contacts ?? [], source);
        for (const a of c.delivery_addresses ?? []) {
          const address = parseAddress(a.address, 4);
          const columns = {
            name: text(a.name),
            address_lines: [...address.lines],
            city: address.city,
            region: address.region,
            country: address.country,
            postcode: text(a.postcode),
            phone: text(a.phone),
            is_default: a.default === true,
            trade_delivery: a.trade_delivery === true,
            active: true,
          };
          const [r] = yield* run.sql`
            INSERT INTO delivery_addresses ${run.sql.insert({
              customer_code: code,
              number: a.number,
              ...columns,
            })}
            ON CONFLICT (customer_code, number) DO UPDATE SET ${run.sql.update(columns)}
            RETURNING id, (xmax = 0) AS inserted
          `.pipe(Effect.flatMap(decodeIdRows));
          count(run, "delivery_addresses", r!.inserted ? "inserted" : "updated");
          run.ids.deliveryAddresses.set(`${code}/${a.number}`, r!.id);
        }
      }),
    );
  }
  for (const { data: p } of run.snapshot.prospects) {
    const raw = accountCode(p.code);
    // Became a customer.
    if (raw !== null && customerCodes.has(currentCode(run, "customer", raw))) continue;
    const code = writable(run, p.code, "prospect", codes);
    if (code === null) continue;
    const source = raw ?? code;
    yield* record(
      run,
      "customers",
      code,
      Effect.gen(function* () {
        yield* upsertAccount(run, code, yield* prospectColumns(run, p), source);
        yield* importContacts(
          run,
          "contact",
          code,
          [
            {
              surname: p.contact_surname ?? null,
              forename: p.contact_forename ?? null,
              salutation: p.contact_salutation ?? null,
            },
          ],
          source,
        );
      }),
    );
  }
});

/** A customer a document names but the snapshot doesn't hold: an inactive placeholder. */
export const ensureCustomer = (run: Run, value: string | null | undefined) =>
  Effect.gen(function* () {
    const source = accountCode(value);
    if (source === null) return null;
    const code = currentCode(run, "customer", source);
    if (run.ids.customers.has(code)) {
      yield* noteKnown(run, "customer", source);
      return code;
    }
    yield* run.sql`
      INSERT INTO customers (code, name, inactive, notes, created_by)
      VALUES (${code}, ${code}, true,
              'Placeholder: the old system''s records name this customer but it was not in the import.',
              ${IMPORT_USER.id})
      ON CONFLICT (code) DO NOTHING
    `;
    yield* remember(run, "customer", source, 0);
    run.ids.customers.add(code);
    warn(run, "Placeholder accounts (named by records, not in the snapshot)", `customer ${code}`);
    return code;
  });

/**
 * OrderlineBOX's account for RL's own generic boxes: its "stocked specs" belong to it and its
 * stock jobs name it (docs/screens/PCKp004.md, `stockcust`).
 */
export const ORDERLINE_HOUSE_ACCOUNT = "STOCK";

/**
 * Makes OrderlineBOX's STOCK account RL One's house account, so its items are stock items any
 * customer may order and their stock is Finish stock. Left alone when the import did not bring
 * it, or when another account is already the house account (reported).
 */
export const markHouseAccount = Effect.fn("OrderlineImport.houseAccount")(function* (run: Run) {
  // Its code now: staff may have changed it in RL One.
  const code = currentCode(run, "customer", ORDERLINE_HOUSE_ACCOUNT);
  if (!run.ids.customers.has(code)) return;
  const others = yield* run.sql<{ code: string }>`
    SELECT code FROM customers WHERE house_account AND code <> ${code}
  `;
  if (others.length > 0) {
    warn(
      run,
      "House account left as it was",
      `${others[0]!.code} is the house account, so ${code} was not made it`,
    );
    return;
  }
  yield* run.sql`UPDATE customers SET house_account = true WHERE code = ${code}`;
});
