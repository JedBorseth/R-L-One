import type { ListExpectedDeliveriesPayload } from "@rl-one/domain";
import { purchasingKey } from "@/rpc/purchasing";
import { queriesOf, RlOneClient } from "@/rpc-client";

/** PO lines still to come. Receiving goods changes the list, so it follows purchasing too. */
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
