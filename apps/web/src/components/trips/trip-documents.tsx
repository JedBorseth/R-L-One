import {
  deliveryWindowLabel,
  TRIP_STATUS_LABELS,
  type TripPickup,
  type TripSheet,
  type TripSheetItem,
  tripLabel,
} from "@rl-one/domain";
import type { ReactNode } from "react";
import { restrictionLabels } from "@/components/customers/delivery-address-dialog";
import {
  AddressBlock,
  FactList,
  Letterhead,
  PrintSheet,
  SectionHeading,
} from "@/components/print/print-page";
import { formatDate, qty } from "@/lib/format";
import { tripRows } from "./collection-stop";

/**
 * A trip's two documents (OrderlineBOX's PCKm028 PickList and Print): the pick list, what to
 * load in the order it goes on the truck (the last drop first), and the drop list, the stops
 * in driving order for the driver. Each prints on one letter page. Collection stops show in
 * their place on both, marked PICK-UP, with what to collect.
 */

/** What a collection stop picks up, one line per PO line. */
function PickupLines({ pickup }: { readonly pickup: TripPickup }) {
  return (
    <>
      {pickup.collections.map((c) => (
        <div key={c.poLineId}>
          PO {c.poNo}/{c.lineNo} · {c.partNo ? `${c.partNo} ` : ""}
          {c.description} · {qty(c.tripQty)} {c.unitCode} · {c.pallets} pallet
          {c.pallets === 1 ? "" : "s"}
        </div>
      ))}
    </>
  );
}

const PICKUP_MARK = "PICK-UP";
const DROPOFF_MARK = "DROP-OFF";

/** A quick stop's mark (docs/transport.md, "Board stops"): PICK-UP or DROP-OFF. */
const markOf = (p: TripPickup) => (p.kind === "dropoff" ? DROPOFF_MARK : PICKUP_MARK);

const whereOnTrip = (p: TripPickup) =>
  p.afterStops === 0 ? "before the first drop" : `after drop ${p.afterStops}`;

const palletText = (n: number) => `${n} pallet${n === 1 ? "" : "s"}`;

export type TripDocumentKind = "pick" | "drop";

export const TRIP_DOCUMENT_TITLES: Record<TripDocumentKind, string> = {
  pick: "Pick list",
  drop: "Drop list",
};

function TripFacts({ sheet }: { readonly sheet: TripSheet }) {
  const { trip } = sheet;
  return (
    <FactList
      className="sm:justify-end print:justify-end"
      facts={[
        ["Trip", <span className="font-mono">{tripLabel(trip.tripNo)}</span>],
        ["Date", formatDate(trip.tripDate)],
        ["Truck", trip.truckName],
        ["Driver", trip.driverName ?? "—"],
        ["Leaves", trip.estimate?.leavesAt ?? trip.departAt ?? "—"],
        ["Status", TRIP_STATUS_LABELS[trip.status]],
      ]}
    />
  );
}

const palletsText = (item: TripSheetItem) =>
  item.pallets.length === 0
    ? "No stock found"
    : item.pallets.map((p) => `#${p.palletId} ${p.locationCode} (${qty(p.quantity)})`).join(", ");

function Th({
  children,
  className,
}: {
  readonly children?: ReactNode;
  readonly className?: string;
}) {
  return (
    <th
      className={`border-foreground border-b px-1 py-1 text-left font-semibold ${className ?? ""}`}
    >
      {children}
    </th>
  );
}
function Td({
  children,
  className,
  colSpan,
}: {
  readonly children?: ReactNode;
  readonly className?: string;
  readonly colSpan?: number;
}) {
  return (
    <td
      colSpan={colSpan}
      className={`border-border border-b px-1 py-1 align-top ${className ?? ""}`}
    >
      {children}
    </td>
  );
}

