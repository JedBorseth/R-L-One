import {
  type CurrentUser,
  type Customer,
  type CustomerCode,
  CustomerMergePreview,
  CustomerNotFound,
  InvalidState,
  type MergeCustomersInput,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { CustomerRepo } from "./CustomerRepo.ts";

/**
 * Tables whose rows go to the surviving account as they are, by the column naming the customer.
 * `customer-merge.test.ts` ("deals with every table that names a customer") fails when a table that names
 * one is in neither this list nor `HANDLED`.
 */
export const MOVED_TABLES = [
  "attachments",
  "complaints",
  "contacts",
  "credit_overrides",
  "crm_tasks",
  "customer_activities",
  "customer_returns",
  "design_requests",
  "despatch_notes",
  "draft_despatches",
  "email_sends",
  "ink_parts",
  "invoices",
  "notion_import_keys",
  "parts",
  "portal_requests",
  "quote_requests",
  "quotes",
  "sales_orders",
  "spec_deletions",
  "spec_recost_lines",
  "specs",
  "status_links",
  "stocktakes",
] as const;

/**
 * Tables that name a customer and are dealt with on their own below. `spec_events` stays: it is
 * the log of which account an item was on. `customers` is `merged_into_code` itself.
 */
export const HANDLED = [
  "board_supplier_rules",
  "customer_prices",
  "customers",
  "delivery_addresses",
  "price_increase_changes",
  "price_increase_customers",
  "spec_events",
] as const;

const AccountRow = Schema.Struct({
  code: Schema.String,
  name: Schema.String,
  accountType: Schema.String,
  currencyCode: Schema.String,
  creditStatus: Schema.String,
  houseAccount: Schema.Boolean,
  mergedInto: Schema.NullOr(Schema.String),
  taxCode: Schema.NullOr(Schema.String),
  itemPrefix: Schema.NullOr(Schema.String),
  /** Its own address as one comparable text; "" for none. */
  address: Schema.String,
});
type AccountRow = typeof AccountRow.Type;
const decodeAccounts = Schema.decodeUnknownEffect(Schema.Array(AccountRow));
const decodeCounts = Schema.decodeUnknownEffect(CustomerMergePreview.fields.moves);
const decodeKept = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ count: Schema.Int })));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** Why `from` can't be merged into `into`; empty when it can. */
const refusals = (from: AccountRow, into: AccountRow): ReadonlyArray<string> => [
  ...(from.mergedInto ? [`${from.code} was already merged into ${from.mergedInto}`] : []),
  ...(into.mergedInto
    ? [`${into.code} was itself merged into ${into.mergedInto}: merge into that one`]
    : []),
  ...(from.houseAccount || into.houseAccount
    ? ["The house account holds RL's own items and can't be merged"]
    : []),
  ...(from.currencyCode !== into.currencyCode
    ? [
        `${from.code} trades in ${from.currencyCode} and ${into.code} in ${into.currencyCode}: their prices and balances can't be put together`,
      ]
    : []),
  ...(from.accountType === "customer" && into.accountType === "prospect"
    ? [`${into.code} is a prospect: merge it into ${from.code} instead`]
    : []),
  ...(from.creditStatus === "on_stop" && into.creditStatus !== "on_stop"
    ? [
        `${from.code} is on stop and ${into.code} isn't, so merging would release its orders: put ${into.code} on stop, or take ${from.code} off, first`,
      ]
    : []),
];

/**
 * Merges a duplicate customer into the account that stays (docs/departures.md, "Duplicate
 * customers are merged"): every record moves in one transaction, and the duplicate stays on
 * file, inactive, saying where its records went. The survivor's own details stand.
 */
export class CustomerMerge extends Context.Service<
  CustomerMerge,
  {
    readonly preview: (
      input: MergeCustomersInput,
    ) => Effect.Effect<CustomerMergePreview, CustomerNotFound | InvalidState>;
    readonly merge: (
      input: MergeCustomersInput,
    ) => Effect.Effect<Customer, CustomerNotFound | InvalidState, CurrentUser>;
  }
