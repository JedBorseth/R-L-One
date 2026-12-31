import type { InvoiceDetail, InvoiceLine } from "@rl-one/domain";
import { roundMoney } from "@rl-one/domain";

type Billed = Pick<
  InvoiceLine,
  "isCharge" | "despatchLineId" | "quantity" | "raisedQuantity" | "returnedQuantity"
>;

/** What the BOL's delivery record says of its goods, while nothing deals with it yet. */
export const deliveryCount = (problem: InvoiceDetail["deliveryProblem"]) => {
  const counted = new Map((problem?.shortLines ?? []).map((l) => [l.despatchLineId, l.delivered]));
  /** Nobody took the load, so none of it arrived. */
  const noneArrived = problem?.outcome === "refused" || problem?.outcome === "not_delivered";
  return {
    noneArrived,
    /** How many of the line arrived; undefined when the record does not say. */
    arrived: (line: Billed): number | undefined =>
      problem === null || line.isCharge || line.despatchLineId === null
        ? undefined
        : noneArrived
          ? 0
          : counted.get(line.despatchLineId),
    /** The record leaves in doubt how many of the line arrived. */
    covers: (line: Billed): boolean =>
      problem !== null &&
      line.despatchLineId !== null &&
      (noneArrived || counted.size === 0 || counted.has(line.despatchLineId)),
  };
};

/** Goods left of a BOL's line once what came back is taken off. */
export const keptOf = (line: Billed) =>
  Math.max(0, roundMoney(line.raisedQuantity - line.returnedQuantity));

/**
 * The fewest of a line's goods a pending invoice can be changed to bill, the most being what
 * shipped (`raisedQuantity`); null when its quantity stays. Goods bill what the BOL shipped,
 * unless the delivery record says less arrived or some came back and are not credited: those
 * come off. A quantity lowered before can still be corrected.
 */
export const fewestBilled = (line: Billed, problem: InvoiceDetail["deliveryProblem"]) => {
  if (line.isCharge || line.despatchLineId === null) return null;
  if (deliveryCount(problem).covers(line) || line.quantity < line.raisedQuantity) return 0;
  return line.returnedQuantity > 0 ? keptOf(line) : null;
};
