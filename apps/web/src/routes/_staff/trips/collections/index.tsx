import { type CollectionTrip, tripLabel } from "@rl-one/domain";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import type { Column } from "@/components/data-table";
import { Page, Section } from "@/components/page";
import { areaText, type CollectionTripTarget } from "@/components/trips/collection-trip";
import { TripList, tripColumns } from "@/components/trips/trip-list";
import { tripListSearch } from "@/components/trips/trip-list-search";
import { TripsNav } from "@/components/trips/trips-nav";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { todayIso } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { collectionTripListAtom } from "@/rpc/collection-trips";

const CollectionTripDialog = openedLater(() =>
  import("@/components/trips/collection-trip-dialog").then((m) => m.CollectionTripDialog),
);

/** Collection trips across days (OrderlineBOX's Collection Trips, PCKm031). */
export const Route = createFileRoute("/_staff/trips/collections/")({
  validateSearch: tripListSearch,
  component: CollectionTripsPage,
});

const columns: ReadonlyArray<Column<CollectionTrip>> = [
  ...tripColumns<CollectionTrip>({
    leaves: (t) => t.departAt,
    link: (t) => (
      <Link
        to="/trips/collections/$tripNo"
        params={{ tripNo: String(t.tripNo) }}
        className="font-mono hover:underline"
      >
        {tripLabel(t.tripNo)}
      </Link>
    ),
    pallets: (t) => t.pallets,
  }),
  {
    header: "Collections",
    numeric: true,
    sort: (t) => t.collections.length,
    cell: (t) => t.collections.length,
  },
  { header: "Suppliers", numeric: true, sort: (t) => t.suppliers, cell: (t) => t.suppliers },
  { header: "Area", numeric: true, sort: (t) => t.areaFt2, cell: (t) => areaText(t.areaFt2) },
];

function CollectionTripsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const go = useNavigate();
  const { canCall } = useAccess();
  const [target, setTarget] = useState<CollectionTripTarget | null>(null);
  return (
    <Page
      title="Collection trips"
      description="Runs on our trucks to fetch goods from suppliers: by status, truck and driver, with what each collects."
      actions={<TripsNav current="collections" />}
    >
      <Section
        title="Trips"
        actions={
          canCall("createCollectionTrip") && (
            <Button size="sm" onClick={() => setTarget({ kind: "new", date: todayIso() })}>
              <PlusIcon />
              New collection trip
            </Button>
          )
        }
      >
        <TripList
          search={search}
          onSearch={(patch) =>
            navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true })
          }
          atomOf={collectionTripListAtom}
          exportAs="collection-trips"
          columns={columns}
          linkRows
          empty="No collection trips match."
        />
      </Section>
      <CollectionTripDialog
        target={target}
        onOpenChange={(open) => !open && setTarget(null)}
        onSaved={(trip) =>
          void go({ to: "/trips/collections/$tripNo", params: { tripNo: String(trip.tripNo) } })
        }
      />
    </Page>
  );
}
