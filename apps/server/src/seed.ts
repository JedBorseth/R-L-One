/**
 * `pnpm db:seed [--reset]`: load a year of made-up trading into the local database
 * (DATABASE_URL, or this checkout's database on the shared dev server), so the staff screens
 * have something to show. Every account is fake and coded `ZZ...`.
 *
 * Data goes in through the server's own RPC handlers, signed in as a seed user, so numbering,
 * prices, jobs, stock and invoices follow the business rules; SQL then back-dates the
 * timestamps those services stamp with `now()`. Deterministic for a given day: dates are
 * relative to today. If the seed's accounts exist it stops, unless `--reset` first deletes
 * everything it made (test records are never touched).
 */

import * as NodePath from "node:path";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { PgClient } from "@effect/sql-pg";
import { Authentication, CurrentUser, staffUserWithRoles } from "@rl-one/domain";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { devDatabaseUrl } from "../../../infra/dev-database.ts";
import { AllHandlers } from "./handlers.ts";
import { historySession } from "./history/session.ts";
import { backdateSeeded } from "./seed/backdate.ts";
import { customerCodes, seedUserEmail, seedUserId, supplierCodes } from "./seed/catalogue.ts";
import { seedComplaints } from "./seed/complaints.ts";
import { seedDesignRequests } from "./seed/designRequests.ts";
import { seedFollowing } from "./seed/following.ts";
import { loadSeed, ORDER_CONCURRENCY } from "./seed/load.ts";
import { seedQuoteRequests } from "./seed/quoteRequests.ts";
import { countSeeded, resetSeeded } from "./seed/reset.ts";
import { rowsOf } from "./shared/rows.ts";

const repoRoot = NodePath.resolve(import.meta.dirname, "../../..");

const seedUser = staffUserWithRoles(
  { id: seedUserId, email: seedUserEmail, name: "Development seed" },
  ["admin"],
);

/** Every RPC handler, with every call signed in as the seed user. */
const SeedHandlers = Layer.merge(
  AllHandlers,
  Layer.succeed(Authentication, (effect) => Effect.provideService(effect, CurrentUser, seedUser)),
);

const TABLES = [
  "customers",
  "contacts",
  "delivery_addresses",
  "crm_tasks",
  "suppliers",
  "flutes",
  "machines",
  "styles",
  "materials",
  "supplier_materials",
  "specs",
  "tooling",
  "spec_versions",
  "spec_samples",
  "parts",
  "customer_prices",
  "sales_orders",
  "sales_order_lines",
  "sales_order_charges",
  "works_orders",
  "job_operations",
  "production_bookings",
  "purchase_orders",
  "purchase_order_lines",
  "outwork_sends",
  "goods_receipts",
  "pallets",
  "stock_movements",
  "material_issues",
  "job_leftovers",
  "despatch_notes",
  "despatch_proofs",
  "invoices",
  "invoice_lines",
  "sales_order_call_offs",
  "status_links",
  "price_increases",
  "supplier_contacts",
  "supplier_addresses",
  "supplier_part_prices",
  "stocktakes",
  "stocktake_counts",
  "production_timers",
];

const readCounts = rowsOf({ name: Schema.String, n: Schema.Number });

/** Row counts per table, and the breakdowns a dashboard reads. */
const report = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const count = (query: string) => sql.unsafe(query).pipe(readCounts);
  const tables = yield* count(
    TABLES.map((t) => `SELECT '${t}' AS name, count(*)::float8 AS n FROM ${t}`).join(" UNION ALL "),
  );
  const line = (rows: ReadonlyArray<{ name: string; n: number }>) =>
    rows.map((r) => `${r.name} ${r.n}`).join(", ");
  yield* Effect.log(`Rows in the database: ${line(tables)}`);
  // Static catalogue codes (letters and digits only), so safe to inline.
  const among = (codes: ReadonlyArray<string>) => `IN (${codes.map((c) => `'${c}'`).join(", ")})`;
  const ours = `customer_code ${among(customerCodes)}`;
  const by = (name: string, from: string) =>
    `SELECT ${name} AS name, count(*)::float8 AS n FROM ${from} GROUP BY 1 ORDER BY 1`;
  const breakdowns = {
    "Sales orders": by("status", `sales_orders WHERE ${ours}`),
    Jobs: by("w.status", `works_orders w JOIN parts p ON p.id = w.part_id WHERE p.${ours}`),
    Invoices: by("type || '/' || status", `invoices WHERE ${ours}`),
    "Purchase orders": by(
      "type || '/' || status",
      `purchase_orders WHERE supplier_code ${among(supplierCodes)}`,
    ),
    "Parts below minimum (on hand)": `
      SELECT p.part_no AS name, coalesce(sum(pl.quantity), 0)::float8 AS n FROM parts p
      LEFT JOIN pallets pl ON pl.part_id = p.id AND pl.quantity > 0
      WHERE p.min_stock > 0 AND (p.part_no LIKE 'SUN-%' OR p.is_stock_board)
      GROUP BY p.id HAVING coalesce(sum(pl.quantity), 0) < p.min_stock ORDER BY 1`,
    "Net invoiced by month": `
      SELECT to_char(invoice_date, 'YYYY-MM') AS name, round(sum(CASE WHEN type = 'credit_note'
        THEN -goods_total ELSE goods_total END))::float8 AS n
      FROM invoices WHERE status <> 'void' AND ${ours} GROUP BY 1 ORDER BY 1`,
  };
  for (const [label, query] of Object.entries(breakdowns))
    yield* Effect.log(`${label}: ${line(yield* count(query))}`);
});

const program = Effect.gen(function* () {
  const reset = process.argv.includes("--reset");
  const existing = yield* countSeeded;
  if (existing > 0) {
    if (!reset) {
      yield* Effect.log(
        "The seed's ZZ accounts are already loaded; nothing to do. " +
          "Run `pnpm db:seed --reset` to delete them and load again.",
      );
      return;
    }
    yield* Effect.log("Deleting the previously seeded data");
    yield* resetSeeded;
  }
  const started = Date.now();
  // The seed user's sign-in row, so `created_by` on every seeded record points at someone.
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO auth_user (id, name, email, email_verified)
    VALUES (${seedUser.id}, ${seedUser.name}, ${seedUser.email}, true)
    ON CONFLICT DO NOTHING
  `.pipe(Effect.orDie);
  yield* loadSeed.pipe(Effect.scoped);
  yield* backdateSeeded;
  yield* seedFollowing;
  yield* seedComplaints;
  yield* seedQuoteRequests;
  yield* seedDesignRequests;
  yield* report;
  yield* Effect.log(`Seeded in ${((Date.now() - started) / 1000).toFixed(1)}s`);
});

const SqlLive = Layer.unwrap(
  Effect.gen(function* () {
    const configured = yield* Config.option(Config.Redacted("DATABASE_URL"));
    const url = Option.isSome(configured)
      ? configured.value
      : Redacted.make(devDatabaseUrl(repoRoot));
    // A connection for each sales order loading at once, the sundries beside them, and spare.
    return PgClient.layer({
      url,
      maxConnections: ORDER_CONCURRENCY + 4,
      startupParameters: historySession(seedUserId),
    });
  }),
);

program.pipe(
  Effect.provide(
    SeedHandlers.pipe(Layer.provideMerge(SqlLive), Layer.provideMerge(NodeServices.layer)),
  ),
  NodeRuntime.runMain,
);
