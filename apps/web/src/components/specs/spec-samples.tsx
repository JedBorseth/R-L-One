import type { SpecSample, SpecVersionSummary } from "@rl-one/domain";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { cellWithNote } from "@/components/data-table/condensed";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date, qty, text } from "@/lib/format";
import { specSamplesQuery } from "@/rpc/specs";
import {
  EditSampleDialog,
  NewSampleDialog,
  PendingSampleActions,
  SampleReplyDialog,
} from "./sample-dialogs";
import { SampleMaking } from "./sample-job";

/** `onEdit` and `onReply` are omitted for users who can't change requests or record replies. */
const sampleColumns = (
  onEdit: ((sample: SpecSample) => void) | undefined,
  onReply: ((sample: SpecSample) => void) | undefined,
): ReadonlyArray<Column<SpecSample>> => [
  {
    header: "Sample",
    cell: (s) => (
      <span className={cellWithNote}>
        {s.sampleNo}
        <span className="text-muted-foreground text-xs">v{s.versionNo}</span>
      </span>
    ),
    numeric: true,
  },
  // Who asked and who replied are blank for staff without contacts.view.
  {
    header: "Requested / due",
    cell: (s) => (
      <span className={cellWithNote}>
        {[date(s.requestedOn), s.requestedBy].filter(Boolean).join(" · ")}
        <span className="text-muted-foreground text-xs">Due {date(s.dueOn)}</span>
      </span>
    ),
  },
  { header: "Qty", cell: (s) => qty(s.quantity), numeric: true },
  {
    header: "Notes",
    keep: true,
    cell: (s) => text(s.notes),
    className: "max-w-56 whitespace-normal [overflow-wrap:anywhere]",
  },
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
        `${[date(s.repliedOn), s.repliedBy].filter(Boolean).join(" · ")}: ${text(s.replyNotes)}`
      ) : (
        "—"
      ),
    className: "max-w-56 whitespace-normal [overflow-wrap:anywhere]",
  },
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
            columns={sampleColumns(
              canEdit ? setEditing : undefined,
              canReply ? setReplying : undefined,
            )}
            rowKey={(s) => s.id}
            empty="No samples."
          />
        )}
      </QueryView>
    </Panel>
  );
}
