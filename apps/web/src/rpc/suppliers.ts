import { wholeListAtom } from "@/lib/paged-list";
import { codesQuery, queriesOf, RlOneClient } from "@/rpc-client";

/** Mutations that pass this key refetch every supplier query. */
export const suppliersKey = "suppliers";

/** Every supplier, active and inactive, page by page. */
export const suppliersAtom = wholeListAtom(
  "pageSuppliers",
  {},
  { reactivityKeys: [suppliersKey], rowKey: (supplier) => supplier.code },
);

/** Mutations that pass this key refetch one supplier and its contacts and addresses. */
export const supplierKey = (code: string) => `supplier:${code}`;

export const supplierAtom = (code: string) =>
  queriesOf(suppliersKey, supplierKey(code))("getSupplier", { code });

export const supplierContactsAtom = (supplierCode: string) =>
  queriesOf(suppliersKey, supplierKey(supplierCode))("listSupplierContacts", {
    supplierCode,
    limit: 500,
  });

export const supplierAddressesAtom = (supplierCode: string) =>
  queriesOf(suppliersKey, supplierKey(supplierCode))("listSupplierAddresses", {
    supplierCode,
    includeInactive: true,
    limit: 500,
  });

/** Reference codes the supplier forms offer. */
export const currenciesAtom = codesQuery("currency");
export const taxCodesAtom = codesQuery("tax_code");
/** The buyers a supplier can be given (Setup > Codes > Buyers). */
export const buyersAtom = codesQuery("buyer");

export const createSupplierAtom = RlOneClient.mutation("createSupplier");
export const updateSupplierAtom = RlOneClient.mutation("updateSupplier");

export const createSupplierContactAtom = RlOneClient.mutation("createSupplierContact");
export const updateSupplierContactAtom = RlOneClient.mutation("updateSupplierContact");
export const deleteSupplierContactAtom = RlOneClient.mutation("deleteSupplierContact");

export const createSupplierAddressAtom = RlOneClient.mutation("createSupplierAddress");
export const updateSupplierAddressAtom = RlOneClient.mutation("updateSupplierAddress");
export const deleteSupplierAddressAtom = RlOneClient.mutation("deleteSupplierAddress");
