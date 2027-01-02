import type { PriceIncrease, PriceIncreaseDraft } from "@rl-one/domain";
import { customerPricesKey } from "@/rpc/customer-prices";
import { salesOrdersKey } from "@/rpc/orders";
import { priceBookKey, priceBooksKey } from "@/rpc/price-books";
import { quotingSetupKey } from "@/rpc/quoting-setup";
import { specsKey } from "@/rpc/specs";
import { queriesOf, RlOneClient } from "@/rpc-client";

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

/** Queries about one increase, which may refetch on other keys too. */
const increaseQuery = (id: number, ...alsoOn: ReadonlyArray<string>) =>
  queriesOf(priceIncreasesKey, `priceIncrease:${id}`, ...alsoOn);

export const priceIncreasesAtom = queriesOf(priceIncreasesKey)("listPriceIncreases", {});

export const priceIncreaseImpactAtom = (id: number) =>
  increaseQuery(id)("priceIncreaseImpact", { id });

/** Active price books, for a supplier increase's book. */
export const priceBooksForIncreasesAtom = queriesOf(priceBooksKey, quotingSetupKey)(
  "listPriceBooks",
  {},
);

/** The letter to each customer (or one customer) a customer increase covers. */
export const priceIncreaseLettersQuery = (id: number, customerCode?: string) =>
  increaseQuery(
    id,
    specsKey,
    customerPricesKey,
  )("priceIncreaseLetters", customerCode === undefined ? { id } : { id, customerCode });

/** Order lines priced at an increase, or rolled back from it. */
export const priceIncreaseLinesQuery = (id: number) =>
  increaseQuery(id, salesOrdersKey)("listOrderLines", { priceIncreaseId: id, limit: 500 });

/** Open order lines entered before an increase that it has still to raise. */
export const waitingLinesQuery = (id: number) =>
  increaseQuery(id, salesOrdersKey)("listIncreaseOrderLines", { increaseId: id });

/** The same for every increase, for the notice on the list of increases. */
export const allWaitingLinesAtom = queriesOf(priceIncreasesKey, salesOrdersKey)(
  "listIncreaseOrderLines",
  {},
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
  queriesOf(specsKey)("listSpecs", { limit, ...(search === "" ? {} : { search }) });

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
