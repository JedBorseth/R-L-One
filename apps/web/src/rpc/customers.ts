import type { CustomerCode, CustomerSummary } from "@rl-one/domain";
import { firstPageAtom, wholeListAtom } from "@/lib/paged-list";
import { orderBookPaging } from "@/rpc/orders";
import { provinceTaxKey } from "@/rpc/setup";
import { codesQuery, type Payload, queriesOf, RlOneClient } from "@/rpc-client";

export const customersListKey = "customers";

export const crmTasksKey = "crm-tasks";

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

export const customerListPaging = {
  reactivityKeys: [customersListKey],
  rowKey: (customer: CustomerSummary) => customer.code,
};

export const customerListFirstPage = firstPageAtom("pageCustomers", {}, customerListPaging);

export const customerListSummaryAtom = queriesOf(customersListKey)("customerListSummary", {});

export const customerSearchAtom = (search: string) =>
  queriesOf(customersListKey)("listCustomers", { search, limit: 50 }, { timeToLive: "1 minute" });

export const repCodesAtom = codesQuery("rep");

export const customerAtom = (code: CustomerCode) =>
  queriesOf(customerKeys(code).record)("getCustomer", { code });

export const contactsAtom = (code: CustomerCode) =>
  queriesOf(customerKeys(code).contacts)("listContacts", { customerCode: code, limit: 500 });

export const deliveryAddressesAtom = (code: CustomerCode) =>
  queriesOf(customerKeys(code).addresses)("listDeliveryAddresses", {
    customerCode: code,
    limit: 500,
  });

/** Every address of the account, deactivated ones too, for its record page. */
export const allDeliveryAddressesAtom = (code: CustomerCode) =>
  queriesOf(customerKeys(code).addresses)("listDeliveryAddresses", {
    customerCode: code,
    includeInactive: true,
    limit: 500,
  });

/**
 * What goods delivered to a place are taxed at, and whether it fits. `taxCode`: the address's own.
 */
export const shipToTaxAtom = (
  customerCode: string,
  region: string,
  country: string,
  taxCode: string | null = null,
) =>
  queriesOf(provinceTaxKey, customerKeys(customerCode).record)("taxForShipTo", {
    customerCode,
    region,
    country,
    ...(taxCode === null ? {} : { taxCode }),
  });

export const taxCodeChoicesAtom = codesQuery("tax_code");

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
) => codesQuery(kind);

export const currencyChoicesAtom = codesQuery("currency");

/** Every order of the account, page by page: its figures add them up. */
export const customerOrdersAtom = (code: CustomerCode) =>
  wholeListAtom("pageSalesOrders", { customerCode: code }, orderBookPaging);

export const customerInvoicesAtom = (code: CustomerCode) =>
  wholeListAtom("pageInvoices", { customerCode: code }, { rowKey: (invoice) => invoice.invoiceNo });

export const customerTasksAtom = (code: CustomerCode) =>
  wholeListAtom(
    "pageCrmTasks",
    { customerCode: code, status: "all" },
    { reactivityKeys: [customerKeys(code).tasks, crmTasksKey], rowKey: (task) => task.id },
  );

export const customerActivitiesAtom = (code: CustomerCode) =>
  queriesOf(customerKeys(code).activities)("listCustomerActivities", {
    customerCode: code,
    limit: 500,
  });

/** The letters the customer's next quote takes (its own, or ones picked for it). */
export const itemPrefixSuggestionAtom = (code: CustomerCode) =>
  queriesOf(customerKeys(code).record)("suggestItemPrefix", { code });

export const crmTaskTypesAtom = codesQuery("crm_task_type");

export const outcomeCodesAtom = codesQuery("outcome");

export const customerSpecsAtom = (code: CustomerCode) =>
  wholeListAtom("pageSpecs", { customerCode: code }, { rowKey: (spec) => spec.specNo });

export const createCustomerMutation = RlOneClient.mutation("createCustomer");
export const updateCustomerMutation = RlOneClient.mutation("updateCustomer");
export const renameCustomerMutation = RlOneClient.mutation("renameCustomer");
export const mergeCustomersMutation = RlOneClient.mutation("mergeCustomers");
/** What merging `code` into `intoCode` would move; asked again each time the dialog opens. */
export const customerMergePreviewAtom = (input: Payload<"previewCustomerMerge">) =>
  RlOneClient.query("previewCustomerMerge", input, { timeToLive: 0 });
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
