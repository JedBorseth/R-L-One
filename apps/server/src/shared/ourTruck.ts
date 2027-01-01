/**
 * SQL: whether the supplier delivers all of BOL `d` straight to the customer (every line on it is
 * a drop-ship), so it is on no truck of ours whatever its delivery method says (docs/transport.md,
 * "Trips"). A BOL with goods of our own on it too still goes on our truck.
 */
export const SUPPLIER_DELIVERS = (d: string) => `supplier_delivers(${d}.despatch_no)`;

/** SQL: whether BOL `d` goes on our own truck, so it needs a trip. */
export const ON_OUR_TRUCK = (d: string) =>
  `(${d}.delivery_method = 'own_truck' AND NOT ${SUPPLIER_DELIVERS(d)})`;