>()("rl-one/customers/CustomerMerge") {
  static readonly layer = Layer.effect(
    CustomerMerge,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const customers = yield* CustomerRepo;

      const refuse = (key: string, message: string) =>
        new InvalidState({ entity: "Customer", key, message });

      /** Both accounts, held until the transaction ends with `lock`. */
      const load = Effect.fn("CustomerMerge.load")(function* (
        { code, intoCode }: MergeCustomersInput,
        lock: boolean,
      ) {
        if (code === intoCode) {
          return yield* refuse(code, "Pick another customer: an account can't merge into itself");
        }
        const rows = yield* sql`
          SELECT code, name, account_type AS "accountType", currency_code AS "currencyCode",
                 credit_status AS "creditStatus", house_account AS "houseAccount",
                 merged_into_code AS "mergedInto", tax_code AS "taxCode",
                 item_prefix AS "itemPrefix",
                 regexp_replace(lower(btrim(
                   customer_address_text(address_lines, city, region, postcode))),
                   '[^a-z0-9]+', ' ', 'g') AS address
          FROM customers WHERE code IN (${code}, ${intoCode})
          ORDER BY code ${lock ? sql`FOR UPDATE` : sql``}
        `.pipe(Effect.flatMap(decodeAccounts), Effect.orDie);
        const from = rows.find((r) => r.code === code);
        const into = rows.find((r) => r.code === intoCode);
        if (!from) return yield* new CustomerNotFound({ code });
        if (!into) return yield* new CustomerNotFound({ code: intoCode });
        return { from, into };
      });

      /**
       * The duplicate's prices that stay behind: for a part the survivor already prices itself.
       * A price for one delivery address moves with its address, so it never clashes.
       */
      const clashing = (from: string, into: string) => sql`
        cp.customer_code = ${from} AND cp.delivery_address_id IS NULL
        AND EXISTS (SELECT 1 FROM customer_prices t
                    WHERE t.customer_code = ${into} AND t.part_id = cp.part_id
                      AND t.delivery_address_id IS NULL)`;

      const preview = Effect.fn("CustomerMerge.preview")(function* (input: MergeCustomersInput) {
        const { from, into } = yield* load(input, false);
        const count = (what: string, table: string) =>
          sql`SELECT ${what}::text AS what, count(*)::int AS count FROM ${sql.literal(table)}
              WHERE customer_code = ${from.code}`;
        const moves = yield* sql`
          ${count("orders", "sales_orders")} UNION ALL
          ${count("quotes", "quotes")} UNION ALL
          ${count("quoteRequests", "quote_requests")} UNION ALL
          ${count("designRequests", "design_requests")} UNION ALL
          ${count("items", "specs")} UNION ALL
          ${count("bols", "despatch_notes")} UNION ALL
          ${count("invoices", "invoices")} UNION ALL
          ${count("complaints", "complaints")} UNION ALL
          ${count("contacts", "contacts")} UNION ALL
          ${count("addresses", "delivery_addresses")} UNION ALL
          ${count("tasks", "crm_tasks")} UNION ALL
          ${count("contactLog", "customer_activities")} UNION ALL
          ${count("files", "attachments")} UNION ALL
          SELECT 'statusLinks', count(*)::int FROM status_links
          WHERE customer_code = ${from.code} AND order_no IS NULL AND revoked_at IS NULL
            AND (expires_on IS NULL OR expires_on >= current_date)
        `.pipe(Effect.flatMap(decodeCounts), Effect.orDie);
        const [kept] = yield* sql`
          SELECT count(*)::int AS count FROM customer_prices cp
          WHERE cp.live AND ${clashing(from.code, into.code)}
        `.pipe(Effect.flatMap(decodeKept), Effect.orDie);
        return new CustomerMergePreview({
          intoName: into.name,
          moves: moves.filter((m) => m.count > 0),
          pricesKept: kept?.count ?? 0,
          refusals: refusals(from, into),
        });
      });

      /**
       * The duplicate's delivery addresses under the survivor's next numbers, none of them its
       * default, and its own address as one more when the survivor's is different. An order, BOL
       * or invoice with no delivery address went to the account's own, so it keeps going there.
       */
      const moveAddresses = Effect.fn("CustomerMerge.moveAddresses")(function* (
        from: AccountRow,
        into: AccountRow,
      ) {
        const [usual] = yield* sql`
          SELECT id FROM delivery_addresses
          WHERE customer_code = ${from.code} AND is_default AND active LIMIT 1
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        // Goods shipped there are still taxed as they were: an address taxed by its province
        // still is, under either account.
        const keepsTax = from.taxCode !== null && from.taxCode !== into.taxCode;
        const last = sql`(SELECT coalesce(max(number), 0) FROM delivery_addresses
                          WHERE customer_code = ${into.code})`;
        yield* sql`
          UPDATE delivery_addresses a
          SET customer_code = ${into.code}, number = m.number, is_default = false,
              tax_code = ${
                keepsTax
                  ? sql`coalesce(a.tax_code, (SELECT CASE WHEN t.basis <> 'province' THEN t.code END
                                              FROM tax_for_place(${from.code}, a.region, a.country) t))`
                  : sql`a.tax_code`
              }
          FROM (SELECT id, ${last} + row_number() OVER (ORDER BY number) AS number
                FROM delivery_addresses WHERE customer_code = ${from.code}) m
          WHERE a.id = m.id
        `;
        const [own] =
          from.address.trim() === "" || from.address === into.address
            ? []
            : yield* sql`
                INSERT INTO delivery_addresses
                  (customer_code, number, name, address_lines, city, region, country, postcode,
                   phone, delivery_restrictions, delivery_code, zone_code, tax_code, latitude,
                   longitude)
                SELECT ${into.code}, ${last} + 1, name, address_lines, city, region, country,
                       postcode, phone, delivery_restrictions, delivery_code, zone_code,
                       ${keepsTax ? sql`tax_code` : sql`NULL`}, latitude, longitude
                FROM customers WHERE code = ${from.code}
                RETURNING id
              `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        if (own) {
          for (const table of ["sales_orders", "despatch_notes", "draft_despatches", "invoices"]) {
            yield* sql`
              UPDATE ${sql.literal(table)} SET delivery_address_id = ${own.id}
              WHERE customer_code = ${from.code} AND delivery_address_id IS NULL
            `;
          }
          // So did a line sent to the account's own address, away from its order's.
          yield* sql`
            UPDATE sales_order_lines l SET delivery_address_id = ${own.id}
            FROM sales_orders so
            WHERE so.order_no = l.order_no AND so.customer_code = ${from.code}
              AND l.own_ship_to AND l.delivery_address_id IS NULL
          `;
        }
        // A quote with none ships to the account's default address.
        const quoted = usual ?? own;
        if (quoted) {
          yield* sql`
            UPDATE quotes SET ship_to_address_id = ${quoted.id}
            WHERE customer_code = ${from.code} AND ship_to_address_id IS NULL
          `;
        }
      });

      const movePrices = Effect.fn("CustomerMerge.movePrices")(function* (
        from: string,
        into: string,
      ) {
        yield* sql`
          UPDATE customer_prices cp SET customer_code = ${into}
          WHERE cp.customer_code = ${from} AND NOT (${clashing(from, into)})
        `;
        // An increase's record of what it changed follows the price or item it changed.
        yield* sql`
          UPDATE price_increase_changes c SET customer_code = ${into}
          WHERE c.customer_code = ${from}
            AND NOT EXISTS (SELECT 1 FROM customer_prices cp
                            WHERE cp.id = c.customer_price_id AND cp.customer_code = ${from})
        `;
        // Where an increase gave each its own percentage, the survivor's stands.
        yield* sql`
          UPDATE price_increase_customers p SET customer_code = ${into}
          WHERE p.customer_code = ${from}
            AND NOT EXISTS (SELECT 1 FROM price_increase_customers t
                            WHERE t.increase_id = p.increase_id AND t.customer_code = ${into})
        `;
      });

      /** Preferred board suppliers: where both have one for a grade, the survivor's stand. */
      const moveBoardSuppliers = Effect.fn("CustomerMerge.moveBoardSuppliers")(function* (
        from: string,
        into: string,
      ) {
        yield* sql`
          DELETE FROM board_supplier_rules r
          WHERE r.customer_code = ${from}
            AND EXISTS (SELECT 1 FROM board_supplier_rules t
                        WHERE t.customer_code = ${into} AND t.material_id = r.material_id)
        `;
        yield* sql`
          UPDATE board_supplier_rules SET customer_code = ${into} WHERE customer_code = ${from}
        `;
      });

      /** What names the account by its code as text: comments, watches, stock locations, History. */
      const moveMentions = Effect.fn("CustomerMerge.moveMentions")(function* (
        from: string,
        into: string,
      ) {
        yield* sql`
          UPDATE comments SET record_key = ${into}
          WHERE record_kind = 'customer' AND record_key = ${from}
        `;
        yield* sql`
          UPDATE notifications
          SET record_key = ${into}, path = replace(path, ${`/customers/${from}`}, ${`/customers/${into}`})
          WHERE record_kind = 'customer' AND record_key = ${from}
        `;
        yield* sql`
          INSERT INTO record_watches (user_id, record_kind, record_key, watching)
          SELECT user_id, record_kind, ${into}, watching FROM record_watches
          WHERE record_kind = 'customer' AND record_key = ${from}
          ON CONFLICT DO NOTHING
        `;
        yield* sql`
          DELETE FROM record_watches WHERE record_kind = 'customer' AND record_key = ${from}
        `;
        yield* sql`
          UPDATE reference_codes
          SET attributes = jsonb_set(attributes, '{customerCode}', to_jsonb(${into}::text))
          WHERE kind = 'location' AND attributes ->> 'customerCode' = ${from}
        `;
        // The moved records' earlier changes go with them; the account's own stay on it.
        yield* sql`
          UPDATE change_history SET root_id = ${into}
          WHERE root_table = 'customers' AND root_id = ${from} AND table_name <> 'customers'
        `;
        // An import that still sends the old code puts its records on the survivor.
        yield* sql`
          UPDATE account_former_codes SET code = ${into}, changed_at = now()
          WHERE kind = 'customer' AND code = ${from}
        `;
        yield* sql`
          INSERT INTO account_former_codes (kind, former_code, code)
          SELECT DISTINCT 'customer', ${from}::text, ${into}::text FROM orderline_import_keys
          WHERE entity IN ('customer', 'customer_known') AND source_key = ${from}
          ON CONFLICT (kind, former_code) DO NOTHING
        `;
      });

      const merge = Effect.fn("CustomerMerge.merge")(
        function* (input: MergeCustomersInput) {
          const { from, into } = yield* load(input, true);
          const [refusal] = refusals(from, into);
          if (refusal !== undefined) return yield* refuse(from.code, refusal);
          const by = yield* actorId;
          // A pass for one order was given to the duplicate as it stood, not to the survivor.
          yield* sql`
            UPDATE credit_overrides SET cancelled_at = now(), cancelled_by = ${by}
            WHERE customer_code = ${from.code} AND used_at IS NULL AND cancelled_at IS NULL
          `;
          yield* moveAddresses(from, into);
          yield* movePrices(from.code, into.code);
          yield* moveBoardSuppliers(from.code, into.code);
          for (const table of MOVED_TABLES) {
            yield* sql`
              UPDATE ${sql.literal(table)} SET customer_code = ${into.code}
              WHERE customer_code = ${from.code}
            `;
          }
          yield* moveMentions(from.code, into.code);
          // Accounts merged into the duplicate before now lead to the survivor.
          yield* sql`
            UPDATE customers SET merged_into_code = ${into.code}
            WHERE merged_into_code = ${from.code}
          `;
          yield* sql`
            UPDATE customers
            SET merged_into_code = ${into.code}, merged_at = now(), merged_by = ${by},
                inactive = true, item_prefix = NULL, pipeline_stage = NULL, updated_at = now()
            WHERE code = ${from.code}
          `;
          // The item letters go too, when the survivor has none of its own to number from.
          if (from.itemPrefix !== null && into.itemPrefix === null) {
            yield* sql`
              UPDATE customers s
              SET item_prefix = ${from.itemPrefix},
                  next_item_no = greatest(s.next_item_no, d.next_item_no)
              FROM customers d WHERE s.code = ${into.code} AND d.code = ${from.code}
            `;
          }
          yield* sql`UPDATE customers SET updated_at = now() WHERE code = ${into.code}`;
          return yield* customers.get(into.code as CustomerCode);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return { preview, merge };
    }),
  );
}
