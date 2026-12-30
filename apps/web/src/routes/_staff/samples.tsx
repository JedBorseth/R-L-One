import { type SpecSample, SpecSampleMaking, SpecSampleStatus } from "@rl-one/domain";
import { itemNumber, specSampleMakings, specSampleStatuses } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { CustomerCodeQuery, typedCustomerCode } from "@/components/customer-code-query";
import { type Column, DataTable } from "@/components/data-table";
import { FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink, SpecLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import {
  sampleMakingColumns,
  sampleNotesColumn,
  sampleReplyColumns,
  sampleRequestedColumns,
  sampleStatusColumn,
} from "@/components/specs/sample-columns";
import {
  EditSampleDialog,
  NewSampleDialog,
  SampleReplyDialog,
} from "@/components/specs/sample-dialogs";
import { sampleMakingLabel } from "@/components/specs/sample-job";
import { formatDimensions } from "@/components/specs/spec-format";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date, qty, text } from "@/lib/format";
import { literal, searchParams, string } from "@/lib/search-params";
import { specSamplesList } from "@/rpc/specs";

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
  {
    header: "Item",
    cell: (s) => <SpecLink specNo={s.specNo} versionNo={s.versionNo} />,
    sort: (s) => itemNumber(s.specNo, s.versionNo),
  },
  { header: "Sample", cell: (s) => s.sampleNo, numeric: true, sort: (s) => s.sampleNo },
  {
    header: "Customer",
    cell: (s) => <CustomerLink code={s.customerCode} />,
    sort: (s) => s.customerCode,
  },
  sampleStatusColumn,
  ...sampleMakingColumns(),
  { header: "Qty", cell: (s) => qty(s.quantity), numeric: true, sort: (s) => s.quantity },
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
  { ...sampleNotesColumn, priority: 2 },
];

function SamplesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const [creating, setCreating] = useState(false);
  const [replying, setReplying] = useState<SpecSample | null>(null);
  const [editing, setEditing] = useState<SpecSample | null>(null);
  const { canCall } = useAccess();
  const onEdit = canCall("updateSpecSample") ? setEditing : undefined;
  const onReply = canCall("replySpecSample") ? setReplying : undefined;

  const list = specSamplesList({
    ...(search.status ? { status: search.status } : {}),
    ...(search.making ? { making: search.making } : {}),
    ...(search.customer ? { customerCode: typedCustomerCode(search.customer) } : {}),
  });

  return (
    <Page
      title="Samples"
      description="Sample requests, the job making each, and the customer's reply."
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
      <SampleReplyDialog sample={replying} onOpenChange={(open) => !open && setReplying(null)} />
      <EditSampleDialog sample={editing} onOpenChange={(open) => !open && setEditing(null)} />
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
            <SearchFilter
              label="Customer code"
              className="grid w-full gap-1.5 sm:w-40"
              value={search.customer ?? ""}
              onChange={(customer) => setSearch({ customer: customer || undefined })}
            />
          </FilterBar>
          <CustomerCodeQuery customer={search.customer}>
            <PagedView query={list} noun="samples">
              {(rows) => (
                <DataTable
                  rows={rows}
                  exportAs="samples"
                  columns={[
                    ...sampleColumns,
                    ...sampleReplyColumns(rows, onEdit, onReply, canCall("makeSpecSample")),
                  ]}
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
