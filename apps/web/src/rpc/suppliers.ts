import { RlOneClient } from "@/rpc-client";

/** Mutations that pass this key refetch every supplier query. */
export const suppliersKey = "suppliers";

/** Every supplier, active and inactive (the server caps a page at 500). */
export const suppliersAtom = RlOneClient.query(
  "listSuppliers",
  { limit: 500 },
  { reactivityKeys: [suppliersKey] },
);

export const supplierAtom = (code: string) =>
  RlOneClient.query(
    "getSupplier",
    { code },
    { reactivityKeys: [suppliersKey, `supplier:${code}`] },
  );

export const supplierContactsAtom = (supplierCode: string) =>
  RlOneClient.query(
    "listSupplierContacts",
    { supplierCode, limit: 500 },
    { reactivityKeys: [suppliersKey, `supplier:${supplierCode}`] },
  );

export const supplierAddressesAtom = (supplierCode: string) =>
  RlOneClient.query(
    "listSupplierAddresses",
    { supplierCode, includeInactive: true, limit: 500 },
    { reactivityKeys: [suppliersKey, `supplier:${supplierCode}`] },
  );

/** Reference codes the supplier forms offer. */
export const currenciesAtom = RlOneClient.query("listReferenceCodes", { kind: "currency" });
export const taxCodesAtom = RlOneClient.query("listReferenceCodes", { kind: "tax_code" });

export const createSupplierAtom = RlOneClient.mutation("createSupplier");
export const updateSupplierAtom = RlOneClient.mutation("updateSupplier");
