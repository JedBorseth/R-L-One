import type { SpecSample, SpecVersionSummary } from "@rl-one/domain";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { date, qty, text } from "@/lib/format";
import { specSamplesQuery } from "@/rpc/specs";
import { NewSampleDialog, RecordReplyButton, SampleReplyDialog } from "./sample-dialogs";

const sampleColumns = (
  onReply: (sample: SpecSample) => void,
): ReadonlyArray<Column<SpecSample>> => [
  { header: "Sample", cell: (s) => s.sampleNo, numeric: true },
  { header: "Version", cell: (s) => s.versionNo, numeric: true },
  { header: "Requested", cell: (s) => `${date(s.requestedOn)} · ${text(s.requestedBy)}` },
  { header: "Due", cell: (s) => date(s.dueOn) },
  { header: "Qty", cell: (s) => qty(s.quantity), numeric: true },
  { header: "Notes", cell: (s) => text(s.notes), className: "max-w-xs whitespace-normal" },
  { header: "Status", cell: (s) => <StatusBadge status={s.status} /> },
  {
    header: "Reply",
    cell: (s) =>
      s.status === "pending" ? (
        <RecordReplyButton sample={s} onClick={onReply} />
      ) : s.repliedOn ? (
        `${date(s.repliedOn)} · ${text(s.repliedBy)}: ${text(s.replyNotes)}`
      ) : (
        "—"
      ),
    className: "max-w-xs whitespace-normal",
  },
];

/** The spec's sample requests and the customer's replies, with new requests and replies. */
export function SpecSamples({
  specNo,
  versionNo,
  versions,
}: {
  readonly specNo: number;
  /** The version on screen, which a new request starts on. */
  readonly versionNo: number;
  readonly versions: ReadonlyArray<SpecVersionSummary>;
}) {
  const [creating, setCreating] = useState(false);
  const [replying, setReplying] = useState<SpecSample | null>(null);
  const atom = specSamplesQuery({ specNo });
  return (
    <Panel
      title="Samples"
      description="Sample requests and the customer's replies"
      action={
        <Button variant="outline" size="sm" className="h-8" onClick={() => setCreating(true)}>
          <PlusIcon />
          New sample
        </Button>
      }
    >
      <NewSampleDialog
        open={creating}
        onOpenChange={setCreating}
        spec={{ specNo, versionNo, versions }}
      />
      <SampleReplyDialog sample={replying} onOpenChange={(open) => !open && setReplying(null)} />
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={sampleColumns(setReplying)}
            rowKey={(s) => s.id}
            empty="No samples."
          />
        )}
      </QueryView>
    </Panel>
  );
}
