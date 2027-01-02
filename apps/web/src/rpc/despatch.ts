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
import { queriesOf, RlOneClient } from "@/rpc-client";

/** A despatch moves stock and raises an invoice, so creating one refetches the stock screen too. */
export const despatchKey = "despatch";

const keys = { reactivityKeys: [despatchKey] };

export const despatchableKey = (line: {
  readonly salesOrderLineId: number;
  readonly callOffId: number | null;
}) => `${line.salesOrderLineId}:${line.callOffId ?? ""}`;

/** Every open order line with stock that can ship: everyone's, or those `follow` narrows it to. */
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

/** For the value of what is ready to ship. */
export const outstandingOrderLinesAtom = wholeListAtom(
  "pageOrderLines",
  { outstandingOnly: true },
  { ...keys, rowKey: (line) => line.id },
);

/** Stands in for `outstandingOrderLinesAtom` for staff who can't see prices: no request. */
export const noOrderLinesAtom: Atom.Atom<
  AsyncResult.AsyncResult<ReadonlyArray<SalesOrderLine>, never>
> = Atom.make(AsyncResult.success([]));

export const despatchHistoryPaging = {
  ...keys,
  rowKey: (despatch: DespatchSummary) => despatch.despatchNo,
};

export const confirmedDespatchesAtom = (from: string, to: string) =>
  wholeListAtom(
    "pageDespatches",
    { from: from as IsoDate, to: to as IsoDate, statuses: ["confirmed"] },
    despatchHistoryPaging,
  );

/** The pallets these order lines can ship from, and where each is. */
export const linePalletsAtom = (salesOrderLineIds: ReadonlyArray<number>, draftNo?: number) =>
  queriesOf(despatchKey, stockKey)("listLinePallets", {
    salesOrderLineIds: [...new Set(salesOrderLineIds)],
    ...(draftNo === undefined ? {} : { draftNo }),
  });

/** Stands in for `linePalletsAtom` where no line ships from stock: no request. */
export const noLinePalletsAtom: Atom.Atom<
  AsyncResult.AsyncResult<ReadonlyArray<OrderLinePallets>, never>
> = Atom.make(AsyncResult.success([]));

const query = queriesOf(despatchKey);

export const despatchAtom = (despatchNo: number) => query("getDespatch", { despatchNo });

/** The newest shipped BOLs with this BOL, invoice or customer PO number in them. */
export const bolSearchQuery = (customerCode: string | undefined, search: string) =>
  query("pageDespatches", {
    statuses: ["confirmed"],
    ...(customerCode === undefined ? {} : { customerCode }),
    ...(search === "" ? {} : { search }),
    limit: 20,
  });

export const orderBolsQuery = (orderNo: number, customerCode: string | undefined) =>
  query("pageDespatches", {
    statuses: ["confirmed"],
    orderNo,
    ...(customerCode === undefined ? {} : { customerCode }),
    limit: 20,
  });

export const createDespatchAtom = RlOneClient.mutation("createDespatch");

/** Moves order lines or call-offs to a new due date, with why. */
export const rescheduleDeliveriesAtom = RlOneClient.mutation("rescheduleDeliveries");
export const cancelDespatchAtom = RlOneClient.mutation("cancelDespatch");

/** The customer being despatched to, as a shipper sees it: terms, instructions, addresses. */
export const shippingCustomerAtom = (code: string) =>
  query("getShippingCustomer", { customerCode: code as CustomerCode }, { timeToLive: "1 minute" });

export const despatchInvoicePreviewAtom = (shipment: CreateDespatchPayload) =>
  query("previewDespatchInvoice", shipment, { timeToLive: "1 minute" });

export const despatchAddressesAtom = (code: string) =>
  query(
    "listDeliveryAddresses",
    { customerCode: code as CustomerCode },
    { timeToLive: "1 minute" },
  );

export const setDespatchBlindAtom = RlOneClient.mutation("setDespatchBlind");

export const correctDespatchAtom = RlOneClient.mutation("correctDespatch");

export const setDespatchDeliveryAtom = RlOneClient.mutation("setDespatchDelivery");

/** A delivery problem needs nothing more, or is open again. Its invoice warns while it is open. */
export const deliveryProblemKeys = [despatchKey, "invoices"];
export const resolveDeliveryProblemAtom = RlOneClient.mutation("resolveDeliveryProblem");

export const setReadyForPickupAtom = RlOneClient.mutation("setReadyForPickup");

export const uploadProofOfDeliveryAtom = RlOneClient.mutation("uploadProofOfDelivery");

/** One BOL, asked for by hand: matching dropped scans to their BOLs. */
export const lookUpDespatchAtom = RlOneClient.lookup("getDespatch");

export const setProofOnFileAtom = RlOneClient.mutation("setProofOnFile");

export const setProofForCustomerAtom = RlOneClient.mutation("setProofForCustomer");

export const emailProofOfDeliveryAtom = RlOneClient.mutation("emailProofOfDelivery");

export const proofOfDeliveryAtom = (despatchNo: number) =>
  query("getProofOfDelivery", { despatchNo }, { timeToLive: "1 minute" });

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
  query("getPastReceipt", { despatchNo, pastDeliveryId }, { timeToLive: "1 minute" });

/** Open order lines planned on one trip for one customer, to despatch the trip's drops. */
export const tripDespatchableLinesAtom = (tripNo: number, customerCode: string) =>
  wholeListAtom(
    "pageDespatchableLines",
    { tripNo, customerCode: customerCode as CustomerCode },
    { ...keys, rowKey: despatchableKey },
  );

/** One customer's open order lines that can ship now: a planning view's Ship button. */
export const customerDespatchableLinesAtom = (customerCode: string) =>
  wholeListAtom(
    "pageDespatchableLines",
    { customerCode: customerCode as CustomerCode },
    { ...keys, rowKey: despatchableKey },
  );

export const openDraftsAtom = wholeListAtom(
  "pageDraftDespatches",
  {},
  { ...keys, rowKey: (draft) => draft.draftNo },
);

export const draftDespatchAtom = (draftNo: number) => query("getDraftDespatch", { draftNo });

export const createDraftDespatchAtom = RlOneClient.mutation("createDraftDespatch");

export const confirmDraftDespatchAtom = RlOneClient.mutation("confirmDraftDespatch");

export const cancelDraftDespatchAtom = RlOneClient.mutation("cancelDraftDespatch");

export const markDraftDespatchPrintedAtom = RlOneClient.mutation("markDraftDespatchPrinted");
