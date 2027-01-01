import type {
  CreateDespatchPayload,
  CustomerCode,
  DespatchableLine,
  DespatchSummary,
  IsoDate,
  OrderLinePallets,
  SalesOrderLine,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { type PagedPayload, wholeListAtom } from "@/lib/paged-list";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

/**
 * Queries and mutations behind the Despatch screen. A despatch takes stock off pallets and
 * raises an invoice, so creating one refetches the stock screen too (`stockKey`).
 */
export const despatchKey = "despatch";

const keys = { reactivityKeys: [despatchKey] };

/** A despatchable line's key: an order line, or one call-off instalment of it. */
export const despatchableKey = (line: {
  readonly salesOrderLineId: number;
  readonly callOffId: number | null;
}) => `${line.salesOrderLineId}:${line.callOffId ?? ""}`;

/**
 * Every open order line with stock that can ship against it, page by page: everyone's, or
 * those `follow` narrows it to (`followPayload`).
 */
export const despatchableLinesAtom = (
  follow: Pick<
    PagedPayload<"pageDespatchableLines">,
    "repCode" | "myCustomers" | "starredOnly"
  > = {},
) => wholeListAtom("pageDespatchableLines", follow, { ...keys, rowKey: despatchableKey });

/** Stands in for `despatchableLinesAtom` where it isn't shown: no request. */
export const noDespatchableLinesAtom: Atom.Atom<
  AsyncResult.AsyncResult<ReadonlyArray<DespatchableLine>, never>
> = Atom.make(AsyncResult.success([]));

/** Every open order line, page by page, for the value of what is ready to ship. */
export const outstandingOrderLinesAtom = wholeListAtom(
  "pageOrderLines",
  { outstandingOnly: true },
  { ...keys, rowKey: (line) => line.id },
);

/** Stands in for `outstandingOrderLinesAtom` for staff who can't see prices: no request. */
export const noOrderLinesAtom: Atom.Atom<
  AsyncResult.AsyncResult<ReadonlyArray<SalesOrderLine>, never>
> = Atom.make(AsyncResult.success([]));

/** How the despatch history pages (`useInfiniteList("pageDespatches", …)`). */
export const despatchHistoryPaging = {
  ...keys,
  rowKey: (despatch: DespatchSummary) => despatch.despatchNo,
};

/** Every confirmed despatch dated between two days, page by page: the week's figures. */
export const confirmedDespatchesAtom = (from: string, to: string) =>
  wholeListAtom(
    "pageDespatches",
    { from: from as IsoDate, to: to as IsoDate, statuses: ["confirmed"] },
    despatchHistoryPaging,
  );

/** The pallets these order lines can ship from, and where each is. */
export const linePalletsAtom = (salesOrderLineIds: ReadonlyArray<number>, draftNo?: number) =>
  RlOneClient.query(
    "listLinePallets",
    {
      salesOrderLineIds: [...new Set(salesOrderLineIds)],
      ...(draftNo === undefined ? {} : { draftNo }),
    },
    { reactivityKeys: [despatchKey, stockKey] },
  );

/** Stands in for `linePalletsAtom` where no line ships from stock: no request. */
export const noLinePalletsAtom: Atom.Atom<
  AsyncResult.AsyncResult<ReadonlyArray<OrderLinePallets>, never>
> = Atom.make(AsyncResult.success([]));

/** One despatch note with its lines and delivery address. */
export const despatchAtom = (despatchNo: number) =>
  RlOneClient.query("getDespatch", { despatchNo }, keys);

/** The newest shipped BOLs with this BOL, invoice or customer PO number in them. */
export const bolSearchQuery = (customerCode: string | undefined, search: string) =>
  RlOneClient.query(
    "pageDespatches",
    {
      statuses: ["confirmed"],
      ...(customerCode === undefined ? {} : { customerCode }),
      ...(search === "" ? {} : { search }),
      limit: 20,
    },
    keys,
  );

/** The shipped BOLs of one order. */
export const orderBolsQuery = (orderNo: number, customerCode: string | undefined) =>
  RlOneClient.query(
    "pageDespatches",
    {
      statuses: ["confirmed"],
      orderNo,
      ...(customerCode === undefined ? {} : { customerCode }),
      limit: 20,
    },
    keys,
  );

export const createDespatchAtom = RlOneClient.mutation("createDespatch");

/** Cancel a despatch: stock back on its pallets, its lines reopened, its pending invoice void. */
/** Moves order lines or call-offs to a new due date, with why. */
export const rescheduleDeliveriesAtom = RlOneClient.mutation("rescheduleDeliveries");
export const cancelDespatchAtom = RlOneClient.mutation("cancelDespatch");

/** The customer being despatched to, as a shipper sees it: terms, instructions, addresses. */
export const shippingCustomerAtom = (code: string) =>
  RlOneClient.query(
    "getShippingCustomer",
    { customerCode: code as CustomerCode },
    { reactivityKeys: [despatchKey], timeToLive: "1 minute" },
  );

/** What the invoice of a shipment about to be made comes to. */
export const despatchInvoicePreviewAtom = (shipment: CreateDespatchPayload) =>
  RlOneClient.query("previewDespatchInvoice", shipment, {
    reactivityKeys: [despatchKey],
    timeToLive: "1 minute",
  });

/** The customer's active delivery addresses, to despatch somewhere else than the order says. */
export const despatchAddressesAtom = (code: string) =>
  RlOneClient.query(
    "listDeliveryAddresses",
    { customerCode: code as CustomerCode },
    { reactivityKeys: [despatchKey], timeToLive: "1 minute" },
  );

/** Print a despatch note blind (without RL Packaging's details), or not. */
export const setDespatchBlindAtom = RlOneClient.mutation("setDespatchBlind");

/** Fix a BOL's ship date, pallets, weights, volume or notes without cancelling it. */
export const correctDespatchAtom = RlOneClient.mutation("correctDespatch");

/** Change how a despatch goes: its delivery method, window, freight terms, call-ahead, carrier. */
export const setDespatchDeliveryAtom = RlOneClient.mutation("setDespatchDelivery");

/** A delivery problem needs nothing more, or is open again. Its invoice warns while it is open. */
export const deliveryProblemKeys = [despatchKey, "invoices"];
export const resolveDeliveryProblemAtom = RlOneClient.mutation("resolveDeliveryProblem");

/** A customer pickup is packed and waiting, or is not after all. */
export const setReadyForPickupAtom = RlOneClient.mutation("setReadyForPickup");

/** Upload (or replace) a despatch's signed proof of delivery. */
export const uploadProofOfDeliveryAtom = RlOneClient.mutation("uploadProofOfDelivery");

/** One BOL, asked for by hand: matching dropped scans to their BOLs. */
export const lookUpDespatchAtom = RlOneClient.lookup("getDespatch");

/** The signed copies of some BOLs are kept on paper, or are not after all. */
export const setProofOnFileAtom = RlOneClient.mutation("setProofOnFile");

/** Show an uploaded proof of delivery on the customer's order-status page, or take it off. */
export const setProofForCustomerAtom = RlOneClient.mutation("setProofForCustomer");

/**
 * Email the customer's copy of a proof of delivery from orders@ now (docs/email.md, "Proof of
 * delivery").
 */
export const emailProofOfDeliveryAtom = RlOneClient.mutation("emailProofOfDelivery");

/** A despatch's proof of delivery with its content; loaded only when someone opens it. */
export const proofOfDeliveryAtom = (despatchNo: number) =>
  RlOneClient.query("getProofOfDelivery", { despatchNo }, { ...keys, timeToLive: "1 minute" });

/**
 * The signed BOLs of `despatchNos` (joined with commas) as the customers may be sent them (no
 * driver's photo or note), to go with their invoices, by BOL number. A BOL with none to send is
 * left out. Fetched a few at a time: each is a scan or a photo.
 */
export const customerProofsAtom = Atom.family((despatchNos: string) =>
  RlOneClient.runtime.factory
    .withReactivity([despatchKey])(
      RlOneClient.runtime.atom(
        Effect.gen(function* () {
          const client = yield* RlOneClient;
          const found = yield* Effect.forEach(
            despatchNos.split(",").map(Number),
            (despatchNo) =>
              client("getProofOfDelivery", { despatchNo, forCustomer: true }).pipe(
                Effect.map((proof) => [[despatchNo, proof] as const]),
                Effect.catchTag("NotFound", () => Effect.succeed([])),
              ),
            { concurrency: 4 },
          );
          return new Map(found.flat());
        }),
      ),
    )
    .pipe(Atom.setIdleTTL("1 minute")),
);

/** The signed receipt of a delivery record that was changed since; loaded only when opened. */
export const pastReceiptAtom = (despatchNo: number, pastDeliveryId: number) =>
  RlOneClient.query(
    "getPastReceipt",
    { despatchNo, pastDeliveryId },
    { ...keys, timeToLive: "1 minute" },
  );

/** Open order lines planned on one trip for one customer, to despatch the trip's drops. */
export const tripDespatchableLinesAtom = (tripNo: number, customerCode: string) =>
  wholeListAtom(
    "pageDespatchableLines",
    { tripNo, customerCode: customerCode as CustomerCode },
    { ...keys, rowKey: despatchableKey },
  );

/**
 * One customer's open order lines that can ship now: what a planning view's Ship button offers
 * (Trello card 83).
 */
export const customerDespatchableLinesAtom = (customerCode: string) =>
  wholeListAtom(
    "pageDespatchableLines",
    { customerCode: customerCode as CustomerCode },
    { ...keys, rowKey: despatchableKey },
  );

/** Draft despatch notes still to confirm, by date. */
export const openDraftsAtom = wholeListAtom(
  "pageDraftDespatches",
  {},
  { ...keys, rowKey: (draft) => draft.draftNo },
);

/** One draft despatch note with its lines. */
export const draftDespatchAtom = (draftNo: number) =>
  RlOneClient.query("getDraftDespatch", { draftNo }, keys);

/** Save the despatch as a draft note: no stock moves and nothing is invoiced. */
export const createDraftDespatchAtom = RlOneClient.mutation("createDraftDespatch");

/** Confirm a draft: the real despatch, its stock and its invoice. */
export const confirmDraftDespatchAtom = RlOneClient.mutation("confirmDraftDespatch");

export const cancelDraftDespatchAtom = RlOneClient.mutation("cancelDraftDespatch");

/** Record that a draft note was printed (its Print button). */
export const markDraftDespatchPrintedAtom = RlOneClient.mutation("markDraftDespatchPrinted");
