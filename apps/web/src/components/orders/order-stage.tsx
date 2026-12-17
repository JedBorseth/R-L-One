import type { OrderStage } from "@rl-one/domain";
import {
  ClockIcon,
  FactoryIcon,
  PackageCheckIcon,
  PackageSearchIcon,
  TruckIcon,
} from "lucide-react";
import { StatusBadge, type Tone } from "@/components/app/page";
import type { FacetOption } from "@/components/data-table/features";

/*
 * How far an open sales order has got in production (`OrdersByStage` in the domain says how
 * each is decided): the order book's Production column, the dashboard's Orders by stage and
 * My orders this week.
 */

export const orderStageLabel: Record<OrderStage, string> = {
  waiting_materials: "Waiting for materials",
  waiting_production: "Waiting for production",
  in_production: "In production",
  ready_to_ship: "Ready to ship",
  part_shipped: "Part shipped",
};

export const orderStageDetail: Record<OrderStage, string> = {
  waiting_materials: "Board, bought-in goods or stock not here yet",
  waiting_production: "Materials here, job not started",
  in_production: "Job started, not all in stock",
  ready_to_ship: "In stock, nothing shipped yet",
  part_shipped: "Some shipped, the rest still to go",
};

const stageTone: Record<OrderStage, Tone> = {
  waiting_materials: "warning",
  waiting_production: "neutral",
  in_production: "info",
  ready_to_ship: "success",
  part_shipped: "brand",
};

export const orderStageOptions: ReadonlyArray<FacetOption> = [
  { value: "waiting_materials", label: "Waiting for materials", icon: PackageSearchIcon },
  { value: "waiting_production", label: "Waiting for production", icon: ClockIcon },
  { value: "in_production", label: "In production", icon: FactoryIcon },
  { value: "ready_to_ship", label: "Ready to ship", icon: PackageCheckIcon },
  { value: "part_shipped", label: "Part shipped", icon: TruckIcon },
];

/** An open order's production stage; a dash once the order is closed. */
export function OrderStageBadge({ stage }: { readonly stage: OrderStage | null }) {
  if (stage === null) return <span className="text-muted-foreground/50">—</span>;
  return (
    <span title={orderStageDetail[stage]}>
      <StatusBadge tone={stageTone[stage]}>{orderStageLabel[stage]}</StatusBadge>
    </span>
  );
}
