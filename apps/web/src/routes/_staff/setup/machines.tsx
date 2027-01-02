import { type Machine, MachineCapability } from "@rl-one/domain";
import { machineCapabilities } from "@rl-one/domain/literals";
import { createFileRoute, Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { StatusBadge as ToneBadge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SelectFilter } from "@/components/filters";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { FloorProblemSettings } from "@/components/setup/floor-problem-settings";
import type { MachineDialogTarget } from "@/components/setup/machine-dialog";
import { SheetRequestSettings } from "@/components/setup/sheet-request-settings";
import { StatusBadge } from "@/components/status-badge";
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
  /** A machine opened for editing, as from a “No speed set” warning. */
  edit: code,
});

export const Route = createFileRoute("/_staff/setup/machines")({
  validateSearch: machinesSearch,
  component: MachinesPage,
});

/** The hourly rates, which only staff with `costs.view` get. */
const rateHeaders = new Set(["Labour /h", "Variable /h", "Fixed /h"]);

const capabilitiesText = (m: Machine) => m.capabilities.map(label).join(", ");
const plannedOn = (m: Machine) => (m.isPlanningResource ? "Self" : m.planningResourceCode);

const baseColumns: ReadonlyArray<Column<Machine>> = [
  { header: "Code", cell: (m) => <span className="font-mono">{m.code}</span>, sort: (m) => m.code },
  {
    header: "Description",
    cell: (m) => <OneLine>{m.description}</OneLine>,
    sort: (m) => m.description,
  },
  {
    header: "Operation",
    priority: 2,
    cell: (m) => text(m.operationCode),
    sort: (m) => m.operationCode,
  },
  {
    header: "Cost centre",
    priority: 3,
    cell: (m) => text(m.costCentreCode),
    sort: (m) => m.costCentreCode,
  },
  { header: "Crew", cell: (m) => qty(m.operators), numeric: true, sort: (m) => m.operators },
  {
    header: "Run speed (/h)",
    cell: (m) =>
      m.active && m.runSpeed <= 0 ? (
        <ToneBadge tone="warning">No speed set</ToneBadge>
      ) : (
        qty(m.runSpeed)
      ),
    numeric: true,
    sort: (m) => m.runSpeed,
  },
  {
    header: "Setup (min)",
    cell: (m) => qty(m.setupMinutes),
    numeric: true,
    sort: (m) => m.setupMinutes,
  },
  { header: "Sheet W × L", priority: 2, cell: (m) => sheetLimitsText(m) },
  {
    header: "Labour /h",
    priority: 2,
    cell: (m) => money(m.labourRate),
    numeric: true,
    sort: (m) => m.labourRate,
  },
  {
    header: "Variable /h",
    priority: 2,
    cell: (m) => money(m.variableRate),
    numeric: true,
    sort: (m) => m.variableRate,
  },
  {
    header: "Fixed /h",
    priority: 2,
    cell: (m) => money(m.fixedRate),
    numeric: true,
    sort: (m) => m.fixedRate,
  },
  {
    header: "Capabilities",
    cell: (m) => <OneLine>{capabilitiesText(m)}</OneLine>,
    sort: capabilitiesText,
  },
  {
    header: "Planned on",
    priority: 1,
    cell: (m) => text(plannedOn(m)),
    sort: plannedOn,
  },
  {
    header: "Status",
    cell: (m) => <StatusBadge status={m.active ? "live" : "inactive"} />,
    sort: (m) => (m.active ? 0 : 1),
  },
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

  const seeCosts = access.can("costs.view");
  // OrderlineBOX's "recost spec process cost": the items whose route runs on the machine,
  // costed again from the quoting rates (docs/departures.md, "Bulk price changes").
  const canRecost = access.canCall("previewSpecRecost");
  const columns: ReadonlyArray<Column<Machine>> = [
    ...baseColumns.filter((c) => seeCosts || !rateHeaders.has(String(c.header))),
    ...(canEdit || canRecost
      ? [
          {
            header: "",
            cell: (m: Machine) => (
              <div className="flex justify-end gap-2">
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
                {canEdit && (
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`Edit ${m.code}`}
                    onClick={() => edit(m.code)}
                  >
                    Edit
                  </Button>
                )}
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <Page
      title="Machines"
      history="machines"
      description="Machines with speeds, crews, rates, capabilities and the planning resource that carries them."
      actions={
        access.canCall("createMachine") && (
          <Button size="sm" className="h-8" onClick={() => setAdding(true)}>
            <PlusIcon />
            New machine
          </Button>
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
