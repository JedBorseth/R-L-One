import { useAtomSet } from "@effect/atom-react";
import { type CollectionTrip, type TripStatus, tripLabel, truckPallets } from "@rl-one/domain";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { PackageOpenIcon, PencilIcon, PrinterIcon, Trash2Icon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { RecordTabs } from "@/components/app/record-tabs";
import { ConfirmButton } from "@/components/confirm";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import {
  areaText,
  CollectionList,
  CollectionTripStatus,
  type CollectionTripTarget,
} from "@/components/trips/collection-trip";

import { TripsNav } from "@/components/trips/trips-nav";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { recordNo } from "@/lib/record-no";
import { recordTab, searchParams } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import {
  collectionKeys,
  collectionTripAtom,
  deleteCollectionTripMutation,
  setCollectionTripStatusMutation,
} from "@/rpc/collection-trips";

const CollectionTripDialog = openedLater(() =>
  import("@/components/trips/collection-trip-dialog").then((m) => m.CollectionTripDialog),
);

/** One collection trip: what it fetches from whom, in order (OrderlineBOX PCKm031a). */
export const Route = createFileRoute("/_staff/trips/collections/$tripNo")({
  validateSearch: searchParams(recordTab),
  component: CollectionTripPage,
});

function CollectionTripPage() {
  const { tripNo } = Route.useParams();
  const no = recordNo(tripNo);
  const valid = Number.isInteger(no) && no > 0;
  return (
    <Page
      title={valid ? `Collection trip ${tripLabel(no)}` : "Collection trip"}
      actions={<TripsNav current="collections" />}
    >
      {valid ? (
        <TripView tripNo={no} />
      ) : (
        <p className="text-muted-foreground text-sm">"{tripNo}" is not a trip number.</p>
      )}
    </Page>
  );
}

/** The status moves a trip offers, as the delivery trips do. */
const MOVES: Record<TripStatus, ReadonlyArray<{ to: TripStatus; label: string }>> = {
  planned: [{ to: "dispatched", label: "Truck has left" }],
  dispatched: [
    { to: "done", label: "Back with the goods" },
    { to: "planned", label: "Back to planned" },
  ],
  done: [{ to: "dispatched", label: "Not back yet" }],
};

function TripView({ tripNo }: { readonly tripNo: number }) {
  const atom = collectionTripAtom(tripNo);
  return <QueryView atom={atom}>{(trip) => <TripDetail trip={trip} />}</QueryView>;
}

function TripDetail({ trip }: { readonly trip: CollectionTrip }) {
  const { canCall } = useAccess();
  const navigate = useNavigate();
  const setStatus = useAtomSet(setCollectionTripStatusMutation, { mode: "promiseExit" });
  const remove = useAtomSet(deleteCollectionTripMutation, { mode: "promiseExit" });
  const [editing, setEditing] = useState<CollectionTripTarget | null>(null);
  const canEdit = canCall("setTripCollections");
  const label = tripLabel(trip.tripNo);
  const capacity = truckPallets(trip);
  const suppliers = [...new Map(trip.collections.map((c) => [c.supplierCode, c])).values()];

  const move = async (status: TripStatus) => {
    const exit = await setStatus({
      payload: { tripNo: trip.tripNo, status },
      reactivityKeys: collectionKeys,
    });
    if (Exit.isFailure(exit)) toast.error(describeExit(exit) ?? "Could not change the trip");
  };

  return (
    <>
      <Section
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{label}</span>
            <CollectionTripStatus status={trip.status} />
          </span>
        }
        actions={
          <>
            {canEdit && trip.status === "planned" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setEditing({ kind: "edit", trip })}
              >
                <PencilIcon />
                Edit
              </Button>
            )}
            {canEdit &&
              MOVES[trip.status].map((m) => (
                <Button key={m.to} size="sm" variant="outline" onClick={() => void move(m.to)}>
                  {m.label}
                </Button>
              ))}
            <Button variant="outline" size="sm" asChild>
              <Link to="/trips/collections/$tripNo/print" params={{ tripNo: String(trip.tripNo) }}>
                <PrinterIcon />
                Collection sheet
              </Link>
            </Button>
            {canEdit && trip.status === "planned" && (
              <ConfirmButton
                variant="ghost"
                size="sm"
                aria-label={`Delete ${label}`}
                title={`Delete ${label}?`}
                description="Its lines can go on another trip."
                confirmLabel="Delete trip"
                onConfirm={async () => {
                  const exit = await remove({
                    payload: { tripNo: trip.tripNo },
                    reactivityKeys: collectionKeys,
                  });
                  if (Exit.isSuccess(exit)) {
                    toast.success(`${label} deleted`);
                    void navigate({ to: "/trips/collections" });
                  }
                  return exit;
                }}
              >
                <Trash2Icon />
                Delete
              </ConfirmButton>
            )}
          </>
        }
      >
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
          <Fact term="Day">{formatDate(trip.tripDate)}</Fact>
          <Fact term="Truck">{trip.truckName}</Fact>
          <Fact term="Driver">{trip.driverName ?? "No driver yet"}</Fact>
          <Fact term="Leaves">{trip.departAt ?? "First departure"}</Fact>
          <Fact term="Pallets">
            <span
              className={cn("tabular", trip.pallets > capacity && "text-destructive font-medium")}
              data-testid="collection-pallets"
            >
              {trip.pallets} of {capacity}
            </span>
          </Fact>
          <Fact term="Suppliers">{trip.suppliers}</Fact>
          <Fact term="Collections">{trip.collections.length}</Fact>
          <Fact term="Area">{areaText(trip.areaFt2)}</Fact>
        </dl>
        {trip.notes && <p className="text-muted-foreground mt-3 text-sm">{trip.notes}</p>}
      </Section>
      <RecordTabs
        kind="trip"
        recordKey={trip.tripNo}
        tabs={[
          {
            value: "details",
            label: "Details",
            content: (
              <>
                <Section
                  title="Collections"
                  description={
                    trip.status === "planned"
                      ? "In the order the truck calls. Add lines from the collection schedule."
                      : undefined
                  }
                  actions={
                    <Button variant="outline" size="sm" asChild>
                      <Link to="/collection-schedule">Collection schedule</Link>
                    </Button>
                  }
                >
                  <CollectionList trip={trip} editable={canEdit && trip.status === "planned"} />
                </Section>
                {trip.status !== "planned" &&
                  suppliers.length > 0 &&
                  canCall("receiveSupplierDelivery") && (
                    <Section
                      title="Book in"
                      description="The goods come in on goods-in, a delivery note per supplier."
                    >
                      <ul className="flex flex-wrap gap-2">
                        {suppliers.map((s) => (
                          <li key={s.supplierCode}>
                            <Button variant="outline" size="sm" asChild>
                              <Link
                                to="/goods-in/by-supplier"
                                search={{ supplier: s.supplierCode }}
                              >
                                <PackageOpenIcon />
                                Receive from {s.supplierName}
                              </Link>
                            </Button>
                          </li>
                        ))}
                      </ul>
                    </Section>
                  )}
              </>
            ),
          },
        ]}
      />
      <CollectionTripDialog target={editing} onOpenChange={(open) => !open && setEditing(null)} />
    </>
  );
}

function Fact({ term, children }: { readonly term: string; readonly children: ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs">{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}
