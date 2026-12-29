import type { SpecSample, SpecVersionSummary } from "@rl-one/domain";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { QueryView } from "@/components/query-view";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date, qty } from "@/lib/format";
import { specSamplesQuery } from "@/rpc/specs";
import {
  sampleMakingColumns,
  sampleNotesColumn,
  sampleReplyColumns,
  sampleRequestedColumns,
  sampleStatusColumn,
} from "./sample-columns";
import { EditSampleDialog, NewSampleDialog, SampleReplyDialog } from "./sample-dialogs";

const sampleColumns: ReadonlyArray<Column<SpecSample>> = [
  { header: "Sample", cell: (s) => s.sampleNo, numeric: true, sort: (s) => s.sampleNo },
  { header: "Version", priority: 3, cell: (s) => `v${s.versionNo}`, sort: (s) => s.versionNo },
  sampleStatusColumn,
  // The panel shares the page with others: what is left out here is on the samples list.
  ...sampleMakingColumns(1),
  { header: "Qty", cell: (s) => qty(s.quantity), numeric: true, sort: (s) => s.quantity },
  { header: "Due", priority: 1, cell: (s) => date(s.dueOn), sort: (s) => s.dueOn },
  ...sampleRequestedColumns(3),
  sampleNotesColumn,
];

/** The spec's sample requests and the customer's replies, with new requests and replies. */
export function SpecSamples({
  specNo,
  versionNo,
  versions,
  archived,
}: {
  readonly specNo: string;
  /** The version on screen, which a new request starts on. */
  readonly versionNo: number;
  readonly versions: ReadonlyArray<SpecVersionSummary>;
  /** An archived item can't be made, so no sample of it is asked for. */
  readonly archived: boolean;
}) {
  const [creating, setCreating] = useState(false);
  const [replying, setReplying] = useState<SpecSample | null>(null);
  const [editing, setEditing] = useState<SpecSample | null>(null);
  const { canCall } = useAccess();
  const canReply = canCall("replySpecSample");
  const canEdit = canCall("updateSpecSample");
  const atom = specSamplesQuery({ specNo });
  return (
    <Panel
      title="Samples"
      description="Sample requests, the jobs making them and the customer's replies"
      action={
        canCall("createSpecSample") && !archived ? (
          <Button variant="outline" size="sm" className="h-8" onClick={() => setCreating(true)}>
            <PlusIcon />
            New sample
          </Button>
        ) : undefined
      }
    >
      <NewSampleDialog
        open={creating}
        onOpenChange={setCreating}
        spec={{ specNo, versionNo, versions }}
      />
      <SampleReplyDialog sample={replying} onOpenChange={(open) => !open && setReplying(null)} />
      <EditSampleDialog sample={editing} onOpenChange={(open) => !open && setEditing(null)} />
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={[
              ...sampleColumns,
              ...sampleReplyColumns(
                rows,
                canEdit ? setEditing : undefined,
                canReply ? setReplying : undefined,
                canCall("makeSpecSample"),
              ),
            ]}
            rowKey={(s) => s.id}
            empty="No samples."
          />
        )}
      </QueryView>
    </Panel>
  );
}
