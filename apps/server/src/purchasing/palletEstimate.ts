/**
 * SQL: the pallets PO line `l` has still to come, one way for every screen that shows it: what the
 * office set (`set`, first found), else the item's pallet quantity, else for board the flute's
 * sheets per stack. Null when none of them is on file.
 */
export const palletEstimateSql = (from: {
  /** What the office or a collection trip gives, most particular first. */
  readonly set: ReadonlyArray<string>;
  /** What is still to come. */
  readonly outstanding: string;
  /** The item's pallet quantity. */
  readonly palletQty: string;
  /** Whether the part is board, and its flute's sheets per stack. */
  readonly isBoard: string;
  readonly stackHeight: string;
}) => `coalesce(${from.set.join(", ")},
  CASE WHEN ${from.palletQty} > 0 THEN ceil(${from.outstanding} / ${from.palletQty})
       WHEN ${from.isBoard} AND ${from.stackHeight} > 0
         THEN ceil(${from.outstanding} / ${from.stackHeight}) END)::int`;