export function PickListDocument({ sheet }: { readonly sheet: TripSheet }) {
  const { trip, items } = sheet;
  // The last drop goes on first, so it comes off last.
  const loadOrder = [...trip.stops].reverse();
  const planned = items.filter((i) => i.despatchNo === null);
  const pallets = trip.stops.reduce((n, s) => n + s.pallets, 0);
  return (
    <PrintSheet label="Pick list" onePage>
      <Letterhead title="Pick list" subtitle="Load in this order: the last drop goes on first.">
        <TripFacts sheet={sheet} />
      </Letterhead>
      <table className="mt-4 w-full border-collapse text-xs">
        <thead>
          <tr>
            <Th>Load</Th>
            <Th>Drop</Th>
            <Th>BOL / order</Th>
            <Th>Customer</Th>
            <Th>Item</Th>
            <Th className="text-right">Qty</Th>
            <Th>Pallets (location)</Th>
            <Th className="w-8">✓</Th>
          </tr>
        </thead>
        <tbody>
          {[...tripRows(trip)].reverse().flatMap((row) => {
            if (row.kind === "pickup") {
              const p = row.pickup;
              // A quick drop-off is loaded here; anything picked up on the way needs room.
              if (p.kind === "dropoff")
                return [
                  <tr key={`pickup-${p.pickupId}`} className="break-inside-avoid">
                    <Td />
                    <Td className="font-semibold">{DROPOFF_MARK}</Td>
                    <Td colSpan={5}>
                      Load for a drop-off {whereOnTrip(p)}: {p.description}
                      {p.pallets > 0 && ` (${palletText(p.pallets)})`}.
                      {p.notes && <div className="text-muted-foreground">{p.notes}</div>}
                    </Td>
                    <Td />
                  </tr>,
                ];
              return [
                <tr key={`pickup-${p.pickupId}`} className="break-inside-avoid">
                  <Td />
                  <Td className="font-semibold">{PICKUP_MARK}</Td>
                  <Td colSpan={5}>
                    {p.kind === "collect" ? "Collected" : "Picked up"} on the way, {whereOnTrip(p)}:{" "}
                    {p.kind === "collect" ? p.supplierName : p.description}.
                    {p.pallets > 0 && ` Leave room for ${palletText(p.pallets)}.`}
                    <div className="text-muted-foreground">
                      <PickupLines pickup={p} />
                    </div>
                  </Td>
                  <Td />
                </tr>,
              ];
            }
            const stop = row.stop;
            const i = loadOrder.indexOf(stop);
            const lines = items.filter((it) => it.despatchNo === stop.despatchNo);
            return lines.map((item, j) => (
              <tr
                key={`${stop.despatchNo}-${item.salesOrderLineId}-${j}`}
                className="break-inside-avoid"
              >
                <Td className="tabular">{j === 0 ? i + 1 : ""}</Td>
                <Td className="tabular">{j === 0 ? stop.seq : ""}</Td>
                <Td>
                  BOL {stop.despatchNo}
                  <div className="text-muted-foreground">
                    {item.orderNo}/{item.lineNo}
                  </div>
                </Td>
                <Td>{j === 0 ? stop.deliverTo.name : ""}</Td>
                <Td>
                  <span className="font-medium">{item.partNo}</span>
                  <div className="text-muted-foreground">{item.description}</div>
                </Td>
                <Td className="tabular text-right">{qty(item.quantity)}</Td>
                <Td>{palletsText(item)}</Td>
                <Td />
              </tr>
            ));
          })}
        </tbody>
      </table>
      {planned.length > 0 && (
        <section className="mt-4">
          <SectionHeading>Planned order lines, not on a BOL yet</SectionHeading>
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr>
                <Th>Order</Th>
                <Th>Customer</Th>
                <Th>Item</Th>
                <Th className="text-right">Qty</Th>
                <Th>Pallets to pick (location)</Th>
                <Th className="w-8">✓</Th>
              </tr>
            </thead>
            <tbody>
              {planned.map((item) => {
                const line = trip.lines.find((l) => l.salesOrderLineId === item.salesOrderLineId);
                return (
                  <tr key={item.salesOrderLineId} className="break-inside-avoid">
                    <Td>
                      {item.orderNo}/{item.lineNo}
                    </Td>
                    <Td>{line?.deliverTo.name ?? ""}</Td>
                    <Td>
                      <span className="font-medium">{item.partNo}</span>
                      <div className="text-muted-foreground">{item.description}</div>
                    </Td>
                    <Td className="tabular text-right">{qty(item.quantity)}</Td>
                    <Td>{palletsText(item)}</Td>
                    <Td />
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
      <p className="mt-4 text-xs">
        {trip.stops.length} drop{trip.stops.length === 1 ? "" : "s"} · {pallets} pallet
        {pallets === 1 ? "" : "s"} · {qty(trip.weightLb)} lb
        {trip.pickups.length > 0 &&
          ` · ${trip.pickups.length} pick-up${trip.pickups.length === 1 ? "" : "s"} on the way`}
      </p>
      <div className="mt-6 grid grid-cols-2 gap-8 text-xs">
        <div className="border-foreground border-t pt-1">Picked by</div>
        <div className="border-foreground border-t pt-1">Loaded by</div>
      </div>
    </PrintSheet>
  );
}

export function DropListDocument({ sheet }: { readonly sheet: TripSheet }) {
  const { trip } = sheet;
  return (
    <PrintSheet label="Drop list" onePage>
      <Letterhead
        title="Drop list"
        subtitle={
          trip.estimate
            ? `Back about ${trip.estimate.backAt} · about ${qty(trip.estimate.totalKm)} km (estimated)`
            : undefined
        }
      >
        <TripFacts sheet={sheet} />
      </Letterhead>
      <table className="mt-4 w-full border-collapse text-xs">
        <thead>
          <tr>
            <Th>Drop</Th>
            <Th>ETA</Th>
            <Th>Deliver to</Th>
            <Th>When / notes</Th>
            <Th>PO / BOL</Th>
            <Th className="text-right">Pallets</Th>
            <Th className="text-right">lb</Th>
            <Th className="w-28">Received by / time</Th>
          </tr>
        </thead>
        <tbody>
          {tripRows(trip).map((row) => {
            if (row.kind === "pickup") {
              const p = row.pickup;
              return (
                <tr key={`pickup-${p.pickupId}`} className="break-inside-avoid">
                  <Td className="font-semibold">{markOf(p)}</Td>
                  <Td className="tabular">{p.arriveAt ?? "not est."}</Td>
                  <Td>
                    <div className="font-semibold">
                      {p.kind === "collect"
                        ? `Collect from ${p.supplierName}`
                        : `${p.kind === "dropoff" ? "Drop off" : "Pick up"}: ${p.description}`}
                    </div>
                    <AddressBlock address={p.collectFrom} />
                  </Td>
                  <Td>
                    <PickupLines pickup={p} />
                    {p.notes && <div className="text-muted-foreground">{p.notes}</div>}
                  </Td>
                  <Td />
                  <Td className="tabular text-right">
                    {p.pallets === 0 ? "" : `${p.kind === "dropoff" ? "−" : "+"}${p.pallets}`}
                  </Td>
                  <Td />
                  <Td />
                </tr>
              );
            }
            const stop = row.stop;
            return (
              <tr key={stop.despatchNo} className="break-inside-avoid">
                <Td className="tabular font-semibold">{stop.seq}</Td>
                <Td className="tabular">{stop.arriveAt ?? "—"}</Td>
                <Td>
                  <AddressBlock address={stop.deliverTo} />
                </Td>
                <Td>
                  {stop.deliveryWindow !== "any" && (
                    <div>{deliveryWindowLabel(stop.deliveryWindow)}</div>
                  )}
                  {stop.callAhead && (
                    <div>Call ahead{stop.callAheadNote ? `: ${stop.callAheadNote}` : ""}</div>
                  )}
                  {stop.restrictions.length > 0 && (
                    <div>{stop.restrictions.map((r) => restrictionLabels[r]).join(", ")}</div>
                  )}
                  {stop.deliveryInstructions && (
                    <div className="text-muted-foreground">{stop.deliveryInstructions}</div>
                  )}
                </Td>
                <Td>
                  {stop.customerPos.length > 0 && <div>PO {stop.customerPos.join(", ")}</div>}
                  <div>BOL {stop.despatchNo}</div>
                </Td>
                <Td className="tabular text-right">{stop.pallets}</Td>
                <Td className="tabular text-right">
                  {stop.weightLb === null ? "—" : qty(stop.weightLb)}
                </Td>
                <Td />
              </tr>
            );
          })}
        </tbody>
      </table>
      {trip.lines.length > 0 && (
        <section className="mt-4">
          <SectionHeading>Planned order lines, not on a BOL yet</SectionHeading>
          <ul className="text-xs">
            {trip.lines.map((l) => (
              <li key={l.salesOrderLineId}>
                {l.deliverTo.name} · order {l.orderNo}/{l.lineNo} · {l.partNo} · {qty(l.quantity)}
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="mt-4 text-xs">
        {trip.stops.length} drop{trip.stops.length === 1 ? "" : "s"}
        {trip.pickups.length > 0 &&
          ` · ${trip.pickups.length} pick-up${trip.pickups.length === 1 ? "" : "s"}`}{" "}
        · {trip.spotsUsed} pallet spaces · {qty(trip.weightLb)} lb
        {trip.notes && <> · {trip.notes}</>}
      </p>
    </PrintSheet>
  );
}
