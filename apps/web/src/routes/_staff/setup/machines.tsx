import { type Machine, MachineCapability } from "@rl-one/domain";
import { machineCapabilities } from "@rl-one/domain/literals";
import { createFileRoute, Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SelectFilter } from "@/components/filters";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { CutText } from "@/components/setup/cut-text";
import { FloorProblemSettings } from "@/components/setup/floor-problem-settings";
import { MachineDialog, type MachineDialogTarget } from "@/components/setup/machine-dialog";
import { SheetRequestSettings } from "@/components/setup/sheet-request-settings";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { label, money, qty, sheetLimitsText, text } from "@/lib/format";
import { boolean, literal, searchParams } from "@/lib/search-params";
import { machinesKey } from "@/rpc/setup";
import { RlOneClient } from "@/rpc-client";

const machinesSearch = searchParams({
  capability: literal(machineCapabilities),
  inactive: boolean,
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
    wrap: true,
    cell: (m) => text(m.description),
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
    cell: (m) => qty(m.runSpeed),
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
    cell: (m) => <CutText>{capabilitiesText(m)}</CutText>,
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

  const [dialog, setDialog] = useState<MachineDialogTarget | null>(null);

  const atom = RlOneClient.query(
    "listMachines",
    {
      ...(search.capability ? { capability: search.capability } : {}),
      ...(search.inactive ? { includeInactive: true } : {}),
    },
    { reactivityKeys: [machinesKey] },
  );

  const access = useAccess();
  const seeCosts = access.can("costs.view");
  const canEdit = access.canCall("updateMachine");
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
                    onClick={() => setDialog({ kind: "edit", code: m.code })}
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
      description="Machines with speeds, crews, rates, capabilities and the planning resource that carries them."
      actions={
        access.canCall("createMachine") && (
          <Button size="sm" className="h-8" onClick={() => setDialog({ kind: "new" })}>
            <PlusIcon />
            New machine
          </Button>
        )
      }
    >
      <MachineDialog target={dialog} onOpenChange={(open) => !open && setDialog(null)} />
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
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={(m) => m.code}
                onRowClick={canEdit ? (m) => setDialog({ kind: "edit", code: m.code }) : undefined}
                empty="No machines yet."
              />
            )}
          </QueryView>
        </div>
      </Section>
      <SheetRequestSettings />
      <FloorProblemSettings />
    </Page>
  );
}
