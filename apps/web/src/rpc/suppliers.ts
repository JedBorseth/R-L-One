import { wholeListAtom } from "@/lib/paged-list";
import { codesQuery, queriesOf, RlOneClient } from "@/rpc-client";

export const suppliersKey = "suppliers";

export const suppliersAtom = wholeListAtom(
  "pageSuppliers",
  {},
  { reactivityKeys: [suppliersKey], rowKey: (supplier) => supplier.code },
);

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

export const currenciesAtom = codesQuery("currency");
export const taxCodesAtom = codesQuery("tax_code");
export const buyersAtom = codesQuery("buyer");

export const createSupplierAtom = RlOneClient.mutation("createSupplier");
export const updateSupplierAtom = RlOneClient.mutation("updateSupplier");

export const createSupplierContactAtom = RlOneClient.mutation("createSupplierContact");
export const updateSupplierContactAtom = RlOneClient.mutation("updateSupplierContact");
export const deleteSupplierContactAtom = RlOneClient.mutation("deleteSupplierContact");

export const createSupplierAddressAtom = RlOneClient.mutation("createSupplierAddress");
export const updateSupplierAddressAtom = RlOneClient.mutation("updateSupplierAddress");
export const deleteSupplierAddressAtom = RlOneClient.mutation("deleteSupplierAddress");
