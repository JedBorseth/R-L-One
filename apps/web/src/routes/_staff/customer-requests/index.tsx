import type { CustomerRequest } from "@rl-one/domain";
import { portalRequestKinds, portalRequestStatuses } from "@rl-one/domain/literals";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  kindLabel,
  RequestStatusBadge,
  requestSummary,
} from "@/components/customer-requests/model";
import { type Column, DataTable } from "@/components/data-table";
import { FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink, OrderLink, QuoteLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { dateTime, text } from "@/lib/format";
import { literal, searchParams, string } from "@/lib/search-params";
import { customerRequestsQuery } from "@/rpc/portal-requests";

const LIMIT = 500;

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
  },
  { header: "Received", cell: (r) => dateTime(r.createdAt), className: "whitespace-nowrap" },
  { header: "Kind", cell: (r) => kindLabel[r.kind] },
  {
    header: "Customer",
    cell: (r) => <CustomerLink code={r.customerCode}>{r.customerName}</CustomerLink>,
  },
  { header: "From", cell: (r) => r.contactName },
  { header: "What", cell: (r) => requestSummary(r), className: "max-w-sm whitespace-normal" },
  { header: "Their PO", cell: (r) => text(r.customerPo) },
  { header: "Status", cell: (r) => <RequestStatusBadge status={r.status} /> },
  {
    header: "Became",
    cell: (r) =>
      r.quoteNo !== null ? (
        <QuoteLink quoteNo={r.quoteNo}>Quote {r.quoteNo}</QuoteLink>
      ) : r.orderNo !== null ? (
        <OrderLink orderNo={r.orderNo}>Order {r.orderNo}</OrderLink>
      ) : (
        "—"
      ),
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
  const atom = customerRequestsQuery({
    ...(search.status ? { status: search.status } : {}),
    ...(search.kind ? { kind: search.kind } : {}),
    ...(search.customer ? { customerCode: search.customer.toUpperCase() } : {}),
  });
  return (
    <Page
      title="Customer requests"
      description="Quotes and repeat orders customers asked for on their status link. Each waits for you to accept or decline it; nothing is raised by itself."
    >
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
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={(r) => r.id}
                linkRows
                limit={LIMIT}
                empty="No requests match."
              />
            )}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}
