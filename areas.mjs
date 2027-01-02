// areas.mjs [area]: the areas, each file in exactly one; with a name, that area's files, largest first.
// Order matters: a file belongs to the first area with a pattern that matches it.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const C = "apps/web/src/components/", R = "apps/web/src/routes/_staff/", S = "apps/server/src/", D = "packages/domain/src/";
const web = (names) => names.split(" ").map((n) => (n.startsWith("@") ? R + n.slice(1) : C + n));
const server = (names) => names.split(" ").map((n) => S + n);
const domain = (names) => names.split(" ").map((n) => D + n);
const tests = (dir, names) => names.split(" ").map((n) => `${dir}/${n}`);

/** name: [path prefixes, the routes to look at for a web area] */
export const AREAS = {
  "web-quote-types": [web("quotes/types/"), "^/(quotes|estimator)"],
  "web-quote-editor": [web("quotes/editor quotes/board-picker quotes/fields quotes/notes-editor quotes/price-table quotes/add-board-dialog quotes/hex-board quotes/step-machines quotes/stock-sheets-card quotes/quote-header quotes/copy-fields quotes/duplicate-for quotes/type-picker quotes/change-type quotes/flute-change quotes/use-quoting"), "^/quotes/"],
  "web-job-sheets": [web("production/pdf/ production/docket production/job-sheet production/spec-facts production/slotted-geometry production/die-on-sheet production/pallet-label production/production-tag production/production-pdf production/partition-pieces production/tray-folds production/laminate-inner production/tag-limit production/plan-print"), "^/(production/\\d|specs/)"],
  "web-pdf": [[...web("pdf/ print/ quotes/pdf/ quotes/increases/pdf/ purchasing/pdf/"), /^apps\/web\/src\/components\/(invoices|despatch|trips|orders|specs|kits|status-links)\/.*pdf/], "^/(quotes|purchasing|invoices|despatches|orders|price-increases)/"],
  "web-price-books": [web("quotes/price-books/ quotes/increases/ quotes/settings/ prices/ @price-increases/ @prices.tsx"), "^/(price-increases|prices|setup/(quoting|price))"],
  "web-quotes": [web("quotes/ @quotes/"), "^/(quotes|quote-requests)"],
  "web-job-dialogs": [web("production/issue- production/route-editor production/reconcile-job production/book- production/booking production/running-timers production/job-lifecycle production/job-roll production/planned-date production/job-plan production/job-steps production/reverse-receipt production/new-stock-job production/complete-job production/job-split production/sample-board production/last-off production/pallet-quantities production/job-trim production/job-hold production/job-inks production/redo production/clock-hours"), "^/production"],
  "web-planning": [web("planning/ @planning @bookings"), "^/(planning|bookings)"],
  "web-jobs": [web("production/ @production/"), "^/production"],
  "web-to-order": [web("purchasing/board-decisions purchasing/process-decision purchasing/bought-in purchasing/kit-parts purchasing/roll-needs purchasing/stock-board-picker purchasing/use-prices purchasing/back-to-back purchasing/expected/ purchasing/set-aside purchasing/to-order purchasing/cells @to-order/ @goods-in/ @board- @po-lines"), "^/(board-to-order|board-decisions|to-order|goods-in|po-lines|purchasing/expected)"],
  "web-goods-received": [web("purchasing/receive purchasing/receipt purchasing/receiving purchasing/tooling-receipt purchasing/supplier-returns purchasing/supplier-credit purchasing/supplier-invoice purchasing/edit-supplier purchasing/match-invoice purchasing/goods-received purchasing/issue-on @supplier-invoices/ @supplier-returns/ @collection-schedule"), "^/(supplier-|goods-in|collection-schedule|purchasing/\\d)"],
  "web-purchasing": [web("purchasing/ @purchasing/"), "^/purchasing"],
  "web-orders": [web("orders/"), "^/orders"],
  "web-order-pages": [["apps/web/src/routes/s/", ...web("kits/ outwork/ status-links/ email/ comments/ watching/ history/ asks/ exports/ @orders/ @order-lines @returns/ samples @samples")], "^/(orders|order-lines|returns|samples)"],
  "web-specs": [web("specs/ @specs/"), "^/specs"],
  "web-despatch": [web("despatch/ @despatch/ @despatches/"), "^/(despatch|despatches)"],
  "web-trips": [web("trips/ @trips/ freight/"), "^/trips"],
  "web-driver-floor": [web("driver/ delivery/ floor/ forklift/ floor-problems/ @floor @forklift @driver"), "^/(driver|floor|forklift|deliveries)"],
  "web-stock": [web("stock/"), "^/stock"],
  "web-stock-pages": [web("@stock/ tooling/ @tooling/"), "^/(stock|tooling)"],
  "web-invoices": [web("invoices/ @invoices/"), "^/(invoices|despatch)"],
  "web-finance": [web("finance/ @finance/ estimating/ quote-requests/ @quote-requests/ design-requests/ @design-requests/ @customer-requests/"), "^/(finance|supplier-|estimat|quote-requests|design-requests|customer-requests)"],
  "web-setup": [web("setup/ @setup/"), "^/setup"],
  "web-customers": [web("customers/ suppliers/ crm/ complaints/ @customers/ @suppliers/ @complaints/ @crm"), "^/(customers|suppliers|complaints|crm)"],
  "web-reports": [web("dashboard/ charts/ report/ @reports/ @index"), "^/($|reports)"],
  "web-app": [["apps/web/src/routes/", ...web("app/ help/ @")], "^/($|stock$|orders$)"],
  "web-ui": [web(""), "^/(stock|orders|customers|setup)"],
  "web-server": [["apps/web/src/server", "apps/web/src/rpc", "apps/web/src/start", "apps/web/src/router"], "^/($|orders)"],
  "web-lib": [["apps/web/src/"], "^/(orders|quotes|production)"],

  "server-quoting": [server("quoting/QuoteRepo quoting/Price quoting/Quoting quoting/redact quoting/quotes-handlers quoting/approval quoting/Approval quoting/Rates quoting/Fx quoting/Bank quoting/DuePrices quoting/Board quoting/StockSheet quoting/price- quoting/increases quoting/stock-sheets quoting/QuoteTerms quoting/QuoteSets quoting/QuoteEngines")],
  "server-conversion": [server("quoting/ specs/ estimating/ price-changes/ sheet-sizes/")],
  "server-production": [server("production/")],
  "server-purchasing": [server("purchasing/PurchasingRepo purchasing/PurchaseInvoices purchasing/Supplier purchasing/supplier purchasing/Receipt purchasing/redact purchasing/handlers purchasing/invoiceHandlers suppliers/")],
  "server-board": [server("purchasing/ stock/ sheet-")],
  "server-sales": [server("sales/ customers/ status-links/ portal-requests/ design-requests/ quote-requests/ complaints/")],
  "server-transport": [server("transport/ freight/ tooling/ kits/ outwork/ queues/")],
  "server-despatch": [server("despatch/ invoicing/")],
  "server-office": [server("finance/ quickbooks/ mail/ notifications/ history/ watching/ shared/ summaries/ reference/ item-flags/ comments/")],
  "server-imports": [server("orderline-import/ quote-import/ notion-import/ inventory-import/ import-rl-erp special-exports/")],
  "server-rest": [[S]],

  "domain-quote-types": [domain("quoting/types/partition quoting/types/custom quoting/types/lamination quoting/types/kitting quoting/types/sheeter quoting/types/cutter quoting/types/die-")],
  "domain-quote-boxes": [domain("quoting/types/ quoting/common quoting/pallet quoting/board-breaks quoting/stock- quoting/paid-tooling quoting/one-time")],
  "domain-quoting": [domain("quoting/ ItemRebuild QuoteSet QuoteIntake PalletCharge BoardGrades BoardCombination")],
  "domain-quote-production": [domain("Quote PriceBook PriceIncrease Estimating Production JobS CloseOut Item PartitionSheets Ink Spec Kit")],
  "domain-purchasing": [domain("Purchas Board Stock Roll Supplier Sheet Floor Tooling Province Geo Expected Barcode Pallet EmptyPallet Inches PriceUnit PriceChange")],
  "domain-sales": [domain("Sales Order Customer Invoice Finance Despatch Deliver Trip Freight Transport Driver Collection Portal Design Status Complaint")],
  "domain-rest": [[D]],

  "test-server-production": [tests("apps/server/test", "production works-order wo- job booking plan calendar crew floor daily machine kit close-out reorder last-off late")],
  "test-server-quoting": [tests("apps/server/test", "quot price- spec estimating convert item sheet-size board-list fx die tooling")],
  "test-server-purchasing": [tests("apps/server/test", "purchas supplier board stock receipt roll expected goods pallet back-to-back to-order")],
  "test-server-sales": [tests("apps/server/test", "sales order customer invoice despatch ship return credit tax status complaint portal design finance quickbooks")],
  "test-server-rest": [["apps/server/test/"]],
  "test-e2e-quotes": [tests("apps/e2e/tests", "quot price- spec estimat convert item board-list tooling die")],
  "test-e2e-production": [tests("apps/e2e/tests", "production job booking plan floor machine kit close-out forklift print pallet label daily calendar crew works")],
  "test-e2e-purchasing": [tests("apps/e2e/tests", "purchas supplier board stock receipt roll expected goods back-to-back to-order po-")],
  "test-e2e-sales": [tests("apps/e2e/tests", "sales order customer invoice despatch ship return credit tax status complaint portal design finance quickbooks trip deliver driver freight")],
  "test-e2e-rest": [["apps/e2e/"]],
  "test-web-domain": [["apps/web/test/", "packages/domain/test/"]],
};

