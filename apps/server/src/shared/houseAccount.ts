/**
 * The house account (`customers.house_account`): the customer that owns RL's own generic
 * items, OrderlineBOX's STOCK customer. Its items are stock items: any customer may order
 * them, and their finished stock is Finish stock rather than a customer's own product.
 */

/** SQL: the account `column` names is the house account. For `sql.literal`. */
export const isHouseAccount = (column: string) =>
  `EXISTS (SELECT 1 FROM customers hc WHERE hc.code = ${column} AND hc.house_account)`;

/** SQL: spec `s` is a stock item, an item of the house account. */
export const HOUSE_SPEC = isHouseAccount("s.customer_code");
