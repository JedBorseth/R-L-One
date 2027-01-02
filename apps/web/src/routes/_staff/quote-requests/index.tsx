import type { IsoDate, QuoteRequestStatus } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useId, useState } from "react";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { Labelled } from "@/components/field-box";
import {
  CheckboxFilter,
  FilterBar,
  SearchFilter,
  SelectFilter,
  StaffFilter,
} from "@/components/filters";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";

import { QuoteRequestTable } from "@/components/quote-requests/request-list";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { todayIso } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { boolean, literal, searchParams, string } from "@/lib/search-params";
import { quoteRequestsList } from "@/rpc/quote-requests";

const QuoteRequestDialog = openedLater(() =>
  import("@/components/quote-requests/request-dialog").then((m) => m.QuoteRequestDialog),
);

const requestsSearch = searchParams({
  /** Requests still to be priced unless it says otherwise. */
  status: literal(["new", "quoting", "quoted", "closed", "all"] as const),
  customer: string,
  assignedTo: string,
  unassigned: boolean,
  /** Only those past the day the price was due. */
  late: boolean,
  search: string,
});

/** What people asked us to price, soonest due first. */
export const Route = createFileRoute("/_staff/quote-requests/")({
  validateSearch: requestsSearch,
  component: QuoteRequestsPage,
});

const STATUSES: ReadonlyArray<readonly [QuoteRequestStatus | "all", string]> = [
  ["new", "New"],
  ["quoting", "Quoting"],
  ["quoted", "Quoted"],
  ["closed", "Closed"],
  ["all", "Every request"],
];

function QuoteRequestsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { canCall } = useAccess();
  const mayAdd = canCall("createQuoteRequest");
  const [adding, setAdding] = useState(false);
  const customerId = useId();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const customerCode = search.customer?.toUpperCase();
  const list = quoteRequestsList({
    ...(search.status === "all" ? {} : { status: search.status ?? "open" }),
    ...(customerCode ? { customerCode } : {}),
    ...(search.assignedTo ? { assignedTo: search.assignedTo } : {}),
    ...(search.unassigned ? { unassigned: true } : {}),
    ...(search.late ? { dueBefore: todayIso() as IsoDate } : {}),
    ...(search.search ? { search: search.search } : {}),
  });
  return (
    <Page
      title="Quote requests"
      description="What people asked us to price, who has it and by when. A request moves along by itself as its quotes are started and sent."
      actions={
        mayAdd && (
          <Button onClick={() => setAdding(true)}>
            <PlusIcon />
            New request
          </Button>
        )
      }
    >
      {mayAdd && (
        <QuoteRequestDialog
          open={adding}
          onOpenChange={setAdding}
          customerCode={customerCode ?? null}
        />
      )}
      <Section title="Requests">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Search"
              value={search.search ?? ""}
              onChange={(value) => setSearch({ search: value.trim() || undefined })}
            />
            <SelectFilter
              label="Status"
              value={search.status}
              options={STATUSES}
              allLabel="To be priced"
              onChange={(status) => setSearch({ status })}
            />
            <Labelled tight id={customerId} label="Customer" className="w-full sm:w-64">
              <CustomerPicker
                id={customerId}
                value={customerCode ?? null}
                onChange={(customer) => setSearch({ customer: customer ?? undefined })}
                placeholder="All customers"
                noneLabel="All customers"
              />
            </Labelled>
            <StaffFilter
              label="Assigned to"
              value={search.assignedTo}
              onChange={(assignedTo) => setSearch({ assignedTo })}
            />
            <CheckboxFilter
              label="Assigned to nobody"
              checked={search.unassigned === true}
              onChange={(checked) => setSearch({ unassigned: checked || undefined })}
            />
            <CheckboxFilter
              label="Late"
              checked={search.late === true}
              onChange={(checked) => setSearch({ late: checked || undefined })}
            />
          </FilterBar>
          <PagedView query={list} noun="requests">
            {(rows) => <QuoteRequestTable requests={rows} empty="No quote requests match." />}
          </PagedView>
        </div>
      </Section>
    </Page>
  );
}
