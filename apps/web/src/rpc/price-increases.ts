import type { PriceIncrease, PriceIncreaseDraft } from "@rl-one/domain";
import { customerPricesKey } from "@/rpc/customer-prices";
import { salesOrdersKey } from "@/rpc/orders";
import { priceBookKey, priceBooksKey } from "@/rpc/price-books";
import { quotingSetupKey } from "@/rpc/quoting-setup";
import { specsKey } from "@/rpc/specs";
import { RlOneClient } from "@/rpc-client";

/**
 * Atoms for the price increases screen (docs/quoting.md, "Price increases"). Applying or
 * undoing an increase changes price books (supplier) or selling prices (customer), so those
 * mutations also pass the quoting setup and price book keys.
 */

export const priceIncreasesKey = "priceIncreases";

/**
 * Keys applying or undoing an increase passes: the increases, the quoting setup, the price
 * book list and, for a supplier increase, that book's history (Setup › Board prices), and the
 * specs and customer price lists whose prices a customer increase changes.
 */
export const priceChangeKeys = (increase: PriceIncrease) => [
  priceIncreasesKey,
  `priceIncrease:${increase.id}`,
  quotingSetupKey,
  priceBooksKey,
  ...(increase.kind === "supplier" && increase.bookCode ? [priceBookKey(increase.bookCode)] : []),
  specsKey,
  customerPricesKey,
  salesOrdersKey,
];

export const priceIncreasesAtom = RlOneClient.query(
  "listPriceIncreases",
  {},
  { reactivityKeys: [priceIncreasesKey] },
);

export const priceIncreaseImpactAtom = (id: number) =>
  RlOneClient.query(
    "priceIncreaseImpact",
    { id },
    { reactivityKeys: [priceIncreasesKey, `priceIncrease:${id}`] },
  );

/** Active price books, for a supplier increase's book. */
export const priceBooksForIncreasesAtom = RlOneClient.query(
  "listPriceBooks",
  {},
  { reactivityKeys: [priceBooksKey, quotingSetupKey] },
);

/** The letter to each customer (or one customer) a customer increase covers. */
export const priceIncreaseLettersQuery = (id: number, customerCode?: string) =>
  RlOneClient.query(
    "priceIncreaseLetters",
    customerCode === undefined ? { id } : { id, customerCode },
    { reactivityKeys: [priceIncreasesKey, `priceIncrease:${id}`, specsKey, customerPricesKey] },
  );

/** Order lines priced at an increase, or rolled back from it. */
export const priceIncreaseLinesQuery = (id: number) =>
  RlOneClient.query(
    "listOrderLines",
    { priceIncreaseId: id, limit: 500 },
    { reactivityKeys: [priceIncreasesKey, `priceIncrease:${id}`, salesOrdersKey] },
  );

/** Open order lines entered before an increase that it has still to raise. */
export const waitingLinesQuery = (id: number) =>
  RlOneClient.query(
    "listIncreaseOrderLines",
    { increaseId: id },
    { reactivityKeys: [priceIncreasesKey, `priceIncrease:${id}`, salesOrdersKey] },
  );

/** The same for every increase, for the notice on the list of increases. */
export const allWaitingLinesAtom = RlOneClient.query(
  "listIncreaseOrderLines",
  {},
  { reactivityKeys: [priceIncreasesKey, salesOrdersKey] },
);

export const raiseOrderLinePricesMutation = RlOneClient.mutation("raiseOrderLinePrices");
export const keepOrderLinePricesMutation = RlOneClient.mutation("keepOrderLinePrices");

export const savePriceIncreaseMutation = RlOneClient.mutation("savePriceIncrease");
export const deletePriceIncreaseMutation = RlOneClient.mutation("deletePriceIncrease");
export const applyPriceIncreaseMutation = RlOneClient.mutation("applyPriceIncrease");
export const undoPriceIncreaseMutation = RlOneClient.mutation("undoPriceIncrease");

/**
 * One page of specs, called on demand (not a live query): the "customers with live specs"
 * helper pages through live and approved specs to find their customers.
 */
export const specPageCall = RlOneClient.lookup("listSpecs");

/** Items to leave out of an increase, by number, reference or description. */
export const itemsToExcludeQuery = (search: string, limit: number) =>
  RlOneClient.query(
    "listSpecs",
    { limit, ...(search === "" ? {} : { search }) },
    { reactivityKeys: [specsKey] },
  );

/** What a saved draft says, for `savePriceIncrease` to check that nobody has changed it since. */
export const seenDraft = (i: PriceIncrease): PriceIncreaseDraft => ({
  kind: i.kind,
  name: i.name,
  effectiveDate: i.effectiveDate,
  defaultPct: i.defaultPct,
  bookCode: i.bookCode,
  recordOnly: i.recordOnly,
  includeSetup: i.includeSetup,
  notes: i.notes,
  customers: i.customers,
  gradeIds: i.gradeIds,
  rounding: i.rounding,
  styleNo: i.styleNo,
  productType: i.productType,
  specStatus: i.specStatus,
  stockedOnly: i.stockedOnly,
  raisedBefore: i.raisedBefore,
  includeProspects: i.includeProspects,
  excludeItems: i.excludeItems,
  excludeGrades: i.excludeGrades,
});
