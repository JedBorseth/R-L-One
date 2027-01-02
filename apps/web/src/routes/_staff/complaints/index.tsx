import { useAtomValue } from "@effect/atom-react";
import type { IsoDate } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { MessageSquareWarningIcon } from "lucide-react";
import { useId, useState } from "react";

import { ComplaintList } from "@/components/complaints/complaints";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { Labelled } from "@/components/field-box";
import { DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { PeriodFilter } from "@/components/period-filter";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { openedLater } from "@/lib/preloadable";
import { code, day, literal, searchParams, string } from "@/lib/search-params";
import { complaintReasonsAtom, complaintsList } from "@/rpc/complaints";

const ComplaintDialog = openedLater(() =>
  import("@/components/complaints/complaint-dialog").then((m) => m.ComplaintDialog),
);

const complaintsSearch = searchParams({
  customer: string,
  /** Open complaints unless it says otherwise. */
  status: literal(["closed", "all"] as const),
  reason: code,
  from: day,
  to: day,
});

/** What customers complained about, newest first, with what was done about each. */
export const Route = createFileRoute("/_staff/complaints/")({
  validateSearch: complaintsSearch,
  component: ComplaintsPage,
});

function ComplaintsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const mayRaise = useAccess().canCall("createComplaint");
  const [raising, setRaising] = useState(false);
  const customerId = useId();
  const reasons = AsyncResult.getOrElse(useAtomValue(complaintReasonsAtom), () => []);
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const list = complaintsList({
    customerCode: search.customer?.toUpperCase(),
    status: search.status === "all" ? undefined : (search.status ?? "open"),
    reasonCode: search.reason,
    raisedFrom: search.from as IsoDate | undefined,
    raisedTo: search.to as IsoDate | undefined,
  });
  return (
    <Page
      title="Complaints"
      description="What customers were unhappy with, and the return, redo and credit note that answered it."
      actions={
        mayRaise && (
          <Button onClick={() => setRaising(true)}>
            <MessageSquareWarningIcon />
            Raise complaint
          </Button>
        )
      }
    >
      {mayRaise && <ComplaintDialog open={raising} onOpenChange={setRaising} />}
      <Section title="Complaints">
        <div className="space-y-4">
          <FilterBar>
            <Labelled tight id={customerId} label="Customer" className="w-full sm:w-64">
              <CustomerPicker
                id={customerId}
                value={search.customer?.toUpperCase() ?? null}
                onChange={(customer) => setSearch({ customer: customer ?? undefined })}
                placeholder="All customers"
                noneLabel="All customers"
              />
            </Labelled>
            <SelectFilter
              label="Status"
              value={search.status}
              options={[
                ["closed", "Closed"],
                ["all", "Open and closed"],
              ]}
              allLabel="Open"
              onChange={(status) => setSearch({ status })}
            />
            <SelectFilter
              label="Reason"
              value={search.reason}
              options={reasons.map((r) => [r.code, r.description || r.code] as const)}
              onChange={(reason) => setSearch({ reason })}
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
          <PagedView query={list} noun="complaints">
            {(rows) => (
              <ComplaintList
                complaints={rows}
                showCustomer
                exportAs="complaints"
                empty="No complaints match. Raise one here, or from its order or BOL."
              />
            )}
          </PagedView>
        </div>
      </Section>
    </Page>
  );
}
