import { createFileRoute } from "@tanstack/react-router";
import { CustomerCodeQuery, typedCustomerCode } from "@/components/customer-code-query";
import { CheckboxFilter, FilterBar, SearchFilter } from "@/components/filters";
import { Page, Section } from "@/components/page";
import {
  CustomerPriceHistoryTable,
  CustomerPriceTable,
} from "@/components/prices/customer-price-table";
import { QueryView } from "@/components/query-view";
import { boolean, searchParams, string } from "@/lib/search-params";
import { customerPriceHistoryAtom, customerPricesAtom } from "@/rpc/customer-prices";

const LIMIT = 200;
const HISTORY_LIMIT = 50;

const pricesSearch = searchParams({
  customer: string,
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
  const pricesAtom = customerPricesAtom({
    ...(customerCode ? { customerCode } : {}),
    ...(search.inactive ? { includeInactive: true } : {}),
    limit: LIMIT,
  });
  const historyAtom = customerPriceHistoryAtom({
    ...(customerCode ? { customerCode } : {}),
    limit: HISTORY_LIMIT,
  });

  return (
    <Page
      title="Customer prices"
      description="Price bands for each customer part, and why each price changed."
    >
      <Section title="Price lists">
        <div className="space-y-4">
          <FilterBar>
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
            <QueryView atom={pricesAtom}>
              {(rows) => <CustomerPriceTable rows={rows} limit={LIMIT} />}
            </QueryView>
          </CustomerCodeQuery>
        </div>
      </Section>
      <Section title="Recent price changes">
        <CustomerCodeQuery customer={search.customer}>
          <QueryView atom={historyAtom}>
            {(rows) => <CustomerPriceHistoryTable rows={rows} limit={HISTORY_LIMIT} />}
          </QueryView>
        </CustomerCodeQuery>
      </Section>
    </Page>
  );
}
