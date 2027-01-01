/**
 * Whether order `so` counts as one taken: every order but a cancelled one. The one rule of the
 * dashboard's Orders taken, the order book's Orders this month, and the list both open
 * (`pageSalesOrders` with `taken`), so a figure and the orders it opens are the same.
 */
export const orderTaken = (so = "so") => `${so}.status <> 'cancelled'`;
