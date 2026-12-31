import type { CustomerCode, CustomerSummary } from "@rl-one/domain";
import { firstPageAtom, wholeListAtom } from "@/lib/paged-list";
import { orderBookPaging } from "@/rpc/orders";
import { provinceTaxKey } from "@/rpc/setup";
import { RlOneClient } from "@/rpc-client";

/**
 * Atoms for the customer screens. Mutations pass the matching reactivity keys so the
 * lists and the record page refetch: `customers` for the list, and the per-account keys
 * for one customer's record, contacts and so on.
 */

/** The account list refetches on this key (shared with the original `customersKey`). */
export const customersListKey = "customers";

/** Every CRM task list (the CRM screen) refetches on this key. */
export const crmTasksKey = "crm-tasks";

/** Keys of one account's record page. */
export const customerKeys = (code: string) => ({
  record: `customer:${code}`,
  contacts: `customer:${code}:contacts`,
  addresses: `customer:${code}:addresses`,
  tasks: `customer:${code}:tasks`,
  activities: `customer:${code}:activities`,
});

/** Every account, newest first, loaded page by page (`wholeListAtom`). */
export const customerListAtom = wholeListAtom(
  "pageCustomers",
  {},
  { reactivityKeys: [customersListKey], rowKey: (c) => c.code },
);

/** How the customer list pages (`useInfiniteList("pageCustomers", …)`). */
export const customerListPaging = {
  reactivityKeys: [customersListKey],
  rowKey: (customer: CustomerSummary) => customer.code,
};

/** The customer list's first page, for a hover prefetch. */
export const customerListFirstPage = firstPageAtom("pageCustomers", {}, customerListPaging);

/** The customer list's headline numbers, over every account. */
export const customerListSummaryAtom = RlOneClient.query(
  "customerListSummary",
  {},
  { reactivityKeys: [customersListKey] },
);

/** Accounts whose name or code contains `search`, for lists longer than one page. */
export const customerSearchAtom = (search: string) =>
  RlOneClient.query(
    "listCustomers",
    { search, limit: 50 },
    { reactivityKeys: [customersListKey], timeToLive: "1 minute" },
  );

export const repCodesAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "rep" },
  { timeToLive: "5 minutes" },
);

export const customerAtom = (code: CustomerCode) =>
  RlOneClient.query("getCustomer", { code }, { reactivityKeys: [customerKeys(code).record] });

export const contactsAtom = (code: CustomerCode) =>
  RlOneClient.query(
    "listContacts",
    { customerCode: code, limit: 500 },
    { reactivityKeys: [customerKeys(code).contacts] },
  );

export const deliveryAddressesAtom = (code: CustomerCode) =>
  RlOneClient.query(
    "listDeliveryAddresses",
    { customerCode: code, limit: 500 },
    { reactivityKeys: [customerKeys(code).addresses] },
  );

/** Every address of the account, deactivated ones too, for its record page. */
export const allDeliveryAddressesAtom = (code: CustomerCode) =>
  RlOneClient.query(
    "listDeliveryAddresses",
    { customerCode: code, includeInactive: true, limit: 500 },
    { reactivityKeys: [customerKeys(code).addresses] },
  );

/** Tax codes (Setup > Codes) a customer or delivery address can be given. */
/**
 * What a customer's goods are taxed at when delivered to a place (Setup > Tax by province), and
 * whether that fits it. `taxCode`: the delivery address's own.
 */
export const shipToTaxAtom = (
  customerCode: string,
  region: string,
  country: string,
  taxCode: string | null = null,
) =>
  RlOneClient.query(
    "taxForShipTo",
    { customerCode, region, country, ...(taxCode === null ? {} : { taxCode }) },
    { reactivityKeys: [provinceTaxKey, customerKeys(customerCode).record] },
  );

export const taxCodeChoicesAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "tax_code" },
  { timeToLive: "5 minutes" },
);

