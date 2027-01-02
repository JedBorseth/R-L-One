import type { Quote, SpecSample } from "@rl-one/domain";
import { useState } from "react";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { QueryView } from "@/components/query-view";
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
import { specSamplesQuery } from "@/rpc/specs";

const NewSampleDialog = openedLater(() =>
  import("@/components/specs/sample-dialogs").then((m) => m.NewSampleDialog),
);

const columns: ReadonlyArray<Column<SpecSample>> = [
  { header: "Sample", cell: (s) => s.sampleNo, numeric: true, sort: (s) => s.sampleNo },
  sampleOfColumn,
  sampleStatusColumn,
  ...sampleMakingColumns(1),
  { header: "Qty", cell: (s) => qty(s.quantity), numeric: true, sort: (s) => s.quantity },
  { header: "Due", priority: 1, cell: (s) => date(s.dueOn), sort: (s) => s.dueOn },
  ...sampleRequestedColumns(3),
  sampleNotesColumn,
];

/**
 * The samples asked for from the quote, any version of it. It needs no item: converting the
 * quote puts its samples on the item it becomes.
 */
export function QuoteSamples({ quote }: { readonly quote: Quote }) {
  const [creating, setCreating] = useState(false);
  const { canCall } = useAccess();
  const actions = useSampleActions();
  const canAsk =
    canCall("createSpecSample") && quote.status !== "lost" && quote.customerCode !== null;
  return (
    <Panel
      title="Samples"
      description={
        quote.specNo === null
          ? "Asked for before there is an item. Converting the quote puts them on its item, and a job can be raised for them then."
          : "Sample requests and the customer's replies"
      }
      action={
        canAsk ? (
          <Button variant="outline" size="sm" className="h-8" onClick={() => setCreating(true)}>
            Ask for a sample
          </Button>
        ) : undefined
      }
    >
      <NewSampleDialog
        open={creating}
        onOpenChange={setCreating}
        quote={{ quoteNo: quote.quoteNo, reference: quote.reference }}
      />
      {actions.dialogs}
      <QueryView atom={specSamplesQuery({ quoteNo: quote.quoteNo })}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={[...columns, ...actions.columns(rows)]}
            rowKey={(s) => s.id}
            empty={
              quote.customerCode === null
                ? "No samples. Pick the quote's customer to ask for one."
                : "No samples."
            }
          />
        )}
      </QueryView>
    </Panel>
  );
}
