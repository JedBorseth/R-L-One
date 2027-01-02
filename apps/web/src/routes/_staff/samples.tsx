import { type SpecSample, SpecSampleMaking, SpecSampleStatus } from "@rl-one/domain";
import { specSampleMakings, specSampleStatuses } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { customerColumn } from "@/components/account-column";
import { CustomerFilter } from "@/components/account-filter";
import { CustomerCodeQuery, typedCustomerCode } from "@/components/customer-code-query";
import { type Column, DataTable } from "@/components/data-table";
import { FilterBar, SelectFilter } from "@/components/filters";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { useSampleActions } from "@/components/specs/sample-actions";
import {
  sampleMakingColumns,
  sampleNotesColumn,
  sampleOfColumn,
  sampleRequestedColumns,
  sampleStatusColumn,
} from "@/components/specs/sample-columns";

import { sampleMakingLabel } from "@/components/specs/sample-job";
import { formatDimensions } from "@/components/specs/spec-format";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date, qty, text } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { literal, searchParams, string } from "@/lib/search-params";
import { specSamplesList } from "@/rpc/specs";

const NewSampleDialog = openedLater(() =>
  import("@/components/specs/sample-dialogs").then((m) => m.NewSampleDialog),
);

const samplesSearch = searchParams({
  status: literal(specSampleStatuses),
  making: literal(specSampleMakings),
  customer: string,
});

export const Route = createFileRoute("/_staff/samples")({
  validateSearch: samplesSearch,
  component: SamplesPage,
});

const sampleColumns: ReadonlyArray<Column<SpecSample>> = [
  sampleOfColumn,
  {
    header: "Sample",
    priority: 1,
    cell: (s) => s.sampleNo,
    numeric: true,
    sort: (s) => s.sampleNo,
  },
  customerColumn,
  sampleStatusColumn,
  ...sampleMakingColumns(0),
  {
    header: "Qty",
    cell: (s) => qty(s.quantity),
    numeric: true,
    sort: (s) => s.quantity,
  },
  { header: "Due", cell: (s) => date(s.dueOn), sort: (s) => s.dueOn },
  ...sampleRequestedColumns(2),
  {
    header: "Ref",
    priority: 2,
    cell: (s) => <OneLine>{s.customerRef}</OneLine>,
    sort: (s) => s.customerRef,
  },
  {
    header: "Size",
    priority: 2,
    cell: (s) => (
      <span data-whole="">{formatDimensions(s.length16ths, s.width16ths, s.depth16ths)}</span>
    ),
  },
  { header: "Style", priority: 3, cell: (s) => text(s.styleNo), sort: (s) => s.styleNo },
  {
    header: "Grade",
    priority: 3,
    cell: (s) => <OneLine className="max-w-32">{s.grade}</OneLine>,
    sort: (s) => s.grade,
  },
  { ...sampleNotesColumn, priority: 0 },
];

function SamplesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const [creating, setCreating] = useState(false);
  const { canCall } = useAccess();
  const actions = useSampleActions();

  const list = specSamplesList({
    ...(search.status ? { status: search.status } : {}),
    ...(search.making ? { making: search.making } : {}),
    ...(search.customer ? { customerCode: typedCustomerCode(search.customer) } : {}),
  });

  return (
    <Page
      title="Samples"
      description="Sample requests, the job making each, when it was sent, and the customer's reply."
      actions={
        canCall("createSpecSample") ? (
          <Button onClick={() => setCreating(true)}>
            <PlusIcon />
            New sample request
          </Button>
        ) : undefined
      }
    >
      <NewSampleDialog open={creating} onOpenChange={setCreating} />
      {actions.dialogs}
      <Section title="Sample requests">
        <div className="space-y-4">
          <FilterBar>
            <SelectFilter
              label="Status"
              value={search.status}
              options={SpecSampleStatus.literals}
              onChange={(status) => setSearch({ status })}
            />
            <SelectFilter
              label="Making"
              value={search.making}
              options={SpecSampleMaking.literals.map((m) => [m, sampleMakingLabel[m]] as const)}
              onChange={(making) => setSearch({ making })}
            />
            <CustomerFilter
              value={search.customer}
              onChange={(customer) => setSearch({ customer })}
            />
          </FilterBar>
          <CustomerCodeQuery customer={search.customer}>
            <PagedView query={list} noun="samples">
              {(rows) => (
                <DataTable
                  rows={rows}
                  exportAs="samples"
                  columns={[...sampleColumns, ...actions.columns(rows)]}
                  rowKey={(s) => s.id}
                  empty="No samples match."
                />
              )}
            </PagedView>
          </CustomerCodeQuery>
        </div>
      </Section>
    </Page>
  );
}
