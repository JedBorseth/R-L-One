import { useAtomSet } from "@effect/atom-react";
import { type Driver, type Truck, telHref } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar } from "@/components/filters";
import { emailText } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import type { SetupTarget } from "@/components/setup/transport-dialogs";
import { TransportSettingsForm } from "@/components/setup/transport-settings-form";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { qty, text } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { boolean, searchParams } from "@/lib/search-params";
import {
  driversAtom,
  setDriverActiveMutation,
  setTruckActiveMutation,
  transportKey,
  transportSettingsAtom,
  trucksAtom,
} from "@/rpc/transport";

const TruckDialog = openedLater(() =>
  import("@/components/setup/transport-dialogs").then((m) => m.TruckDialog),
);
const DriverDialog = openedLater(() =>
  import("@/components/setup/transport-dialogs").then((m) => m.DriverDialog),
);

const transportSearch = searchParams({ inactive: boolean });

export const Route = createFileRoute("/_staff/setup/transport")({
  validateSearch: transportSearch,
  component: TransportSetupPage,
});

const truckColumns: ReadonlyArray<Column<Truck>> = [
  { header: "Code", cell: (t) => <span className="font-mono">{t.code}</span>, sort: (t) => t.code },
  { header: "Name", cell: (t) => t.name, sort: (t) => t.name },
  {
    header: "Registration",
    priority: 2,
    cell: (t) => text(t.registration || null),
    sort: (t) => t.registration,
  },
  {
    header: "Type",
    priority: 3,
    cell: (t) => text(t.vehicleType || null),
    sort: (t) => t.vehicleType,
  },
  {
    header: "Pallets",
    cell: (t) => (t.stackHigh > 1 ? `${t.floorSpots} × ${t.stackHigh}` : qty(t.floorSpots)),
    numeric: true,
    sort: (t) => t.floorSpots * Math.max(t.stackHigh, 1),
  },
  {
    header: "Max weight (lb)",
    cell: (t) => qty(t.maxWeightLb),
    numeric: true,
    sort: (t) => t.maxWeightLb,
  },
  {
    header: "Restrictions met",
    priority: 2,
    cell: (t) =>
      text(
        [
          t.tailLift && "Tail lift",
          t.shortVehicle && "Short vehicle",
          t.rearLoading && "Rear loading",
        ]
          .filter(Boolean)
          .join(", ") || null,
      ),
  },
  {
    header: "Usual driver",
    cell: (t) => text(t.usualDriverName),
    sort: (t) => t.usualDriverName,
  },
  {
    header: "Status",
    cell: (t) => <StatusBadge status={t.active ? "live" : "inactive"} />,
    sort: (t) => (t.active ? 0 : 1),
  },
];

const driverColumns: ReadonlyArray<Column<Driver>> = [
  { header: "Code", cell: (d) => <span className="font-mono">{d.code}</span>, sort: (d) => d.code },
  { header: "Name", cell: (d) => d.name, sort: (d) => d.name },
  {
    header: "Mobile",
    cell: (d) =>
      d.mobile ? (
        <a href={telHref(d.mobile)} className="tabular hover:underline">
          {d.mobile}
        </a>
      ) : (
        "—"
      ),
    sort: (d) => d.mobile,
  },
  {
    header: "Signs in as",
    cell: (d) => (d.email ? emailText(d.email) : "—"),
    sort: (d) => d.email,
  },
  {
    header: "Status",
    cell: (d) => <StatusBadge status={d.active ? "live" : "inactive"} />,
    sort: (d) => (d.active ? 0 : 1),
  },
];

function TransportSetupPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const inactive = search.inactive ?? false;
  const { canCall } = useAccess();
  const canEdit = canCall("saveTruck");
  const [truck, setTruck] = useState<SetupTarget<Truck> | null>(null);
  const [driver, setDriver] = useState<SetupTarget<Driver> | null>(null);
  const setTruckActive = useAtomSet(setTruckActiveMutation, { mode: "promiseExit" });
  const setDriverActive = useAtomSet(setDriverActiveMutation, { mode: "promiseExit" });

  const toggle = async (
    kind: "truck" | "driver",
    row: { readonly code: string; readonly name: string; readonly active: boolean },
  ) => {
    const payload = {
      payload: { code: row.code, active: !row.active },
      reactivityKeys: [transportKey],
    };
    const exit: Exit.Exit<unknown, unknown> =
      kind === "truck" ? await setTruckActive(payload) : await setDriverActive(payload);
    if (Exit.isSuccess(exit))
      toast.success(`${row.name} ${row.active ? "retired" : "back in use"}`);
    // Retiring asks first, and its dialog stays open to say why not.
    else if (!row.active) toast.error(describeExit(exit) ?? "Could not change it");
    return exit;
  };

  const actions = <T extends { code: string; name: string; active: boolean }>(
    kind: "truck" | "driver",
    edit: (row: T) => void,
  ): Column<T> => ({
    header: "",
    cell: (row) => (
      <div className="flex justify-end gap-2">
        <Button
          variant="outline"
          size="sm"
          aria-label={`Edit ${row.code}`}
          onClick={() => edit(row)}
        >
          Edit
        </Button>
        <ConfirmButton
          variant="ghost"
          size="sm"
          aria-label={`${row.active ? "Retire" : "Reinstate"} ${row.code}`}
          title={`Retire ${row.name}?`}
          description={`Trips already planned keep it. No new trip can take ${kind === "truck" ? "this truck" : "this driver"} until you reinstate it.`}
          confirmLabel="Retire"
          skip={!row.active}
          onConfirm={() => toggle(kind, row)}
        >
          {row.active ? "Retire" : "Reinstate"}
        </ConfirmButton>
      </div>
    ),
  });

  return (
    <Page
      title="Transport"
      history="transport"
      description="Trucks, drivers and how trips are timed. Trips are planned from shipments going on our own truck."
    >
      <TruckDialog target={truck} onOpenChange={(open) => !open && setTruck(null)} />
      <DriverDialog target={driver} onOpenChange={(open) => !open && setDriver(null)} />
      <FilterBar>
        <CheckboxFilter
          label="Include retired"
          checked={inactive}
          onChange={(value) =>
            navigate({
              search: (prev) => ({ ...prev, inactive: value || undefined }),
              replace: true,
            })
          }
        />
      </FilterBar>
      <Section
        title="Trucks"
        actions={
          canEdit && (
            <Button size="sm" className="h-8" onClick={() => setTruck({ kind: "new" })}>
              <PlusIcon />
              New truck
            </Button>
          )
        }
      >
        <QueryView atom={trucksAtom(inactive)}>
          {(rows) => (
            <DataTable
              rows={rows}
              columns={
                canEdit
                  ? [
                      ...truckColumns,
                      actions<Truck>("truck", (row) => setTruck({ kind: "edit", row })),
                    ]
                  : truckColumns
              }
              rowKey={(t) => t.code}
              onRowClick={canEdit ? (row) => setTruck({ kind: "edit", row }) : undefined}
              empty="No trucks yet."
            />
          )}
        </QueryView>
      </Section>
      <Section
        title="Drivers"
        actions={
          canEdit && (
            <Button size="sm" className="h-8" onClick={() => setDriver({ kind: "new" })}>
              <PlusIcon />
              New driver
            </Button>
          )
        }
      >
        <QueryView atom={driversAtom(inactive)}>
          {(rows) => (
            <DataTable
              rows={rows}
              columns={
                canEdit
                  ? [
                      ...driverColumns,
                      actions<Driver>("driver", (row) => setDriver({ kind: "edit", row })),
                    ]
                  : driverColumns
              }
              rowKey={(d) => d.code}
              onRowClick={canEdit ? (row) => setDriver({ kind: "edit", row }) : undefined}
              empty="No drivers yet."
            />
          )}
        </QueryView>
      </Section>
      <Section title="Trip settings">
        <QueryView atom={transportSettingsAtom}>
          {(settings) => <TransportSettingsForm settings={settings} canEdit={canEdit} />}
        </QueryView>
      </Section>
    </Page>
  );
}
