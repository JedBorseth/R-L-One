import { createFileRoute, Link } from "@tanstack/react-router";
import { DropletIcon } from "lucide-react";
import { Page } from "@/components/page";
import { ToOrderTabs } from "@/components/purchasing/to-order-tabs";
import { InkToOrder } from "@/components/stock/ink-to-order";
import { Button } from "@/components/ui/button";

/**
 * Ink to order (docs/ink.md): what to order of each ink, by supplier, created as one ink PO per
 * supplier, with on hand counted on the same screen. The screen itself is `InkToOrder`, so it
 * can also sit in a tab.
 */
export const Route = createFileRoute("/_staff/stock/ink-to-order")({
  component: InkToOrderPage,
});

function InkToOrderPage() {
  return (
    <Page
      tabs={<ToOrderTabs current="ink" />}
      title="Ink to order"
      description="Inks short for open jobs, and stock ink below its minimum, by supplier. Tick the inks, change the amounts if you need to, then create the ink PO. Count on hand here when it looks wrong."
      actions={
        <Button asChild size="sm" variant="outline" className="h-8">
          <Link to="/stock/ink">
            <DropletIcon />
            Ink
          </Link>
        </Button>
      }
    >
      <InkToOrder />
    </Page>
  );
}
