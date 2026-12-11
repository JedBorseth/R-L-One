import type { SpecSample } from "@rl-one/domain";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { date, qty, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

const sampleColumns: ReadonlyArray<Column<SpecSample>> = [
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
      s.repliedOn ? `${date(s.repliedOn)} · ${text(s.repliedBy)}: ${text(s.replyNotes)}` : "—",
    className: "max-w-xs whitespace-normal",
  },
];

/** The spec's sample requests and the customer's replies (read-only). */
export function SpecSamples({ specNo }: { readonly specNo: number }) {
  const atom = RlOneClient.query("listSpecSamples", { specNo });
  return (
    <Panel title="Samples" description="Sample requests and the customer's replies">
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable rows={rows} columns={sampleColumns} rowKey={(s) => s.id} empty="No samples." />
        )}
      </QueryView>
    </Panel>
  );
}
