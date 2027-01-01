import { type ReferenceCodeKind, ReferenceCodeUse } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

/** Records that hold a code and go on using it: what they are called, and which of them count. */
interface Holder {
  readonly one: string;
  readonly many: string;
  /** SQL on `t`, the holder's table: leaves out records that are finished or not in use. */
  readonly live?: string;
}

/**
 * The tables whose records take a code from then on: accounts, addresses, items, setup, and
 * documents still open. History (posted invoices, bookings, stock movements) keeps its codes
 * whatever becomes of them, so it is not in here and doesn't count as a use.
 */
const HOLDERS: Readonly<Record<string, Holder>> = {
  customers: { one: "customer", many: "customers", live: "NOT t.inactive" },
  suppliers: { one: "supplier", many: "suppliers", live: "NOT t.inactive" },
  delivery_addresses: { one: "delivery address", many: "delivery addresses" },
  province_tax_codes: { one: "place in Tax by province", many: "places in Tax by province" },
  machines: { one: "machine", many: "machines", live: "t.active" },
  style_route_ops: { one: "style step", many: "style steps" },
  spec_route_ops: { one: "item step", many: "item steps" },
  spec_versions: { one: "item version", many: "item versions" },
  spec_charges: { one: "item charge", many: "item charges" },
  parts: { one: "part", many: "parts", live: "t.active" },
  pallets: { one: "pallet in stock", many: "pallets in stock", live: "t.quantity > 0" },
  empty_pallet_sizes: { one: "stocked pallet size", many: "stocked pallet sizes" },
  job_operations: {
    one: "job step to do",
    many: "job steps to do",
    live: `t.completed_at IS NULL AND EXISTS (SELECT 1 FROM works_orders w
           WHERE w.wo_no = t.wo_no AND w.status NOT IN ('complete', 'cancelled'))`,
  },
  crm_tasks: { one: "open CRM task", many: "open CRM tasks", live: "t.completed_at IS NULL" },
  sales_orders: { one: "open order", many: "open orders", live: "t.status = 'open'" },
  sales_order_lines: {
    one: "open order line",
    many: "open order lines",
    live: "t.status = 'open'",
  },
  sales_order_charges: {
    one: "charge on an open order",
    many: "charges on open orders",
    live: `EXISTS (SELECT 1 FROM sales_orders o
                   WHERE o.order_no = t.order_no AND o.status = 'open')`,
  },
  invoice_lines: {
    one: "line on a pending invoice",
    many: "lines on pending invoices",
    live: "EXISTS (SELECT 1 FROM invoices i WHERE i.id = t.invoice_id AND i.status = 'pending')",
  },
  purchase_orders: {
    one: "open purchase order",
    many: "open purchase orders",
    live: "t.status = 'open'",
  },
  purchase_order_lines: {
    one: "open PO line",
    many: "open PO lines",
    live: "t.status IN ('open', 'part_received')",
  },
  customer_prices: { one: "customer price", many: "customer prices", live: "t.live" },
  supplier_materials: { one: "board price", many: "board prices", live: "t.active" },
  supplier_part_prices: { one: "supplier price", many: "supplier prices" },
  outside_process_contracts: { one: "supplier contract", many: "supplier contracts" },
  income_account_rules: { one: "income account rule", many: "income account rules" },
  item_accounts: { one: "item's own account", many: "items' own accounts" },
  freight_zones: { one: "freight zone", many: "freight zones" },
  delivery_post_codes: { one: "post code", many: "post codes" },
  staff_preferences: { one: "person's preferences", many: "people's preferences" },
  operator_accounts: { one: "operator sign-in", many: "operator sign-ins" },
  crew_assignments: { one: "crew place", many: "crew places" },
};

/** The attribute other codes name a code of this kind by. */
const NAMED_BY: Partial<Record<ReferenceCodeKind, string>> = {
  unit: "priceUnit",
  location: "locationCode",
  income_account: "incomeAccount",
  tax_code: "taxCode",
};

const decodeColumns = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ table: Schema.String, column: Schema.String })),
);
const decodeUses = Schema.decodeUnknownEffect(Schema.Array(ReferenceCodeUse));

/**
 * What still uses a code, most first; none when it can be retired without anyone noticing. The
 * columns come from the database's foreign keys, so a new table that holds a code is counted
 * once it is named in `HOLDERS`.
 */
export const codeUses = (sql: SqlClient.SqlClient) =>
  Effect.fn("ReferenceRepo.uses")(function* (kind: ReferenceCodeKind, code: string) {
    const columns = yield* sql`
      SELECT rel.relname AS "table", held.attname AS "column"
      FROM pg_constraint con
      JOIN pg_class rel ON rel.oid = con.conrelid
      JOIN pg_attribute rk ON rk.attrelid = con.confrelid AND rk.attname = 'kind'
      JOIN pg_attribute rc ON rc.attrelid = con.confrelid AND rc.attname = 'code'
      JOIN pg_attrdef made ON made.adrelid = con.conrelid
        AND made.adnum = con.conkey[array_position(con.confkey, rk.attnum)]
      JOIN pg_attribute held ON held.attrelid = con.conrelid
        AND held.attnum = con.conkey[array_position(con.confkey, rc.attnum)]
      WHERE con.contype = 'f' AND con.confrelid = 'reference_codes'::regclass
        AND pg_get_expr(made.adbin, made.adrelid) = quote_literal(${kind}::text) || '::text'
    `.pipe(Effect.flatMap(decodeColumns), Effect.orDie);
    const counts = columns.flatMap(({ table, column }) => {
      const holder = HOLDERS[table];
      if (holder === undefined) return [];
      return [
        sql`SELECT ${holder.one}::text AS one, ${holder.many}::text AS many, count(*)::int AS count
            FROM ${sql(table)} t
            WHERE t.${sql(column)} = ${code} AND (${sql.literal(holder.live ?? "true")})`,
      ];
    });
    // Codes that name this one: a charge item's tax code, a cost centre's location.
    const attribute = NAMED_BY[kind];
    if (attribute !== undefined) {
      counts.push(sql`
        SELECT 'other code' AS one, 'other codes' AS many, count(*)::int AS count
        FROM reference_codes t WHERE t.active AND t.attributes->>${attribute} = ${code}
      `);
    }
    if (counts.length === 0) return [];
    return yield* sql`
      SELECT one, many, sum(count)::int AS count
      FROM (${counts.reduce((all, next) => sql`${all} UNION ALL ${next}`)}) used
      GROUP BY one, many HAVING sum(count) > 0 ORDER BY sum(count) DESC, many
    `.pipe(Effect.flatMap(decodeUses), Effect.orDie);
  });
