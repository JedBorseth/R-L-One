import type { Flute } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { type Column, DataTable } from "@/components/data-table";
import { Page, ReadOnlyNote, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { inches, qty, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

export const Route = createFileRoute("/_staff/setup/flutes")({ component: FlutesPage });

const columns: ReadonlyArray<Column<Flute>> = [
  { header: "Code", cell: (f) => <span className="font-mono">{f.code}</span> },
  { header: "Description", cell: (f) => text(f.description) },
  { header: "Glue flap", cell: (f) => inches(f.glueFlap16ths), numeric: true },
  { header: "Thickness", cell: (f) => inches(f.thickness16ths), numeric: true },
  { header: "Stack height", cell: (f) => qty(f.stackHeight), numeric: true },
  { header: "Status", cell: (f) => <StatusBadge status={f.active ? "live" : "inactive"} /> },
];

function FlutesPage() {
  const atom = RlOneClient.query("listFlutes", { includeInactive: true });
  return (
    <Page title="Flutes" description="Flutes (PCKm014) with glue flap, thickness and stack height.">
      <Section title="Flutes">
        <QueryView atom={atom}>
          {(rows) => (
            <DataTable
              rows={rows}
              columns={columns}
              rowKey={(f) => f.code}
              empty="No flutes yet."
            />
          )}
        </QueryView>
      </Section>
      <ReadOnlyNote />
    </Page>
  );
}
