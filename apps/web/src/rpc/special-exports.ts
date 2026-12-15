import { RlOneClient } from "@/rpc-client";

/**
 * The Special Routines exports (`SpecialExportRpcs`): each returns a CSV file to save. They
 * are reads run on demand, so they leave the cached screens fresh.
 */
export const exportSpecificationsLookup = RlOneClient.lookup("exportSpecifications");
export const exportCustomerContactsLookup = RlOneClient.lookup("exportCustomerContacts");
export const exportSupplierContactsLookup = RlOneClient.lookup("exportSupplierContacts");
export const exportMarketingContactsLookup = RlOneClient.lookup("exportMarketingContacts");

/** The sectors accounts are grouped by, for the marketing export's filter. */
export const sectorChoicesAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "sector", limit: 500 },
  { timeToLive: "5 minutes" },
);
