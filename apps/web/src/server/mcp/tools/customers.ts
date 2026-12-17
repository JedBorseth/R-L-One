import { type McpTool, PAGE, readTool } from "../tool.ts";

/** Customer accounts, their contacts, contact log and CRM tasks. */
export const CUSTOMER_TOOLS: ReadonlyArray<McpTool> = [
  readTool("listCustomers", {
    title: "Find customers",
    description:
      "Search customer and prospect accounts by code, name or postcode (contains, any case). " +
      "Returns each account's code, name, type, rep, credit status and status, newest first. " +
      "Use it to turn a customer's name into the account code the other tools take.",
    defaults: { limit: PAGE },
  }),
  readTool("getCustomer", {
    title: "Get a customer",
    description:
      "One customer account by its code: details, contacts, delivery addresses, terms and " +
      "settings. Contact details, prices and credit figures are left out if the signed-in " +
      "person may not see them.",
  }),
];
