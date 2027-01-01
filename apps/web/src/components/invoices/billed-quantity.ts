import type { InvoiceDetail, InvoiceLine } from "@rl-one/domain";

type Billed = Pick<
  InvoiceLine,
  "isCharge" | "despatchLineId" | "quantity" | "raisedQuantity" | "keptQuantity"
>;

type Delivery = Pick<InvoiceDetail, "deliveryProblem" | "notDelivered">;

/**
 * What the BOL's delivery record says of its goods, while nothing deals with it yet; or what their
 * supplier, who ships them direct, has delivered so far.
 */
export const deliveryCount = ({ deliveryProblem: problem, notDelivered }: Delivery) => {
  const direct = notDelivered?.kind === "supplier_part" ? notDelivered.arrived : [];
  const counted = new Map(
    (problem?.shortLines ?? direct).map((l) => [l.despatchLineId, l.delivered]),
  );
  /** Nobody took the load, so none of it arrived. */
  const noneArrived = problem?.outcome === "refused" || problem?.outcome === "not_delivered";
  return {
    noneArrived,
    /** How many of the line arrived; undefined when the record does not say. */
    arrived: (line: Billed): number | undefined =>
      line.isCharge || line.despatchLineId === null
        ? undefined
        : noneArrived
          ? 0
          : counted.get(line.despatchLineId),
    /** The record leaves in doubt how many of the line arrived. */
    covers: (line: Billed): boolean =>
      line.despatchLineId !== null &&
      (problem === null
        ? counted.has(line.despatchLineId)
        : noneArrived || counted.size === 0 || counted.has(line.despatchLineId)),
  };
};

/**
 * The fewest of a line's goods a pending invoice can be changed to bill, the most being what
 * shipped (`raisedQuantity`); null when its quantity stays. Goods bill what the BOL shipped,
 * unless the delivery record says less arrived or some came back and are not credited: those
 * come off. A quantity lowered before can still be corrected.
 */
export const fewestBilled = (line: Billed, delivery: Delivery) => {
  if (line.isCharge || line.despatchLineId === null) return null;
  if (deliveryCount(delivery).covers(line) || line.quantity < line.raisedQuantity) return 0;
  return line.keptQuantity;
};
