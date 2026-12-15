import type { CustomerCode, SalesOrderLine } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { RlOneClient } from "@/rpc-client";

/**
 * Queries and mutations behind the Despatch screen. A despatch takes stock off pallets and
 * raises an invoice, so creating one refetches the stock screen too (`stockKey`).
 */
export const despatchKey = "despatch";

const keys = { reactivityKeys: [despatchKey] };

/** Open order lines with stock that can ship against them. */
export const despatchableLinesAtom = RlOneClient.query(
  "listDespatchableLines",
  { limit: 500 },
  keys,
);

/** Open order lines, for the value of what is ready to ship (price per unit). */
export const outstandingOrderLinesAtom = RlOneClient.query(
  "listOrderLines",
  { outstandingOnly: true, limit: 500 },
  keys,
);

/** Stands in for `outstandingOrderLinesAtom` for staff who can't see prices: no request. */
export const noOrderLinesAtom: Atom.Atom<
  AsyncResult.AsyncResult<ReadonlyArray<SalesOrderLine>, never>
> = Atom.make(AsyncResult.success([]));

/** Despatch notes, newest first. */
export const despatchesAtom = RlOneClient.query("listDespatches", { limit: 500 }, keys);

/** One despatch note with its lines and delivery address. */
export const despatchAtom = (despatchNo: number) =>
  RlOneClient.query("getDespatch", { despatchNo }, keys);

export const createDespatchAtom = RlOneClient.mutation("createDespatch");

/** Cancel a despatch: stock back on its pallets, its lines reopened, its pending invoice void. */
export const cancelDespatchAtom = RlOneClient.mutation("cancelDespatch");

/** The customer being despatched to, for its credit status (on stop is refused). */
export const despatchCustomerAtom = (code: string) =>
  RlOneClient.query(
    "getCustomer",
    { code: code as CustomerCode },
    { reactivityKeys: [despatchKey], timeToLive: "1 minute" },
  );

/** The customer's active delivery addresses, to despatch somewhere else than the order says. */
export const despatchAddressesAtom = (code: string) =>
  RlOneClient.query(
    "listDeliveryAddresses",
    { customerCode: code as CustomerCode },
    { reactivityKeys: [despatchKey], timeToLive: "1 minute" },
  );

/** Print a despatch note blind (without RL Packaging's details), or not. */
export const setDespatchBlindAtom = RlOneClient.mutation("setDespatchBlind");

/** Change how a despatch goes: its delivery method, window, freight terms, call-ahead, carrier. */
export const setDespatchDeliveryAtom = RlOneClient.mutation("setDespatchDelivery");

/** Upload (or replace) a despatch's signed proof of delivery. */
export const uploadProofOfDeliveryAtom = RlOneClient.mutation("uploadProofOfDelivery");

/** A despatch's proof of delivery with its content; loaded only when someone opens it. */
export const proofOfDeliveryAtom = (despatchNo: number) =>
  RlOneClient.query("getProofOfDelivery", { despatchNo }, { ...keys, timeToLive: "1 minute" });

/** Open order lines planned on one trip for one customer, to despatch the trip's drops. */
export const tripDespatchableLinesAtom = (tripNo: number, customerCode: string) =>
  RlOneClient.query(
    "listDespatchableLines",
    { tripNo, customerCode: customerCode as CustomerCode, limit: 500 },
    keys,
  );

/** Draft despatch notes still to confirm, by date. */
export const openDraftsAtom = RlOneClient.query("listDraftDespatches", { limit: 500 }, keys);

/** One draft despatch note with its lines. */
export const draftDespatchAtom = (draftNo: number) =>
  RlOneClient.query("getDraftDespatch", { draftNo }, keys);

/** Save the despatch as a draft note: no stock moves and nothing is invoiced. */
export const createDraftDespatchAtom = RlOneClient.mutation("createDraftDespatch");

/** Confirm a draft: the real despatch, its stock and its invoice. */
export const confirmDraftDespatchAtom = RlOneClient.mutation("confirmDraftDespatch");

export const cancelDraftDespatchAtom = RlOneClient.mutation("cancelDraftDespatch");
