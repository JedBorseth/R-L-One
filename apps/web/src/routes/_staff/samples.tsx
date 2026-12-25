import { type SpecSample, SpecSampleMaking, SpecSampleStatus } from "@rl-one/domain";
import { specSampleMakings, specSampleStatuses } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { CustomerCodeQuery, typedCustomerCode } from "@/components/customer-code-query";
import { type Column, DataTable } from "@/components/data-table";
import { FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink, SpecLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import {
  EditSampleDialog,
  NewSampleDialog,
  PendingSampleActions,
  SampleReplyDialog,
} from "@/components/specs/sample-dialogs";
import { SampleMaking, sampleMakingLabel } from "@/components/specs/sample-job";
import { formatDimensions } from "@/components/specs/spec-format";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date, qty, text } from "@/lib/format";
import { literal, searchParams, string } from "@/lib/search-params";
import { specSamplesQuery } from "@/rpc/specs";

const LIMIT = 200;

const samplesSearch = searchParams({
  status: literal(specSampleStatuses),
  making: literal(specSampleMakings),
  customer: string,
});

export const Route = createFileRoute("/_staff/samples")({
  validateSearch: samplesSearch,
  component: SamplesPage,
});

/** `onEdit` and `onReply` are omitted for users who can't change requests or record replies. */
const sampleColumns = (
  onEdit: ((sample: SpecSample) => void) | undefined,
  onReply: ((sample: SpecSample) => void) | undefined,
): ReadonlyArray<Column<SpecSample>> => [
  { header: "Item", cell: (s) => <SpecLink specNo={s.specNo} versionNo={s.versionNo} /> },
  { header: "Sample", cell: (s) => s.sampleNo, numeric: true },
  { header: "Customer", cell: (s) => <CustomerLink code={s.customerCode} /> },
  { header: "Ref", cell: (s) => text(s.customerRef) },
  { header: "Style", priority: 2, cell: (s) => text(s.styleNo) },
  { header: "Grade", priority: 2, cell: (s) => text(s.grade) },
  {
    header: "Size",
    cell: (s) => formatDimensions(s.length16ths, s.width16ths, s.depth16ths),
  },
  { header: "Requested", cell: (s) => `${date(s.requestedOn)} · ${text(s.requestedBy)}` },
  { header: "Due", cell: (s) => date(s.dueOn) },
  { header: "Qty", cell: (s) => qty(s.quantity), numeric: true },
  {
    header: "Status / making",
    cell: (s) => (
      <span className="flex flex-col items-start gap-1">
        <StatusBadge status={s.status} />
        <SampleMaking sample={s} />
      </span>
    ),
  },
  {
    header: "Reply",
    cell: (s) =>
      s.status === "pending" ? (
        <PendingSampleActions sample={s} onEdit={onEdit} onReply={onReply} />
      ) : s.repliedOn ? (
        `${date(s.repliedOn)} · ${text(s.repliedBy)}: ${text(s.replyNotes)}`
      ) : (
        "—"
      ),
    className: "max-w-sm whitespace-normal",
  },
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
  const columns = sampleColumns(
    canCall("updateSpecSample") ? setEditing : undefined,
    canCall("replySpecSample") ? setReplying : undefined,
  );

  const atom = specSamplesQuery({
    ...(search.status ? { status: search.status } : {}),
    ...(search.making ? { making: search.making } : {}),
    ...(search.customer ? { customerCode: typedCustomerCode(search.customer) } : {}),
    limit: LIMIT,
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
            <QueryView atom={atom}>
              {(rows) => (
                <DataTable
                  rows={rows}
                  columns={columns}
                  rowKey={(s) => s.id}
                  limit={LIMIT}
                  empty="No samples match."
                />
              )}
            </QueryView>
          </CustomerCodeQuery>
        </div>
      </Section>
    </Page>
  );
}
