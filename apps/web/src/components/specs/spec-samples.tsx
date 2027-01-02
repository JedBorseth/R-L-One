import { type SpecSample, type SpecVersionSummary, sampleOfNumber } from "@rl-one/domain";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { QueryView } from "@/components/query-view";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date, qty } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { specSamplesQuery } from "@/rpc/specs";
import { useSampleActions } from "./sample-actions";
import {
  sampleMakingColumns,
  sampleNotesColumn,
  sampleRequestedColumns,
  sampleStatusColumn,
} from "./sample-columns";

const NewSampleDialog = openedLater(() =>
  import("./sample-dialogs").then((m) => m.NewSampleDialog),
);

const sampleColumns: ReadonlyArray<Column<SpecSample>> = [
  { header: "Sample", cell: (s) => s.sampleNo, numeric: true, sort: (s) => s.sampleNo },
  { header: "Item", priority: 3, cell: sampleOfNumber, sort: (s) => s.versionNo },
  sampleStatusColumn,
  // First to go when the table doesn't fit: it is on the samples list too.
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
  const { canCall } = useAccess();
  const actions = useSampleActions();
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
      {actions.dialogs}
      <QueryView atom={atom}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={[...sampleColumns, ...actions.columns(rows)]}
            rowKey={(s) => s.id}
            empty="No samples."
          />
        )}
      </QueryView>
    </Panel>
  );
}
