import type { ListExpectedDeliveriesPayload } from "@rl-one/domain";
import { purchasingKey } from "@/rpc/purchasing";
import { queriesOf, RlOneClient } from "@/rpc-client";

/**
 * Expected deliveries (Purchasing → Expected deliveries): PO lines still to come and their
 * ETAs. Receiving goods changes the list too, so it also listens to the purchasing key.
 */
export const expectedDeliveriesKey = "expected-deliveries";
export const expectedDeliveryKeys = [expectedDeliveriesKey, purchasingKey];

export const expectedDeliveriesAtom = (input: ListExpectedDeliveriesPayload) =>
  queriesOf(...expectedDeliveryKeys)("listExpectedDeliveries", input);

export const expectedDeliveryChangesAtom = (poLineId: number) =>
  queriesOf(expectedDeliveriesKey)("listExpectedDeliveryChanges", { poLineId });

export const setExpectedDeliveryEtaMutation = RlOneClient.mutation("setExpectedDeliveryEta");
export const setExpectedDeliveryDetailsMutation = RlOneClient.mutation(
  "setExpectedDeliveryDetails",
);
