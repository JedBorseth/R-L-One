// The pages to compare: every staff route of the checkout, its parameters filled from the database.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const distinct = (table, id, by, n = 3, where = "true") =>
  `SELECT v FROM (SELECT ${id} AS v, row_number() OVER (PARTITION BY ${by} ORDER BY ${id} DESC) AS r FROM ${table} WHERE ${where}) t ORDER BY r, v DESC LIMIT ${n}`;

/** Sample values per route parameter: SQL returning a column `v`, varied by status where there is one. */
const PARAMS = {
  "complaints/$complaintNo": distinct("complaints", "id", "status"),
  "customer-requests/$id": distinct("portal_requests", "id", "status", 2),
  "customers/$code": `(SELECT customer_code AS v FROM sales_orders GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 2) UNION ALL (SELECT code FROM customers WHERE currency_code = 'USD' ORDER BY code LIMIT 1)`,
  "design-requests/$requestNo": distinct("design_requests", "id", "status", 2),
  "despatches/$despatchNo": distinct("despatch_notes", "despatch_no", "status"),
  "despatches/drafts/$draftNo": distinct("draft_despatches", "draft_no", "true", 1),
  "goods-in/$grnNo": distinct("goods_receipts", "grn_no", "true", 2),
  "invoices/$invoiceNo": distinct("invoices", "invoice_no", "status"),
  "jobs/$woNo": distinct("works_orders", "wo_no", "true", 1),
  "orders/$orderNo": distinct("sales_orders", "order_no", "status", 4),
  "price-increases/$id": distinct("price_increases", "id", "status", 2),
  "production/$woNo": distinct("works_orders", "wo_no", "status", 5),
  "purchase-orders/$poNo": distinct("purchase_orders", "po_no", "true", 1),
  "purchasing/$poNo": distinct("purchase_orders", "po_no", "status", 4),
  "purchasing/supplier-requests/$requestNo": distinct("supplier_requests", "request_no", "true", 2),
  "quote-requests/$requestNo": distinct("quote_requests", "id", "true", 2),
  "quotes/$quoteNo": distinct("quotes", "quote_no", "quote_type || status", 5),
  "returns/$returnNo": distinct("customer_returns", "id", "true", 2),
  "samples/$id": distinct("spec_samples", "id", "true", 1),
  "setup/styles/$styleId": distinct("styles", "id", "true", 2),
  "specs/$specNo": `SELECT v FROM (SELECT s.item_no AS v, row_number() OVER (PARTITION BY v.style_id, v.status ORDER BY s.item_no) r FROM specs s JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version) t ORDER BY r, v LIMIT 6`,
  "stock/$partId": distinct("parts", "id", "kind", 4),
  "stock/stocktakes/$stocktakeId": distinct("stocktakes", "id", "status", 2),
  "supplier-invoices/$id": distinct("purchase_invoices", "id", "status", 2),
  "supplier-returns/$returnId": distinct("supplier_returns", "id", "true", 1),
  "suppliers/$code": `SELECT supplier_code AS v FROM purchase_orders GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 2`,
  "trips/$tripNo": distinct("trips", "trip_no", "true", 2),
  "trips/collections/$tripNo": distinct("trips", "trip_no", "true", 1, "kind = 'collection'"),
};

export async function routesOf(checkout, db) {
  const require = createRequire(`${checkout}/apps/e2e/`);
  const { Client } = require("pg");
  const client = new Client({ connectionString: db });
  await client.connect();
  const cache = new Map();
  const values = async (key) => {
    if (!cache.has(key)) {
      const sql = PARAMS[key];
      cache.set(key, sql ? await client.query(sql).then((r) => r.rows.map((x) => x.v), (e) => (console.error(`no samples for ${key}: ${e.message}`), [])) : []);
    }
    return cache.get(key);
  };
  const files = execFileSync("git", ["ls-files", "apps/web/src/routes/_staff"], { cwd: checkout, encoding: "utf8" }).trim().split("\n");
  const out = [];
  for (const f of files) {
    if (!f.endsWith(".tsx")) continue;
    let p = f.replace("apps/web/src/routes/_staff/", "").replace(/\.tsx$/, "").replace(/_\./g, "/").replace(/_\//g, "/").replace(/\.(?=[a-z$])/g, "/").replace(/(^|\/)index$/, "");
    if (p === "$" || p === "connect-claude") continue;
    const m = /^(.*?\$[A-Za-z]+)(.*)$/.exec(p);
    if (!m) { out.push("/" + p); continue; }
    for (const v of await values(m[1])) out.push("/" + m[1].replace(/\$[A-Za-z]+/, encodeURIComponent(v)) + m[2]);
  }
  await client.end();
  return [...new Set(out)].sort();
}
if (process.argv[1]?.endsWith("routes.mjs")) console.log((await routesOf(process.argv[2], process.argv[3])).join("\n"));
