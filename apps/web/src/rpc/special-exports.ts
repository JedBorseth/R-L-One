import { codesQuery, RlOneClient } from "@/rpc-client";

/** The Special Routines exports, each a CSV file: lookups, so the cached screens stay fresh. */
export const exportSpecificationsLookup = RlOneClient.lookup("exportSpecifications");
export const exportCustomerContactsLookup = RlOneClient.lookup("exportCustomerContacts");
export const exportSupplierContactsLookup = RlOneClient.lookup("exportSupplierContacts");
export const exportMarketingContactsLookup = RlOneClient.lookup("exportMarketingContacts");

export const sectorChoicesAtom = codesQuery("sector");
