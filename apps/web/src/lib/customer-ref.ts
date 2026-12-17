/**
 * What the customer calls an item (their part number or name, e.g. BOX32): the item's customer
 * ref and a quote's "Your ref". One field, named the same wherever it is typed; tables and
 * headers show it as "Customer ref", and the customer's paperwork prints it as "Your ref".
 */
export const CUSTOMER_REF_LABEL = "Customer's name for it";

export const CUSTOMER_REF_HINT =
  "What the customer calls this item, e.g. BOX32. Shown as “Customer ref” on our screens; prints as “Your ref” on their quote and paperwork.";
