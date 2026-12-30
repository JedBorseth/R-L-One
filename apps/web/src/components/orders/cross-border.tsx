import { StatusBadge } from "@/components/app/page";

/** Marks an order or BOL that ships outside Canada, so it needs customs paperwork. */
export function CrossBorderBadge() {
  return (
    <StatusBadge tone="info">
      <span title="Ships outside Canada: its BOL prints with a commercial invoice for customs">
        Cross-border
      </span>
    </StatusBadge>
  );
}
