import type { DeliveryRestriction } from "@rl-one/domain";

/**
 * What each delivery restriction is called on screen and on paper. React-free, so the trip
 * PDFs take it without the dialog of delivery-address-dialog.tsx, which re-exports it.
 */
export const restrictionLabels: Record<DeliveryRestriction, string> = {
  trailer_40ft: "40ft trailer",
  short_vehicle: "Short vehicle",
  tail_lift: "Tail lift",
  pallet_truck: "Pallet truck",
  booking_24h: "24h booking",
};