/**
 * A code table an account or delivery address takes a code from (Setup > Codes): its
 * classification, area, market, sector and enquiry source, why it lapsed, and the delivery code
 * and zone that price its freight.
 */
export const accountCodesAtom = (
  kind:
    | "classification"
    | "area"
    | "market"
    | "sector"
    | "enquiry_source"
    | "lapsed_reason"
    | "delivery_code"
    | "zone",
) => RlOneClient.query("listReferenceCodes", { kind }, { timeToLive: "5 minutes" });

/** Currencies a customer can trade in. */
export const currencyChoicesAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "currency" },
  { timeToLive: "5 minutes" },
);

/** Every order of the account, page by page: its figures add them up. */
export const customerOrdersAtom = (code: CustomerCode) =>
  wholeListAtom("pageSalesOrders", { customerCode: code }, orderBookPaging);

/** Every invoice and credit note of the account, page by page. */
export const customerInvoicesAtom = (code: CustomerCode) =>
  wholeListAtom("pageInvoices", { customerCode: code }, { rowKey: (invoice) => invoice.invoiceNo });

export const customerTasksAtom = (code: CustomerCode) =>
  wholeListAtom(
    "pageCrmTasks",
    { customerCode: code, status: "all" },
    { reactivityKeys: [customerKeys(code).tasks, crmTasksKey], rowKey: (task) => task.id },
  );

/** The account's contact log, newest first. */
export const customerActivitiesAtom = (code: CustomerCode) =>
  RlOneClient.query(
    "listCustomerActivities",
    { customerCode: code, limit: 500 },
    { reactivityKeys: [customerKeys(code).activities] },
  );

/** The letters the customer's next quote takes (its own, or ones picked for it). */
export const itemPrefixSuggestionAtom = (code: CustomerCode) =>
  RlOneClient.query("suggestItemPrefix", { code }, { reactivityKeys: [customerKeys(code).record] });

export const crmTaskTypesAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "crm_task_type" },
  { timeToLive: "5 minutes" },
);

export const outcomeCodesAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "outcome" },
  { timeToLive: "5 minutes" },
);

/** The account's specs, for raising a task against one. */
export const customerSpecsAtom = (code: CustomerCode) =>
  wholeListAtom("pageSpecs", { customerCode: code }, { rowKey: (spec) => spec.specNo });

export const createCustomerMutation = RlOneClient.mutation("createCustomer");
export const updateCustomerMutation = RlOneClient.mutation("updateCustomer");
export const renameCustomerMutation = RlOneClient.mutation("renameCustomer");
export const mergeCustomersMutation = RlOneClient.mutation("mergeCustomers");
/** What merging `code` into `intoCode` would move; asked again each time the dialog opens. */
export const customerMergePreviewAtom = (input: {
  readonly code: CustomerCode;
  readonly intoCode: CustomerCode;
}) => RlOneClient.query("previewCustomerMerge", input, { timeToLive: 0 });
export const createContactMutation = RlOneClient.mutation("createContact");
export const createCrmTaskMutation = RlOneClient.mutation("createCrmTask");
export const updateCrmTaskMutation = RlOneClient.mutation("updateCrmTask");
export const completeCrmTaskMutation = RlOneClient.mutation("completeCrmTask");
export const deleteCrmTaskMutation = RlOneClient.mutation("deleteCrmTask");
export const logCustomerActivityMutation = RlOneClient.mutation("logCustomerActivity");
export const updateContactMutation = RlOneClient.mutation("updateContact");
export const deleteContactMutation = RlOneClient.mutation("deleteContact");
export const createDeliveryAddressMutation = RlOneClient.mutation("createDeliveryAddress");
export const updateDeliveryAddressMutation = RlOneClient.mutation("updateDeliveryAddress");
export const convertProspectMutation = RlOneClient.mutation("convertProspect");
export const recordOnboardingCheckMutation = RlOneClient.mutation("recordOnboardingCheck");
