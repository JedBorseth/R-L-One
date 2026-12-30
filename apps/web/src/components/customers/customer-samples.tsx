import type { CustomerCode, SpecSample } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { SpecLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { PagedView } from "@/components/paged-view";
import { useSampleActions } from "@/components/specs/sample-actions";
import {
  sampleMakingColumns,
  sampleNotesColumn,
  sampleRequestedColumns,
  sampleStatusColumn,
} from "@/components/specs/sample-columns";
import { NewSampleDialog } from "@/components/specs/sample-dialogs";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date, qty } from "@/lib/format";
import { specSamplesList } from "@/rpc/specs";

const sampleColumns: ReadonlyArray<Column<SpecSample>> = [
  {
    header: "Item",
    cell: (s) => <SpecLink specNo={s.specNo} versionNo={s.versionNo} />,
    sort: (s) => itemNumber(s.specNo, s.versionNo),
  },
  { header: "Sample", cell: (s) => s.sampleNo, numeric: true, sort: (s) => s.sampleNo },
  {
    header: "Ref",
    priority: 2,
    cell: (s) => <OneLine>{s.customerRef}</OneLine>,
    sort: (s) => s.customerRef,
  },
  sampleStatusColumn,
  ...sampleMakingColumns(1),
  { header: "Qty", cell: (s) => qty(s.quantity), numeric: true, sort: (s) => s.quantity },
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
      <NewSampleDialog open={creating} onOpenChange={setCreating} />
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
