import { type Driver, type Truck, telHref } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm";
import type { Column } from "@/components/data-table";
import { CheckboxFilter, FilterBar } from "@/components/filters";
import { emailText } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import {
  AddButton,
  buttonsColumn,
  column,
  EditButton,
  figures,
  ListOf,
  mono,
  statusColumn,
  useConfirmed,
  useRowDialog,
} from "@/components/setup/setup-parts";
import { TransportSettingsForm } from "@/components/setup/transport-settings-form";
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
  column("Code", (t) => t.code, mono),
  column("Name", (t) => t.name, String),
  column("Registration", (t) => t.registration, text, { priority: 2 }),
  column("Type", (t) => t.vehicleType, text, { priority: 3 }),
  {
    header: "Pallets",
    cell: (t) => (t.stackHigh > 1 ? `${t.floorSpots} × ${t.stackHigh}` : qty(t.floorSpots)),
    numeric: true,
    sort: (t) => t.floorSpots * Math.max(t.stackHigh, 1),
  },
  figures("Max weight (lb)", (t) => t.maxWeightLb),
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
          .join(", "),
      ),
  },
  column("Usual driver", (t) => t.usualDriverName),
  statusColumn,
];

const driverColumns: ReadonlyArray<Column<Driver>> = [
  column("Code", (d) => d.code, mono),
  column("Name", (d) => d.name, String),
  column(
    "Mobile",
    (d) => d.mobile,
    (mobile) =>
      mobile ? (
        <a href={telHref(mobile)} className="tabular hover:underline">
          {mobile}
        </a>
      ) : (
        "—"
      ),
  ),
  column(
    "Signs in as",
    (d) => d.email,
    (email) => (email ? emailText(email) : "—"),
  ),
  statusColumn,
];

function TransportSetupPage() {
  const inactive = Route.useSearch().inactive ?? false;
  const navigate = Route.useNavigate();
  const canEdit = useAccess().canCall("saveTruck");
  const trucks = useRowDialog<Truck>();
  const drivers = useRowDialog<Driver>();
  return (
    <Page
      title="Transport"
      history="transport"
      description="Trucks, drivers and how trips are timed. Trips are planned from shipments going on our own truck."
    >
      <TruckDialog on={trucks.on} onOpenChange={trucks.onOpenChange} />
      <DriverDialog on={drivers.on} onOpenChange={drivers.onOpenChange} />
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
      <FleetSection
        noun="truck"
        atom={trucksAtom(inactive)}
        columns={truckColumns}
        setActive={useConfirmed(setTruckActiveMutation, [transportKey])}
        canEdit={canEdit}
        dialog={trucks}
      />
      <FleetSection
        noun="driver"
        atom={driversAtom(inactive)}
        columns={driverColumns}
        setActive={useConfirmed(setDriverActiveMutation, [transportKey])}
        canEdit={canEdit}
        dialog={drivers}
      />
      <Section title="Trip settings">
        <QueryView atom={transportSettingsAtom}>
          {(settings) => <TransportSettingsForm settings={settings} canEdit={canEdit} />}
        </QueryView>
      </Section>
    </Page>
  );
}

/** The trucks, or the drivers, each with buttons to change it and to retire or reinstate it. */
function FleetSection<
  T extends { readonly code: string; readonly name: string; readonly active: boolean },
  E,
>({
  noun,
  atom,
  columns,
  setActive,
  canEdit,
  dialog,
}: {
  readonly noun: "truck" | "driver";
  readonly atom: Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<T>, E>>;
  readonly columns: ReadonlyArray<Column<T>>;
  readonly setActive: (
    payload: { readonly code: string; readonly active: boolean },
    done: string,
  ) => Promise<Exit.Exit<unknown, unknown>>;
  readonly canEdit: boolean;
  readonly dialog: { readonly add: () => void; readonly edit: (row: T) => void };
}) {
  const toggle = async ({ code, name, active }: T) => {
    const exit = await setActive(
      { code, active: !active },
      `${name} ${active ? "retired" : "back in use"}`,
    );
    // Retiring asks first, and its dialog stays open to say why not.
    if (Exit.isFailure(exit) && !active) toast.error(describeExit(exit) ?? "Could not change it");
    return exit;
  };
  return (
    <Section
      title={noun === "truck" ? "Trucks" : "Drivers"}
      actions={canEdit && <AddButton onClick={dialog.add}>New {noun}</AddButton>}
    >
      <ListOf
        atom={atom}
        columns={[
          ...columns,
          ...buttonsColumn<T>(canEdit, (row) => {
            const change = row.active ? "Retire" : "Reinstate";
            return (
              <>
                <EditButton of={row.code} onClick={() => dialog.edit(row)} />
                <ConfirmButton
                  variant="ghost"
                  size="sm"
                  aria-label={`${change} ${row.code}`}
                  title={`Retire ${row.name}?`}
                  description={`Trips already planned keep it. No new trip can take this ${noun} until you reinstate it.`}
                  confirmLabel="Retire"
                  skip={!row.active}
                  onConfirm={() => toggle(row)}
                >
                  {change}
                </ConfirmButton>
              </>
            );
          }),
        ]}
        rowKey={(row) => row.code}
        onEdit={canEdit && dialog.edit}
        empty={`No ${noun}s yet.`}
      />
    </Section>
  );
}
