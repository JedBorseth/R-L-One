import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { NoAccess } from "@/components/app/access-gate";
import { Page } from "@/components/app/page";
import { NewOrder } from "@/components/orders/entry/new-order";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { code, itemNo, number, searchParams, string } from "@/lib/search-params";

/**
 * Enter a sales order, from nothing, for a customer (`customer`) and one spec (`spec`), or with
 * the lines (`lines`, "1,3") of an earlier order (`repeat`).
 */
export const Route = createFileRoute("/_staff/orders/new")({
  validateSearch: searchParams({ customer: string, spec: itemNo, repeat: number, lines: code }),
  component: NewOrderPage,
});

function NewOrderPage() {
  const { customer, spec, repeat, lines } = Route.useSearch();
  if (!useAccess().canCall("enterSalesOrder")) return <NoAccess needs="orders.edit" />;
  return (
    <ClientOnly
      fallback={
        <Page>
          <Skeleton className="h-9 w-48" />
          <Skeleton className="h-96 w-full rounded-xl" />
        </Page>
      }
    >
      <NewOrder
        key={`${customer ?? ""}/${spec ?? ""}/${repeat ?? ""}/${lines ?? ""}`}
        customer={customer}
        specNo={spec}
        repeat={repeat === undefined ? undefined : { orderNo: repeat, lineNos: lines }}
      />
    </ClientOnly>
  );
}
