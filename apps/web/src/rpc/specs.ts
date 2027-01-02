import {
  type CustomerCode,
  orderedVersion,
  type SpecSampleMaking,
  type SpecSampleStatus,
  type SpecStatus,
  type SpecSummary,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { pagedQuery, wholeListAtom } from "@/lib/paged-list";
import { RlOneClient } from "@/rpc-client";
import { customerPricesKey } from "./customer-prices";
import { salesOrdersKey } from "./orders";
import { productionKey } from "./production";
import { quotingSetupKey } from "./quoting-setup";

/** Mutations that change specs pass this key so every spec query refetches. */
export const specsKey = "specs";

/** How the catalogue pages (`useInfiniteList("pageSpecs", …)`). */
export const specCataloguePaging = {
  reactivityKeys: [specsKey],
  rowKey: (spec: SpecSummary) => spec.specNo,
};

/** Its US$ prices follow the customer's price list and the selling divisor. */
export const specQuery = (specNo: string, versionNo?: number) =>
  RlOneClient.query("getSpec", versionNo === undefined ? { specNo } : { specNo, versionNo }, {
    reactivityKeys: [specsKey, customerPricesKey, quotingSetupKey],
  });

/** An item as the version orders use; its latest when none is approved. */
export const orderedSpecAtom = Atom.family((specNo: string) =>
  Atom.readable((get) => {
    const latest = get(specQuery(specNo));
    if (!AsyncResult.isSuccess(latest)) return latest;
    const { versionNo, versions } = latest.value;
    const used = orderedVersion(versions) ?? versionNo;
    return used === versionNo ? latest : get(specQuery(latest.value.specNo, used));
  }),
);

/**
 * Every order line of a spec, all versions: its order history. Fetched page by page, however
 * many there are: `listOrderLines` stops at 500 and hands back the earliest due.
 */
export const specOrderLinesQuery = (specNo: string) =>
  wholeListAtom(
    "pageOrderLines",
    { specNo },
    { reactivityKeys: [specsKey, salesOrdersKey], rowKey: (line) => line.id },
  );

/** The catalogue row of one spec, for the names the detail only has ids for. */
export const specSummaryQuery = (specNo: string, archived: boolean) =>
  RlOneClient.query(
    "listSpecs",
    { search: String(specNo), archived, limit: 20 },
    { reactivityKeys: [specsKey] },
  );

/** Items whose number, customer ref, alternate ref or description holds `search`. */
export const itemSearchQuery = (search: string, customerCode: CustomerCode | null) =>
  RlOneClient.query(
    "listSpecs",
    { search, limit: 20, ...(customerCode === null ? {} : { customerCode }) },
    { reactivityKeys: [specsKey] },
  );

/** The unapproved items a member of staff created: "My unapproved specs" on My CRM. */
export const unapprovedSpecsCreatedByQuery = (email: string) =>
  pagedQuery("pageSpecs", { createdBy: email, statuses: ["unapproved"] }, specCataloguePaging);

/** Sample lists refetch on this key after a request is made or answered. */
export const specSamplesKey = "spec-samples";

export interface SpecSamplesFilter {
  readonly quoteNo?: number;
  readonly specNo?: string;
  readonly customerCode?: string;
  readonly status?: SpecSampleStatus;
  readonly making?: SpecSampleMaking;
}

/** Refetches with production too: each sample shows how far its job has got. */
const specSampleKeys = { reactivityKeys: [specSamplesKey, productionKey] };

export const specSamplesQuery = (filter: SpecSamplesFilter) =>
  RlOneClient.query("listSpecSamples", filter, specSampleKeys);

/** The same samples a page at a time, for the Samples screen. */
export const specSamplesList = (filter: SpecSamplesFilter) =>
  pagedQuery("pageSpecSamples", filter, { ...specSampleKeys, rowKey: (sample) => sample.id });

/**
 * Specs whose number, references, description or customer contain `search`, for pickers. With
 * `statuses`, only specs in one of them.
 */
export const specSearchQuery = (
  search: string,
  statuses?: ReadonlyArray<SpecStatus>,
  customerCode?: CustomerCode,
) =>
  RlOneClient.query(
    "pageSpecs",
    {
      ...(search ? { search } : {}),
      ...(statuses ? { statuses } : {}),
      ...(customerCode ? { customerCode } : {}),
      limit: 20,
    },
    { reactivityKeys: [specsKey] },
  );

export const createSpecSampleMutation = RlOneClient.mutation("createSpecSample");
export const updateSpecSampleMutation = RlOneClient.mutation("updateSpecSample");
export const makeSpecSampleMutation = RlOneClient.mutation("makeSpecSample");
export const replySpecSampleMutation = RlOneClient.mutation("replySpecSample");
export const sendSpecSampleMutation = RlOneClient.mutation("sendSpecSample");

/** A sent sample's packing slip. */
export const samplePackingSlipQuery = (id: number) =>
  RlOneClient.query("getSamplePackingSlip", { id }, { reactivityKeys: [specSamplesKey] });

/** A spec's history: copies, moves, archiving and restoring. */
export const specEventsQuery = (specNo: string) =>
  RlOneClient.query("listSpecEvents", { specNo }, { reactivityKeys: [specsKey] });

export const cloneSpecMutation = RlOneClient.mutation("cloneSpec");
export const moveSpecMutation = RlOneClient.mutation("moveSpec");
/** A new number for an item, every version with it (managers and admins). */
export const renumberSpecMutation = RlOneClient.mutation("renumberSpec");
export const archiveSpecMutation = RlOneClient.mutation("archiveSpec");
export const previewSpecArchiveMutation = RlOneClient.lookup("previewSpecArchive");
export const archiveOldSpecsMutation = RlOneClient.mutation("archiveOldSpecs");

/** The minimum order value of each quantity break, in place at any status. */
export const setSpecMinOrderValuesMutation = RlOneClient.mutation("setSpecMinOrderValues");

/** What each pallet costs the customer, in place at any status. */
export const setSpecPalletPriceMutation = RlOneClient.mutation("setSpecPalletPrice");

/**
 * Existing items by their pallet charge against the default pallet price (Setup › Quoting rates
 * › Pallet prices › Apply to items).
 */
export const itemPalletChargeCountsAtom = RlOneClient.query("countItemPalletCharges", undefined, {
  reactivityKeys: [specsKey, quotingSetupKey],
});

/** Gives existing items the default pallet price: only those with none, or all of them. */
export const applyItemPalletChargeMutation = RlOneClient.mutation("applyItemPalletCharge");

export const setSpecPotentialValueMutation = RlOneClient.mutation("setSpecPotentialValue");

export const setSpecCustomsMutation = RlOneClient.mutation("setSpecCustoms");
export const setSpecOrderingMutation = RlOneClient.mutation("setSpecOrdering");

/** Record where a die or plate is kept; pass `[specsKey, productionKey]` so job sheets refetch. */
export const setToolLocationMutation = RlOneClient.mutation("setToolLocation");

/* The spec editor: design, status, versions, route, price breaks and charges. */
export const createSpecMutation = RlOneClient.mutation("createSpec");
export const updateSpecVersionMutation = RlOneClient.mutation("updateSpecVersion");
export const setSpecStatusMutation = RlOneClient.mutation("setSpecStatus");
export const raiseSpecVersionMutation = RlOneClient.mutation("raiseSpecVersion");
export const markSpecCheckedMutation = RlOneClient.mutation("markSpecChecked");
/** Pass `[specsKey, stockKey]`: the stock screens show the parts it moves between. */
export const moveSpecVersionStockMutation = RlOneClient.mutation("moveSpecVersionStock");
export const setSpecRouteMutation = RlOneClient.mutation("setSpecRoute");
export const setSpecQtyBreaksMutation = RlOneClient.mutation("setSpecQtyBreaks");
export const setSpecChargesMutation = RlOneClient.mutation("setSpecCharges");

/** Pallet types, for a spec's packing. */
export const palletTypesAtom = RlOneClient.query("listReferenceCodes", { kind: "pallet_type" });

/** A spec version's costing inputs (saved, or worked out from its design when `fresh`). */
export const specCostingQuery = (specNo: string, versionNo: number, fresh = false) =>
  RlOneClient.query(
    "getSpecCosting",
    { specNo, versionNo, ...(fresh ? { fresh } : {}) },
    { reactivityKeys: [specsKey] },
  );
export const costSpecMutation = RlOneClient.mutation("costSpec");

/** Classifications (Setup > Codes), for a spec's classification. */
export const classificationsAtom = RlOneClient.query("listReferenceCodes", {
  kind: "classification",
});

/** A spec's document list refetches on this key after one is added, changed or removed. */
export const specDocumentsKey = "spec-documents";

export const specDocumentsQuery = (specNo: string) =>
  RlOneClient.query("listSpecDocuments", { specNo }, { reactivityKeys: [specDocumentsKey] });

export const addSpecDocumentMutation = RlOneClient.mutation("addSpecDocument");
export const updateSpecDocumentMutation = RlOneClient.mutation("updateSpecDocument");
export const removeSpecDocumentMutation = RlOneClient.mutation("removeSpecDocument");

/** Marks an item converted by AI as checked. */
export const markSpecAiReviewedMutation = RlOneClient.mutation("markSpecAiReviewed");

/** Items of exactly this size, any customer's: the hint in the quote editor. */
export const sameSizeItemsAtom = (size: {
  readonly length16ths: number;
  readonly width16ths: number;
  readonly depth16ths: number;
}) =>
  RlOneClient.query(
    "searchSpecsBySize",
    { ...size, tolerance16ths: 0, limit: 50 },
    { reactivityKeys: [specsKey] },
  );
