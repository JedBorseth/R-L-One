import type { Flute } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";

import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatNumber, inches, qty, text } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { flutesAtom } from "@/rpc/setup";

const FluteDialog = openedLater(() =>
  import("@/components/setup/flute-dialog").then((m) => m.FluteDialog),
);

export const Route = createFileRoute("/_staff/setup/flutes")({ component: FlutesPage });

const baseColumns: ReadonlyArray<Column<Flute>> = [
  { header: "Code", cell: (f) => <span className="font-mono">{f.code}</span>, sort: (f) => f.code },
  { header: "Description", cell: (f) => text(f.description), sort: (f) => f.description },
  {
    header: "Glue flap",
    cell: (f) => inches(f.glueFlap16ths),
    numeric: true,
    sort: (f) => f.glueFlap16ths,
  },
  {
    header: "Thickness",
    cell: (f) => inches(f.thickness16ths),
    numeric: true,
    sort: (f) => f.thickness16ths,
  },
  {
    header: "Stack height",
    cell: (f) => qty(f.stackHeight),
    numeric: true,
    sort: (f) => f.stackHeight,
  },
  {
    header: "Board flutes",
    cell: (f) => (f.boardFlutes.length ? f.boardFlutes.join(" + ") : "—"),
    sort: (f) => f.boardFlutes.join(" + "),
  },
  {
    header: "Take-up",
    cell: (f) => (f.takeUp > 0 ? formatNumber(f.takeUp) : "—"),
    numeric: true,
    sort: (f) => f.takeUp || null,
  },
  {
    header: "End cell",
    cell: (f) =>
      f.cellDiffFrom16ths || f.cellDiffTo16ths
        ? `${inches(f.cellDiffFrom16ths)} – ${inches(f.cellDiffTo16ths)}`
        : "—",
  },
  {
    header: "Status",
    cell: (f) => <StatusBadge status={f.active ? "live" : "inactive"} />,
    sort: (f) => (f.active ? 0 : 1),
  },
];

function FlutesPage() {
  const [dialog, setDialog] = useState<{ flute: Flute | null } | null>(null);

  const canEdit = useAccess().canCall("upsertFlute");

  const columns: ReadonlyArray<Column<Flute>> = [
    ...baseColumns,
    ...(canEdit
      ? [
          {
            header: "",
            cell: (f: Flute) => (
              <Button
                variant="outline"
                size="sm"
                aria-label={`Edit ${f.code}`}
                onClick={() => setDialog({ flute: f })}
              >
                Edit
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <Page
      title="Flutes"
      history="flutes"
      description="Flute types with their glue flap, thickness, stack height, board flutes, take-up and end cell difference."
      actions={
        canEdit && (
          <Button size="sm" className="h-8" onClick={() => setDialog({ flute: null })}>
            <PlusIcon />
            New flute
          </Button>
        )
      }
    >
      <FluteDialog
        open={dialog !== null}
        flute={dialog?.flute ?? null}
        onOpenChange={(open) => !open && setDialog(null)}
      />
      <Section title="Flutes">
        <QueryView atom={flutesAtom}>
          {(rows) => (
            <DataTable
              rows={rows}
              columns={columns}
              rowKey={(f) => f.code}
              onRowClick={canEdit ? (flute) => setDialog({ flute }) : undefined}
              empty="No flutes yet."
            />
          )}
        </QueryView>
      </Section>
    </Page>
  );
}
