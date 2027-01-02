import type { CustomerCode, SpecSample } from "@rl-one/domain";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { OneLine } from "@/components/one-line";
import { PagedView } from "@/components/paged-view";
import { useSampleActions } from "@/components/specs/sample-actions";
import {
  sampleMakingColumns,
  sampleNotesColumn,
  sampleOfColumn,
  sampleRequestedColumns,
  sampleStatusColumn,
} from "@/components/specs/sample-columns";

import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date, qty } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { specSamplesList } from "@/rpc/specs";

const NewSampleDialog = openedLater(() =>
  import("@/components/specs/sample-dialogs").then((m) => m.NewSampleDialog),
);

const sampleColumns: ReadonlyArray<Column<SpecSample>> = [
  sampleOfColumn,
  {
    header: "Sample",
    priority: 1,
    cell: (s) => s.sampleNo,
    numeric: true,
    sort: (s) => s.sampleNo,
  },
  {
    header: "Ref",
    priority: 2,
    cell: (s) => <OneLine>{s.customerRef}</OneLine>,
    sort: (s) => s.customerRef,
  },
  sampleStatusColumn,
  ...sampleMakingColumns(1),
  {
    header: "Qty",
    priority: 1,
    cell: (s) => qty(s.quantity),
    numeric: true,
    sort: (s) => s.quantity,
  },
  { header: "Due", priority: 1, cell: (s) => date(s.dueOn), sort: (s) => s.dueOn },
  ...sampleRequestedColumns(3),
  { ...sampleNotesColumn, priority: 2 },
];

/** The samples made for the customer, of any of their items, with what the Samples list does. */
export function CustomerSamples({ code }: { readonly code: CustomerCode }) {
  const [creating, setCreating] = useState(false);
  const { canCall } = useAccess();
  const actions = useSampleActions();
  return (
    <Panel
      title="Samples"
      description="Sample requests for this account, when each was sent and the reply"
      action={
        canCall("createSpecSample") ? (
          <Button variant="outline" size="sm" className="h-8" onClick={() => setCreating(true)}>
            <PlusIcon />
            New sample
          </Button>
        ) : undefined
      }
    >
      <NewSampleDialog open={creating} onOpenChange={setCreating} customerCode={code} />
      {actions.dialogs}
      <PagedView query={specSamplesList({ customerCode: code })} noun="samples">
        {(rows) => (
          <DataTable
            rows={rows}
            columns={[...sampleColumns, ...actions.columns(rows)]}
            rowKey={(s) => s.id}
            empty="No samples."
          />
        )}
      </PagedView>
    </Panel>
  );
}
