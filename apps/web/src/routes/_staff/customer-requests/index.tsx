import type { CustomerRequest } from "@rl-one/domain";
import { portalRequestKinds, portalRequestStatuses } from "@rl-one/domain/literals";
import { createFileRoute, Link } from "@tanstack/react-router";
import { InfoIcon } from "lucide-react";
import { CustomerCodeQuery, typedCustomerCode } from "@/components/customer-code-query";
import { kindLabel, RequestStatusBadge } from "@/components/customer-requests/model";
import { type Column, DataTable } from "@/components/data-table";
import { FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink, OrderLink, QuoteLink, SpecLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { statusText } from "@/components/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { date, dateTime, qty } from "@/lib/format";
import { literal, searchParams, string } from "@/lib/search-params";
import { customerRequestsList } from "@/rpc/portal-requests";

export const Route = createFileRoute("/_staff/customer-requests/")({
  validateSearch: searchParams({
    status: literal(portalRequestStatuses),
    kind: literal(portalRequestKinds),
    customer: string,
  }),
  component: CustomerRequestsPage,
});

const columns: ReadonlyArray<Column<CustomerRequest>> = [
  {
    header: "Request",
    cell: (r) => (
      <Link
        to="/customer-requests/$id"
        params={{ id: String(r.id) }}
        className="font-medium hover:underline"
      >
        {r.id}
      </Link>
    ),
    numeric: true,
    sort: (r) => r.id,
  },
  {
    header: "Received",
    cell: (r) => dateTime(r.createdAt),
    sort: (r) => r.createdAt.toISOString(),
  },
  { header: "Kind", cell: (r) => kindLabel[r.kind], sort: (r) => kindLabel[r.kind] },
  {
    header: "Customer",
    cell: (r) => (
      <span data-whole="" className="block max-w-48 truncate" title={r.customerName}>
        <CustomerLink code={r.customerCode}>{r.customerName}</CustomerLink>
      </span>
    ),
    sort: (r) => r.customerName,
    csv: [
      { header: "Customer code", value: (r) => r.customerCode },
      { header: "Customer", value: (r) => r.customerName },
    ],
  },
  {
    header: "From",
    priority: 2,
    cell: (r) => <OneLine className="max-w-32">{r.contactName}</OneLine>,
    sort: (r) => r.contactName,
  },
  // What was asked for: something new in the customer's words, or an item to order again.
  {
    header: "Item",
    cell: (r) => (r.specNo ? <SpecLink specNo={r.specNo} /> : "—"),
    sort: (r) => r.specNo,
  },
  {
    header: "What",
    cell: (r) => <OneLine fill>{r.kind === "quote" ? r.description : r.itemDescription}</OneLine>,
    csv: (r) => (r.kind === "quote" ? r.description : r.itemDescription),
    className: fillColumn,
  },
  {
    header: "Quantity",
    cell: (r) => (
      <OneLine className="max-w-44">
        {r.kind === "quote" ? r.quantities.map(qty).join(" / ") : qty(r.quantities[0])}
      </OneLine>
    ),
    sort: (r) => r.quantities[0],
    csv: (r) => (r.quantities.length > 1 ? r.quantities.join(" / ") : r.quantities[0]),
  },
  {
    header: "Wanted by",
    priority: 2,
    cell: (r) => date(r.wantedOn),
    sort: (r) => r.wantedOn,
  },
  {
    header: "Their PO",
    priority: 2,
    cell: (r) => <OneLine>{r.customerPo}</OneLine>,
    sort: (r) => r.customerPo,
  },
  {
    header: "Status",
    cell: (r) => <RequestStatusBadge status={r.status} />,
    sort: (r) => r.status,
    csv: (r) => statusText(r.status, "customerRequest"),
  },
  {
    header: "Became",
    priority: 1,
    cell: (r) =>
      r.quoteNo !== null ? (
        <QuoteLink quoteNo={r.quoteNo}>Quote {r.quoteNo}</QuoteLink>
      ) : r.orderNo !== null ? (
        <OrderLink orderNo={r.orderNo}>Order {r.orderNo}</OrderLink>
      ) : (
        "—"
      ),
    csv: [
      { header: "Quote", value: (r) => r.quoteNo },
      { header: "Order", value: (r) => r.orderNo },
    ],
  },
];

/**
 * Customer quote and order requests (OrderlineBOX PCKt022 and PCKt023): what customers asked
 * for through their status link, newest first. A request opens to accept or decline it.
 */
function CustomerRequestsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const list = customerRequestsList({
    ...(search.status ? { status: search.status } : {}),
    ...(search.kind ? { kind: search.kind } : {}),
    ...(search.customer ? { customerCode: typedCustomerCode(search.customer) } : {}),
  });
  const filtered = Boolean(search.status || search.kind || search.customer);
  return (
    <Page
      title="Customer requests"
      description="Customers send these from the order-status link we give them: a request for a quote on something new, or to order an item again. Nothing happens until you open one and accept it (it becomes a quote or an order) or decline it."
    >
      <Alert role="note">
        <InfoIcon />
        <AlertTitle>Not for standing instructions</AlertTitle>
        <AlertDescription>
          <p>
            Something a customer wants on every order, like “no overhang on the pallet” or “dock
            open mornings only”, goes on{" "}
            {search.customer ? (
              <>
                <Link
                  to="/customers/$code"
                  params={{ code: search.customer.toUpperCase() }}
                  className="text-foreground underline underline-offset-4"
                >
                  their customer record
                </Link>{" "}
                under <strong>Standing instructions</strong>.
              </>
            ) : (
              <>
                the customer's record under <strong>Standing instructions</strong> (open the
                customer from{" "}
                <Link to="/customers" className="text-foreground underline underline-offset-4">
                  Customers
                </Link>
                ).
              </>
            )}{" "}
            It then shows on every order and prints on every BOL. Something only for one item goes
            on the item's Packing.
          </p>
        </AlertDescription>
      </Alert>
      <Section title="Requests">
        <div className="space-y-4">
          <FilterBar>
            <SelectFilter
              label="Status"
              value={search.status}
              options={portalRequestStatuses}
              onChange={(status) => setSearch({ status })}
            />
            <SelectFilter
              label="Kind"
              value={search.kind}
              options={portalRequestKinds.map((k) => [k, kindLabel[k]] as const)}
              onChange={(kind) => setSearch({ kind })}
            />
            <SearchFilter
              label="Customer code"
              className="grid w-full gap-1.5 sm:w-40"
              value={search.customer ?? ""}
              onChange={(customer) => setSearch({ customer: customer || undefined })}
            />
          </FilterBar>
          <CustomerCodeQuery customer={search.customer}>
            <PagedView query={list} noun="requests">
              {(rows) => (
                <DataTable
                  rows={rows}
                  exportAs="customer-requests"
                  columns={columns}
                  rowKey={(r) => r.id}
                  linkRows
                  empty={
                    filtered ? (
                      "No requests match."
                    ) : (
                      <>
                        No requests yet. One arrives when a customer presses{" "}
                        <strong>Ask for a quote</strong> or <strong>Order again</strong> on their
                        order-status page. They can only do that on a link sent with “Let them send
                        requests” ticked (the customer record's Customer status link panel).
                      </>
                    )
                  }
                />
              )}
            </PagedView>
          </CustomerCodeQuery>
        </div>
      </Section>
    </Page>
  );
}
