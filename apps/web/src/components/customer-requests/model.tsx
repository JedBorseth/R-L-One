import type { CustomerRequest, PortalRequestStatus } from "@rl-one/domain";
import { StatusBadge } from "@/components/status-badge";

export const kindLabel: Record<CustomerRequest["kind"], string> = {
  quote: "Quote",
  order: "Repeat order",
};

export function RequestStatusBadge({ status }: { readonly status: PortalRequestStatus }) {
  return <StatusBadge status={status} kind="customerRequest" />;
}
