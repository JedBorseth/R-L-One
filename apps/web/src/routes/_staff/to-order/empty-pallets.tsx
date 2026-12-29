import { createFileRoute, Link } from "@tanstack/react-router";
import { PackageOpenIcon } from "lucide-react";
import { Page, PageHeader } from "@/components/app/page";
import { ToOrderTabs } from "@/components/purchasing/to-order-tabs";
import { EmptyPalletsToOrder } from "@/components/stock/empty-pallets-to-order";
import { Button } from "@/components/ui/button";

/**
 * The "To order" page's Empty pallets tab (Trello cards 110 and 117): Pallets to order, the
 * section under the Empty pallets list, on its own. Stocked pallet sizes short for open jobs or
 * below their minimum, by supplier, raised as one pallet PO each.
 */
export const Route = createFileRoute("/_staff/to-order/empty-pallets")({
  component: PalletsToOrderPage,
});

function PalletsToOrderPage() {
  return (
    <Page>
      <ToOrderTabs current="emptyPallets" />
      <PageHeader
        title="Pallets to order"
        description="Stocked pallet sizes short for open jobs or below their minimum, less what is on hand and on order. Change the amounts, then raise one PO per supplier. Receiving it adds the pallets to stock."
        actions={
          <Button asChild size="sm" variant="outline" className="h-8">
            <Link to="/stock/empty-pallets">
              <PackageOpenIcon />
              Empty pallets
            </Link>
          </Button>
        }
      />
      <EmptyPalletsToOrder />
    </Page>
  );
}
