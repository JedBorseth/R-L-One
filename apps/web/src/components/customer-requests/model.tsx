import type { CustomerRequest, PortalRequestStatus } from "@rl-one/domain";
import { StatusBadge, type Tone } from "@/components/app/page";
import { qty } from "@/lib/format";

export const kindLabel: Record<CustomerRequest["kind"], string> = {
  quote: "Quote",
  order: "Repeat order",
};

const statusMeta: Record<PortalRequestStatus, { label: string; tone: Tone }> = {
  new: { label: "New", tone: "warning" },
  accepted: { label: "Accepted", tone: "success" },
  declined: { label: "Declined", tone: "neutral" },
};

export function RequestStatusBadge({ status }: { readonly status: PortalRequestStatus }) {
  const meta = statusMeta[status];
  return <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>;
}

/** What was asked for, in a line. */
export const requestSummary = (r: CustomerRequest) =>
  r.kind === "quote"
    ? `${r.description} · ${r.quantities.map(qty).join(" / ")}`
    : `${r.specNo ?? ""} ${r.itemDescription} · ${qty(r.quantities[0])}`;
