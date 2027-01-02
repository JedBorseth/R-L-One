import { type Machine, MachineCapability } from "@rl-one/domain";
import { machineCapabilities } from "@rl-one/domain/literals";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { StatusBadge as ToneBadge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SelectFilter } from "@/components/filters";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { FloorProblemSettings } from "@/components/setup/floor-problem-settings";
import type { MachineDialogTarget } from "@/components/setup/machine-dialog";
import {
  AddButton,
  buttonsColumn,
  column,
  EditButton,
  figures,
  mono,
  oneLine,
  statusColumn,
} from "@/components/setup/setup-parts";
import { SheetRequestSettings } from "@/components/setup/sheet-request-settings";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { label, money, qty, sheetLimitsText, text } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { boolean, code, literal, searchParams } from "@/lib/search-params";
import { machinesKey } from "@/rpc/setup";
import { RlOneClient } from "@/rpc-client";

const MachineDialog = openedLater(() =>
  import("@/components/setup/machine-dialog").then((m) => m.MachineDialog),
);

const machinesSearch = searchParams({
  capability: literal(machineCapabilities),
  inactive: boolean,
  edit: code,
});

export const Route = createFileRoute("/_staff/setup/machines")({
  validateSearch: machinesSearch,
  component: MachinesPage,
});

const columnsFor = (seeCosts: boolean): ReadonlyArray<Column<Machine>> => [
  column("Code", (m) => m.code, mono),
  column("Description", (m) => m.description, oneLine),
  column("Operation", (m) => m.operationCode, text, { priority: 2 }),
  column("Cost centre", (m) => m.costCentreCode, text, { priority: 3 }),
  figures("Crew", (m) => m.operators),
  {
    ...figures("Run speed (/h)", (m) => m.runSpeed),
    cell: (m) =>
      m.active && m.runSpeed <= 0 ? (
        <ToneBadge tone="warning">No speed set</ToneBadge>
      ) : (
        qty(m.runSpeed)
      ),
  },
  figures("Setup (min)", (m) => m.setupMinutes),
  { header: "Sheet W × L", priority: 2, cell: (m) => sheetLimitsText(m) },
  ...(seeCosts
    ? [
        figures<Machine>("Labour /h", (m) => m.labourRate, money, { priority: 2 }),
        figures<Machine>("Variable /h", (m) => m.variableRate, money, { priority: 2 }),
        figures<Machine>("Fixed /h", (m) => m.fixedRate, money, { priority: 2 }),
      ]
    : []),
  column("Capabilities", (m) => m.capabilities.map(label).join(", "), oneLine),
  column("Planned on", (m) => (m.isPlanningResource ? "Self" : m.planningResourceCode), text, {
    priority: 1,
  }),
  statusColumn,
];

function MachinesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const access = useAccess();
  const canEdit = access.canCall("updateMachine");
  const [adding, setAdding] = useState(false);
  const dialog: MachineDialogTarget | null = adding
    ? { kind: "new" }
    : search.edit !== undefined && canEdit
      ? { kind: "edit", code: search.edit }
      : null;
  const edit = (machineCode: string) => void setSearch({ edit: machineCode });
  const closeDialog = () => {
    setAdding(false);
    if (search.edit !== undefined) void setSearch({ edit: undefined });
  };

  const atom = RlOneClient.query(
    "listMachines",
    {
      ...(search.capability ? { capability: search.capability } : {}),
      ...(search.inactive ? { includeInactive: true } : {}),
    },
    { reactivityKeys: [machinesKey] },
  );

  // OrderlineBOX's "recost spec process cost": the items whose route runs on the machine,
  // costed again from the quoting rates (docs/departures.md, "Bulk price changes").
  const canRecost = access.canCall("previewSpecRecost");
  const columns = [
    ...columnsFor(access.can("costs.view")),
    ...buttonsColumn<Machine>(canEdit || canRecost, (m) => (
      <>
        {canRecost && (
          <Button variant="outline" size="sm" asChild>
            <Link
              to="/specs/recost"
              search={{ machine: m.code }}
              aria-label={`Recost items on ${m.code}`}
            >
              Recost
            </Link>
          </Button>
        )}
        {canEdit && <EditButton of={m.code} onClick={() => edit(m.code)} />}
      </>
    )),
  ];

  return (
    <Page
      title="Machines"
      history="machines"
      description="Machines with speeds, crews, rates, capabilities and the planning resource that carries them."
      actions={
        access.canCall("createMachine") && (
          <AddButton onClick={() => setAdding(true)}>New machine</AddButton>
        )
      }
    >
      <MachineDialog target={dialog} onOpenChange={(open) => !open && closeDialog()} />
      <Section title="Machines">
        <div className="space-y-4">
          <FilterBar>
            <SelectFilter
              label="Capability"
              value={search.capability}
              options={MachineCapability.literals}
              onChange={(capability) => setSearch({ capability })}
            />
            <CheckboxFilter
              label="Include inactive"
              checked={search.inactive ?? false}
              onChange={(inactive) => setSearch({ inactive: inactive || undefined })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <>
                <SpeedsMissing machines={rows} />
                <DataTable
                  rows={rows}
                  columns={columns}
                  rowKey={(m) => m.code}
                  onRowClick={canEdit ? (m) => edit(m.code) : undefined}
                  empty="No machines yet."
                />
              </>
            )}
          </QueryView>
        </div>
      </Section>
      <SheetRequestSettings />
      <FloorProblemSettings />
    </Page>
  );
}

/** Machines with no run speed: what that does to the plan and to costs, and how to put it right. */
function SpeedsMissing({ machines }: { readonly machines: ReadonlyArray<Machine> }) {
  const missing = machines.filter((m) => m.active && m.runSpeed <= 0);
  if (missing.length === 0) return null;
  return (
    <div
      role="note"
      aria-label="No speed set"
      className="bg-warning-soft text-warning-ink mb-4 rounded-xl px-4 py-3 text-sm"
    >
      <span className="font-semibold">
        {missing.length} machine{missing.length === 1 ? " has" : "s have"} no run speed
      </span>
      : <span className="font-mono">{missing.map((m) => m.code).join(", ")}</span>. A run on one
      takes no time in the plan and is costed at nothing. Give each its real speed, setup and crew,
      and tick <span className="font-medium">Update spec routes and open jobs</span> so work already
      planned takes them.
    </div>
  );
}
