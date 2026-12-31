import * as Schema from "effect/Schema";

/**
 * What changed on an order between the acknowledgement its customer was last sent and the one it
 * prints now, so the new one says so (docs/departures.md, "Acknowledgements").
 */

export const AckChangeField = Schema.Literals([
  "line_added",
  "line_removed",
  "item",
  "description",
  "quantity",
  "price",
  "due",
  "customer_po",
  "ship_to",
  "instructions",
  "charge",
]);
export type AckChangeField = typeof AckChangeField.Type;

const Value = Schema.NullOr(Schema.Union([Schema.String, Schema.Number]));

export const AckChange = Schema.Struct({
  /** The order line; null for the order itself. */
  lineNo: Schema.NullOr(Schema.Int),
  field: AckChangeField,
  /** What it is about: the line's description, or the charge's. */
  what: Schema.String,
  /** Prices and charges are null for staff without `prices.view`. */
  from: Value,
  to: Value,
});
export type AckChange = typeof AckChange.Type;

/** What an acknowledgement said, as far as its changes are told. */
export const AckSnapshot = Schema.Struct({
  customerPo: Schema.String,
  shipTo: Schema.String,
  specialInstructions: Schema.String,
  lines: Schema.Array(
    Schema.Struct({
      lineNo: Schema.Int,
      partNo: Schema.String,
      description: Schema.String,
      quantity: Schema.Number,
      price: Schema.NullOr(Schema.Number),
      priceUnitText: Schema.String,
      dueOn: Schema.String,
      customerPo: Schema.String,
    }),
  ),
  charges: Schema.Array(Schema.Struct({ description: Schema.String, value: Schema.Number })),
});
export type AckSnapshot = typeof AckSnapshot.Type;

/** The changes that hold a price. */
export const isPriceChange = (change: Pick<AckChange, "field">) =>
  change.field === "price" || change.field === "charge";

/** What differs from the acknowledgement last sent, the order's own first, then line by line. */
export const acknowledgementChanges = (
  sent: AckSnapshot,
  now: AckSnapshot,
): ReadonlyArray<AckChange> => {
  const changes: Array<AckChange> = [];
  const compare = (
    lineNo: number | null,
    field: AckChangeField,
    what: string,
    from: string | number | null,
    to: string | number | null,
  ) => {
    if (from !== to) changes.push({ lineNo, field, what, from, to });
  };
  compare(null, "customer_po", "", sent.customerPo, now.customerPo);
  compare(null, "ship_to", "", sent.shipTo, now.shipTo);
  compare(null, "instructions", "", sent.specialInstructions, now.specialInstructions);
  for (const line of now.lines) {
    const what = line.description || line.partNo;
    const was = sent.lines.find((l) => l.lineNo === line.lineNo);
    if (was === undefined) {
      compare(line.lineNo, "line_added", what, null, line.quantity);
      continue;
    }
    compare(line.lineNo, "item", what, was.partNo, line.partNo);
    compare(line.lineNo, "description", what, was.description, line.description);
    compare(line.lineNo, "quantity", what, was.quantity, line.quantity);
    if (was.price !== line.price || was.priceUnitText !== line.priceUnitText) {
      const said = (l: typeof line) =>
        l.priceUnitText === was.priceUnitText && l.priceUnitText === line.priceUnitText
          ? l.price
          : `${l.price ?? 0} ${l.priceUnitText}`;
      compare(line.lineNo, "price", what, said(was), said(line));
    }
    compare(line.lineNo, "due", what, was.dueOn, line.dueOn);
    compare(line.lineNo, "customer_po", what, was.customerPo, line.customerPo);
  }
  for (const line of sent.lines) {
    if (now.lines.some((l) => l.lineNo === line.lineNo)) continue;
    compare(line.lineNo, "line_removed", line.description || line.partNo, line.quantity, null);
  }
  // Charges have no number of their own on paper: each is matched by what it is called.
  const left = [...sent.charges];
  for (const charge of now.charges) {
    const at = left.findIndex((c) => c.description === charge.description);
    const [was] = at < 0 ? [] : left.splice(at, 1);
    compare(null, "charge", charge.description, was?.value ?? null, charge.value);
  }
  for (const gone of left) compare(null, "charge", gone.description, gone.value, null);
  return changes;
};
