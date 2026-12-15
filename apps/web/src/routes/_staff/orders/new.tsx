import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { NoAccess } from "@/components/app/access-gate";
import { Page } from "@/components/app/page";
import { NewOrder } from "@/components/orders/entry/new-order";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { itemNo, searchParams, string } from "@/lib/search-params";

/** Enter a sales order, from nothing or for a customer (`customer`) and one spec (`spec`). */
export const Route = createFileRoute("/_staff/orders/new")({
  validateSearch: searchParams({ customer: string, spec: itemNo }),
  component: NewOrderPage,
});

function NewOrderPage() {
  const { customer, spec } = Route.useSearch();
  if (!useAccess().canCall("enterSalesOrder")) return <NoAccess />;
  return (
    <ClientOnly
      fallback={
        <Page>
          <Skeleton className="h-9 w-48" />
          <Skeleton className="h-96 w-full rounded-xl" />
        </Page>
      }
    >
      <NewOrder key={`${customer ?? ""}/${spec ?? ""}`} customer={customer} specNo={spec} />
    </ClientOnly>
  );
}
