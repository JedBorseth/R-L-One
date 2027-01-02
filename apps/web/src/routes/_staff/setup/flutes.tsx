import type { Flute } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import type { Column } from "@/components/data-table";
import { Page, Section } from "@/components/page";
import {
  AddButton,
  column,
  EditButton,
  figures,
  ListOf,
  lastColumn,
  mono,
  statusColumn,
  useRowDialog,
} from "@/components/setup/setup-parts";
import { useAccess } from "@/lib/access";
import { formatNumber, inches } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { flutesAtom } from "@/rpc/setup";

const FluteDialog = openedLater(() =>
  import("@/components/setup/flute-dialog").then((m) => m.FluteDialog),
);

export const Route = createFileRoute("/_staff/setup/flutes")({ component: FlutesPage });

const columns: ReadonlyArray<Column<Flute>> = [
  column("Code", (f) => f.code, mono),
  column("Description", (f) => f.description),
  figures("Glue flap", (f) => f.glueFlap16ths, inches),
  figures("Thickness", (f) => f.thickness16ths, inches),
  figures("Stack height", (f) => f.stackHeight),
  column("Board flutes", (f) => f.boardFlutes.join(" + ")),
  figures("Take-up", (f) => f.takeUp || null, formatNumber),
  {
    header: "End cell",
    cell: (f) =>
      f.cellDiffFrom16ths || f.cellDiffTo16ths
        ? `${inches(f.cellDiffFrom16ths)} – ${inches(f.cellDiffTo16ths)}`
        : "—",
  },
  statusColumn,
];

function FlutesPage() {
  const { add, edit, ...flute } = useRowDialog<Flute>();
  const canEdit = useAccess().canCall("upsertFlute");

  return (
    <Page
      title="Flutes"
      history="flutes"
      description="Flute types with their glue flap, thickness, stack height, board flutes, take-up and end cell difference."
      actions={canEdit && <AddButton onClick={add}>New flute</AddButton>}
    >
      <FluteDialog open={flute.open} flute={flute.row} onOpenChange={flute.onOpenChange} />
      <Section title="Flutes">
        <ListOf
          atom={flutesAtom}
          columns={[
            ...columns,
            ...lastColumn<Flute>(canEdit, (f) => (
              <EditButton of={f.code} onClick={() => edit(f)} />
            )),
          ]}
          rowKey={(f) => f.code}
          onEdit={canEdit && edit}
          empty="No flutes yet."
        />
      </Section>
    </Page>
  );
}
