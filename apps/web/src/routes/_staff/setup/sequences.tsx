import type { NumberSequence } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { type Column, DataTable } from "@/components/data-table";
import { Page, ReadOnlyNote, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { label } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

export const Route = createFileRoute("/_staff/setup/sequences")({ component: SequencesPage });

const columns: ReadonlyArray<Column<NumberSequence>> = [
  { header: "Series", cell: (s) => label(s.name) },
  {
    header: "Next number",
    cell: (s) => <span className="font-mono">{s.nextValue}</span>,
    numeric: true,
  },
];

function SequencesPage() {
  const atom = RlOneClient.query("listNumberSequences", undefined);
  return (
    <Page
      title="Document numbers"
      description="The number each document series hands out next. Numbers are gap-free: each is taken inside the transaction that writes the document."
    >
      <Section title="Series">
        <QueryView atom={atom}>
          {(rows) => (
            <DataTable rows={rows} columns={columns} rowKey={(s) => s.name} empty="No series." />
          )}
        </QueryView>
      </Section>
      <ReadOnlyNote>
        View only. Raising a series (setNumberSequence) is for cut-over from OrderlineBOX, so
        numbering continues where it left off; it goes through the API and never lowers a number.
      </ReadOnlyNote>
    </Page>
  );
}
