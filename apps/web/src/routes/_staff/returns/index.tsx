import type { IsoDate } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { useId } from "react";
import { CustomerReturnList } from "@/components/despatch/customer-returns";
import { StartReturnButton } from "@/components/despatch/start-return";
import { DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { PeriodFilter } from "@/components/period-filter";
import { CustomerPicker } from "@/components/quotes/quote-header";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { day, literal, searchParams, string } from "@/lib/search-params";
import { customerReturnsList } from "@/rpc/customer-returns";

const returnsSearch = searchParams({
  customer: string,
  credited: literal(["yes", "no"] as const),
  from: day,
  to: day,
});

/**
 * Goods customers sent back, newest first (docs/quote-to-invoice-gaps.md 5.10). A return is
 * recorded against its BOL, here or on the BOL; "To credit" lists those waiting for a credit note, or for accounts to say
 * they need none.
 */
export const Route = createFileRoute("/_staff/returns/")({
  validateSearch: returnsSearch,
  component: CustomerReturnsPage,
});

function CustomerReturnsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const costs = useAccess().can("costs.view");
  const customerId = useId();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const list = customerReturnsList({
    customerCode: search.customer?.toUpperCase(),
    credited: search.credited === undefined ? undefined : search.credited === "yes",
    returnedFrom: search.from as IsoDate | undefined,
    returnedTo: search.to as IsoDate | undefined,
  });
  return (
    <Page
      title="Customer returns"
      description="Goods customers sent back against a BOL: restocked or scrapped, and credited."
      actions={
        <StartReturnButton customerCode={search.customer?.toUpperCase()} variant="default" />
      }
    >
      <Section title="Returns">
        <div className="space-y-4">
          <FilterBar>
            <div className="grid w-full gap-1.5 sm:w-64">
              <Label htmlFor={customerId}>Customer</Label>
              <CustomerPicker
                id={customerId}
                value={search.customer?.toUpperCase() ?? null}
                onChange={(customer) => setSearch({ customer: customer ?? undefined })}
                placeholder="All customers"
                noneLabel="All customers"
              />
            </div>
            <SelectFilter
              label="Credit note"
              value={search.credited}
              options={[
                ["yes", "Credited"],
                ["no", "To credit"],
              ]}
              onChange={(credited) => setSearch({ credited })}
            />
            <DateFilter label="From" value={search.from} onChange={(from) => setSearch({ from })} />
            <DateFilter label="To" value={search.to} onChange={(to) => setSearch({ to })} />
            <PeriodFilter
              from={search.from}
              to={search.to}
              onChange={setSearch}
              onClear={() => setSearch({ from: undefined, to: undefined })}
            />
          </FilterBar>
          <PagedView query={list} noun="returns">
            {(rows) => (
              <CustomerReturnList
                returns={rows}
                showCustomer
                showDespatch
                showCosts={costs}
                exportAs="returns"
                empty="No returns match."
              />
            )}
          </PagedView>
        </div>
      </Section>
    </Page>
  );
}
