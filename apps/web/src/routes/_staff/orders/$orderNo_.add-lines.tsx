import { useAtomValue } from "@effect/atom-react";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon, FileTextIcon } from "lucide-react";
import { NoAccess } from "@/components/app/access-gate";
import { EmptyMessage, Page, Panel } from "@/components/app/page";
import { AddLines } from "@/components/orders/entry/add-lines";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { salesOrderQuery } from "@/rpc/orders";

/** Add lines to an open sales order. */
export const Route = createFileRoute("/_staff/orders/$orderNo_/add-lines")({
  component: AddLinesPage,
});

function AddLinesPage() {
  const orderNo = Number(Route.useParams().orderNo);
  if (!useAccess().canCall("addSalesOrderLines")) return <NoAccess />;
  if (!Number.isInteger(orderNo) || orderNo <= 0) return <CannotAdd title="No such order" />;
  return (
    <ClientOnly fallback={<Loading />}>
      <OpenOrder orderNo={orderNo} />
    </ClientOnly>
  );
}

function OpenOrder({ orderNo }: { readonly orderNo: number }) {
  const result = useAtomValue(salesOrderQuery(orderNo));
  return AsyncResult.builder(result)
    .onInitial(() => <Loading />)
    .onErrorTag("NotFound", () => <CannotAdd title={`Order ${orderNo} doesn't exist`} />)
    .onFailure(() => <CannotAdd title="Couldn't load this order" />)
    .onSuccess((order) =>
      order.status === "open" ? (
        <AddLines order={order} />
      ) : (
        <CannotAdd title={`Order ${orderNo} is ${order.status}: enter a new order instead`} />
      ),
    )
    .render();
}

function Loading() {
  return (
    <Page>
      <Skeleton className="h-9 w-48" />
      <Skeleton className="h-96 w-full rounded-xl" />
    </Page>
  );
}

function CannotAdd({ title }: { readonly title: string }) {
  return (
    <Page>
      <Panel>
        <EmptyMessage
          icon={FileTextIcon}
          title={title}
          action={
            <Button variant="outline" size="sm" asChild>
              <Link to="/orders">
                <ArrowLeftIcon />
                Order book
              </Link>
            </Button>
          }
        />
      </Panel>
    </Page>
  );
}
