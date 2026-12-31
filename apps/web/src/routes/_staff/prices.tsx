import { createFileRoute } from "@tanstack/react-router";
import { CustomerCodeQuery, typedCustomerCode } from "@/components/customer-code-query";
import { CheckboxFilter, FilterBar, SearchFilter } from "@/components/filters";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import {
  CustomerPriceHistoryTable,
  CustomerPriceTable,
} from "@/components/prices/customer-price-table";
import { boolean, searchParams, string } from "@/lib/search-params";
import { customerPriceHistoryList, customerPricesList } from "@/rpc/customer-prices";

const pricesSearch = searchParams({
  customer: string,
  q: string,
  inactive: boolean,
});

export const Route = createFileRoute("/_staff/prices")({
  validateSearch: pricesSearch,
  component: PricesPage,
});

function PricesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const customerCode = typedCustomerCode(search.customer);
  const asked = {
    ...(customerCode ? { customerCode } : {}),
    ...(search.q ? { search: search.q } : {}),
  };
  const prices = customerPricesList({
    ...asked,
    ...(search.inactive ? { includeInactive: true } : {}),
  });
  const history = customerPriceHistoryList(asked);

  return (
    <Page
      title="Customer prices"
      description="Price bands for each customer part, and why each price changed."
    >
      <Section title="Price lists">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Search"
              placeholder="Customer, part or description…"
              className="grid w-full gap-1.5 sm:w-72"
              value={search.q ?? ""}
              onChange={(value) => setSearch({ q: value || undefined })}
            />
            <SearchFilter
              label="Customer code"
              className="grid w-full gap-1.5 sm:w-40"
              value={search.customer ?? ""}
              onChange={(value) => setSearch({ customer: value || undefined })}
            />
            <CheckboxFilter
              label="Include inactive"
              checked={search.inactive ?? false}
              onChange={(inactive) => setSearch({ inactive: inactive || undefined })}
            />
          </FilterBar>
          <CustomerCodeQuery customer={search.customer}>
            <PagedView query={prices} noun="price lists" auto={false}>
              {(rows) => <CustomerPriceTable rows={rows} exportAs="customer-prices" />}
            </PagedView>
          </CustomerCodeQuery>
        </div>
      </Section>
      <Section title="Recent price changes">
        <CustomerCodeQuery customer={search.customer}>
          <PagedView query={history} noun="changes">
            {(rows) => <CustomerPriceHistoryTable rows={rows} exportAs="price-changes" />}
          </PagedView>
        </CustomerCodeQuery>
      </Section>
    </Page>
  );
}
