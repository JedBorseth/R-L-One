import { type SpecSample, SpecSampleStatus } from "@rl-one/domain";
import { specSampleStatuses } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink, SpecLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import {
  NewSampleDialog,
  RecordReplyButton,
  SampleReplyDialog,
} from "@/components/specs/sample-dialogs";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date, qty, text } from "@/lib/format";
import { literal, searchParams, string } from "@/lib/search-params";
import { specSamplesQuery } from "@/rpc/specs";

const LIMIT = 200;

const samplesSearch = searchParams({
  status: literal(specSampleStatuses),
  customer: string,
});

export const Route = createFileRoute("/_staff/samples")({
  validateSearch: samplesSearch,
  component: SamplesPage,
});

/** `onReply` is omitted for users who can't record replies. */
const sampleColumns = (
  onReply: ((sample: SpecSample) => void) | undefined,
): ReadonlyArray<Column<SpecSample>> => [
  { header: "Item", cell: (s) => <SpecLink specNo={s.specNo} versionNo={s.versionNo} /> },
  { header: "Sample", cell: (s) => s.sampleNo, numeric: true },
  { header: "Customer", cell: (s) => <CustomerLink code={s.customerCode} /> },
  { header: "Requested", cell: (s) => `${date(s.requestedOn)} · ${text(s.requestedBy)}` },
  { header: "Due", cell: (s) => date(s.dueOn) },
  { header: "Qty", cell: (s) => qty(s.quantity), numeric: true },
  { header: "Status", cell: (s) => <StatusBadge status={s.status} /> },
  {
    header: "Reply",
    cell: (s) =>
      s.status === "pending" ? (
        onReply ? (
          <RecordReplyButton sample={s} onClick={onReply} />
        ) : (
          "Awaiting reply"
        )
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
  const { canCall } = useAccess();
  const columns = sampleColumns(canCall("replySpecSample") ? setReplying : undefined);

  const atom = specSamplesQuery({
    ...(search.status ? { status: search.status } : {}),
    ...(search.customer ? { customerCode: search.customer.toUpperCase() } : {}),
    limit: LIMIT,
  });

  return (
    <Page
      title="Samples"
      description="Sample requests and the customer's reply to each."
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
      <Section title="Sample requests">
        <div className="space-y-4">
          <FilterBar>
            <SelectFilter
              label="Status"
              value={search.status}
              options={SpecSampleStatus.literals}
              onChange={(status) => setSearch({ status })}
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
                rowKey={(s) => s.id}
                limit={LIMIT}
                empty="No samples match."
              />
            )}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}
