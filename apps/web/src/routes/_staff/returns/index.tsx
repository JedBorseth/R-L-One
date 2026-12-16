import type { IsoDate } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { useId } from "react";
import { CustomerReturnList } from "@/components/despatch/customer-returns";
import { DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { CustomerPicker } from "@/components/quotes/quote-header";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { literal, searchParams, string } from "@/lib/search-params";
import { customerReturnsAtom } from "@/rpc/customer-returns";

const LIMIT = 500;

const returnsSearch = searchParams({
  customer: string,
  credited: literal(["yes", "no"] as const),
  from: string,
  to: string,
});

/**
 * Goods customers sent back, newest first (docs/quote-to-invoice-gaps.md 5.10). A return is
 * recorded from its BOL; "Not credited" lists those still waiting for a credit note.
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
  const atom = customerReturnsAtom(
    {
      customerCode: search.customer?.toUpperCase(),
      credited: search.credited === undefined ? undefined : search.credited === "yes",
      returnedFrom: search.from as IsoDate | undefined,
      returnedTo: search.to as IsoDate | undefined,
    },
    LIMIT,
  );
  return (
    <Page
      title="Customer returns"
      description="Goods customers sent back against a BOL: restocked or scrapped, and credited."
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
                ["no", "Not credited"],
              ]}
              onChange={(credited) => setSearch({ credited })}
            />
            <DateFilter label="From" value={search.from} onChange={(from) => setSearch({ from })} />
            <DateFilter label="To" value={search.to} onChange={(to) => setSearch({ to })} />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <CustomerReturnList
                returns={rows}
                showCustomer
                showDespatch
                showCosts={costs}
                limit={LIMIT}
                empty="No returns match. Record one from its BOL."
              />
            )}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}