const SKIP = /routeTree\.gen\.ts$|\.(json|md|png|svg|sql|pdf|woff2?|txt|ico|webmanifest|webp|jpg|csv)$|^(docs|skills|evals|infra|\.github|\.agents|data|tools)\//;
const IN = /^(apps\/(web|server)\/(src|test)|apps\/e2e|packages\/domain)\//;
const lines = (f) => readFileSync(f, "utf8").split("\n").length - 1;
/** Every file of an area, or every area's files, now (new ones too) or at a commit. */
export function filesOf(name, cwd = ".", at) {
  const all = execFileSync("git", at ? ["ls-tree", "-r", "--name-only", at] : ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd, encoding: "utf8", maxBuffer: 1e8 }).trim().split("\n").filter((f) => IN.test(f) && !SKIP.test(f));
  const by = Object.fromEntries(Object.keys(AREAS).map((a) => [a, []]));
  for (const f of new Set(all)) { const a = Object.keys(AREAS).find((n) => AREAS[n][0].some((p) => (typeof p === "string" ? f.startsWith(p) : p.test(f)))); if (a) by[a].push(f); else (by.none ??= []).push(f); }
  return name ? by[name] : by;
}
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("areas.mjs")) {
  process.chdir(execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim());
  const name = process.argv[2];
  if (name && !AREAS[name]) { console.error(`no area ${name}: ${Object.keys(AREAS).join(", ")}`); process.exit(1); }
  if (name) {
    const list = filesOf(name).map((f) => [lines(f), f]).sort((a, b) => b[0] - a[0]);
    for (const [n, f] of list) console.log(`${String(n).padStart(6)}  ${f}`);
    console.log(`${String(list.reduce((s, x) => s + x[0], 0)).padStart(6)}  in ${list.length} files${AREAS[name][1] ? `; its pages: '${AREAS[name][1]}'` : ""}`);
  } else for (const [a, fs] of Object.entries(filesOf())) console.log(`${String(fs.reduce((s, f) => s + lines(f), 0)).padStart(6)} ${String(fs.length).padStart(4)}  ${a}`);
}
