import { Text, View } from "@react-pdf/renderer";
import {
  type DeliveryRestriction,
  deliveryTimeText,
  type TripPickup,
  type TripSheet,
  type TripSheetItem,
} from "@rl-one/domain";
import { restrictionLabels } from "@/components/customers/delivery-restrictions";
import { MUTED, PdfAddress, PdfSectionHeading, SideBySide, XS } from "@/components/pdf/kit/parts";
import { TNUM } from "@/components/pdf/kit/text";
import { COLORS, gaps, type PdfStyle, u } from "@/components/pdf/kit/theme";
import {
  pickupItemText,
  pickupQtyText,
  tripRows,
  tripWeightText,
} from "@/components/trips/trip-rows";
import { qty } from "@/lib/format";
import {
  CheckMark,
  MEDIUM,
  plural,
  SEMIBOLD,
  type SheetRow,
  SheetTable,
  TripLetterhead,
  TripSums,
} from "./trip-pdf-parts";

/**
 * A trip's two documents (OrderlineBOX's PCKm028 PickList and Print): the pick list, what to load
 * in the order it goes on the truck (the last drop first), and the drop list, the stops in driving
 * order for the driver. Collection and quick stops show in their place on both, with what to
 * collect.
 */

/** A quick stop's mark (docs/transport.md, "Board stops"). */
const markOf = (p: TripPickup) => (
  <Text style={MARK}>{p.kind === "dropoff" ? "DROP-OFF" : "PICK-UP"}</Text>
);
/** Without its column's tabular figures, whose hyphen is wider. */
const MARK = { ...SEMIBOLD, fontFeatureSettings: [] } as PdfStyle;

const whereOnTrip = (p: TripPickup) =>
  p.afterStops === 0 ? "before the first drop" : `after drop ${p.afterStops}`;

/** What a collection stop picks up, one line per PO line. */
const PickupLines = ({
  pickup,
  style = {},
}: {
  readonly pickup: TripPickup;
  readonly style?: PdfStyle;
}) =>
  pickup.collections.map((c) => (
    <Text key={c.poLineId} style={style}>
      PO {c.poNo}/{c.lineNo} · {c.partNo ? `${pickupItemText(c)} ` : ""}
      {c.description} · {pickupQtyText(c.tripQty, c)} · {plural(c.pallets, "pallet")}
    </Text>
  ));

/** When it is to arrive, and its tags from the delivery board. */
function WhenText({
  of,
}: {
  readonly of: Parameters<typeof deliveryTimeText>[0] & {
    readonly tags?: ReadonlyArray<string> | undefined;
  };
}) {
  const time = deliveryTimeText(of);
  return (
    <>
      {time !== null && <Text style={SEMIBOLD}>{time}</Text>}
      {(of.tags?.length ?? 0) > 0 && <Text style={MEDIUM}>{of.tags?.join(", ")}</Text>}
    </>
  );
}

const Restrictions = ({ of }: { readonly of: ReadonlyArray<DeliveryRestriction> }) =>
  of.length > 0 && <Text>{of.map((r) => restrictionLabels[r]).join(", ")}</Text>;

const itemCells = (item: TripSheetItem) => ({
  item: (
    <>
      <Text style={MEDIUM}>{item.partNo}</Text>
      <Text style={MUTED}>{item.description}</Text>
    </>
  ),
  qty: qty(item.quantity),
  pallets:
    item.pallets.length === 0
      ? "No stock found"
      : item.pallets.map((p) => `#${p.palletId} ${p.locationCode} (${qty(p.quantity)})`).join(", "),
});

const SIGNATURE: PdfStyle = {
  borderTopWidth: u(1),
  borderTopColor: COLORS.foreground,
  paddingTop: u(4),
};

interface SheetProps {
  readonly tight: boolean;
  readonly sheet: TripSheet;
}

export function PickList({ tight, sheet: { trip, items } }: SheetProps) {
  const y = gaps(tight);
  // The last drop goes on first, so it comes off last.
  const loadOrder = [...trip.stops].reverse();
  const planned = items.filter((i) => i.despatchNo === null);
  const pallets = trip.stops.reduce((n, st) => n + st.pallets, 0);
  const ends = {
    load: { head: "Load", width: { px: 38 }, style: TNUM },
    // A PICK-UP or DROP-OFF mark widens the drop column.
    drop: { head: "Drop", width: { px: trip.pickups.length > 0 ? 72 : 36 }, style: TNUM },
  };
  const middle = {
    customer: { head: "Customer", width: { grow: 1.15 } },
    item: { head: "Item", width: { grow: 1.55 } },
    qty: { head: "Qty", width: { px: 52 }, right: true, style: TNUM },
  };
  const check = { head: <CheckMark />, width: { px: 32 } };
  type Key = "load" | "drop" | "bol" | "customer" | "item" | "qty" | "pallets" | "check" | "span";
  const rows = [...tripRows(trip)].reverse().flatMap((row): ReadonlyArray<SheetRow<Key>> => {
    if (row.kind === "pickup") {
      const p = row.pickup;
      // A quick drop-off is loaded here; anything picked up on the way needs room.
      const span =
        p.kind === "dropoff" ? (
          <>
            <Text>
              Load for a drop-off {whereOnTrip(p)}: {p.description}
              {p.pallets > 0 && ` (${plural(p.pallets, "pallet")})`}.
            </Text>
            {p.notes && <Text style={MUTED}>{p.notes}</Text>}
          </>
        ) : (
          <>
            <Text>
              {p.kind === "collect" ? "Collected" : "Picked up"} on the way, {whereOnTrip(p)}:{" "}
              {p.kind === "collect" ? p.supplierName : p.description}.
              {p.pallets > 0 && ` Leave room for ${plural(p.pallets, "pallet")}.`}
            </Text>
            <PickupLines pickup={p} style={MUTED} />
          </>
        );
      return [
        {
          key: `pickup-${p.pickupId}`,
          columns: { ...ends, span: { width: { grow: 1 } }, check },
          cells: { drop: markOf(p), span },
        },
      ];
    }
    const { stop } = row;
    return items
      .filter((it) => it.despatchNo === stop.despatchNo)
      .map((item, j) => ({
        key: `${stop.despatchNo}-${item.salesOrderLineId}-${j}`,
        cells: {
          ...(j === 0
            ? {
                load: String(loadOrder.indexOf(stop) + 1),
                drop: String(stop.seq),
                customer: stop.deliverTo.name,
              }
            : {}),
          bol: (
            <>
              <Text>BOL {stop.despatchNo}</Text>
              <Text style={MUTED}>
                {item.orderNo}/{item.lineNo}
              </Text>
            </>
          ),
          ...itemCells(item),
        },
      }));
  });
  return (
    <>
      <TripLetterhead
        title="Pick list"
        subtitle="Load in this order: the last drop goes on first."
        trip={trip}
        leaves={trip.estimate?.leavesAt ?? trip.departAt}
        tight={tight}
      />
      <SheetTable
        tight={tight}
        above={y(16)}
        columns={{
          ...ends,
          bol: { head: "BOL / order", width: { px: 76 } },
          ...middle,
          pallets: { head: "Pallets (location)", width: { grow: 1.5 } },
          check,
        }}
        rows={rows}
      />
      {planned.length > 0 && (
        <>
          <PdfSectionHeading above={y(16)}>Planned order lines, not on a BOL yet</PdfSectionHeading>
          <SheetTable
            tight={tight}
            columns={{
              order: { head: "Order", width: { px: 70 } },
              ...middle,
              pallets: { head: "Pallets to pick (location)", width: { grow: 1.5 } },
              check,
            }}
            rows={planned.map((item) => {
              const line = trip.lines.find((l) => l.salesOrderLineId === item.salesOrderLineId);
              return {
                key: item.salesOrderLineId,
                cells: {
                  order: `${item.orderNo}/${item.lineNo}`,
                  customer: (
                    <>
                      <Text>{line?.deliverTo.name ?? ""}</Text>
                      {line && <WhenText of={line} />}
                    </>
                  ),
                  ...itemCells(item),
                },
              };
            })}
          />
        </>
      )}
      <View wrap={false} style={XS}>
        <TripSums
          tight={tight}
          parts={[
            plural(trip.stops.length, "drop"),
            plural(pallets, "pallet"),
            trip.lines.length > 0 &&
              `${plural(trip.lines.length, "planned line")}, ${plural(
                trip.lines.reduce((n, l) => n + l.pallets, 0),
                "pallet",
              )}`,
            tripWeightText(trip),
            trip.pickups.length > 0 && `${plural(trip.pickups.length, "pick-up")} on the way`,
          ]}
        />
        <SideBySide gap={32} style={{ marginTop: y(24) }}>
          <Text style={SIGNATURE}>Picked by</Text>
          <Text style={SIGNATURE}>Loaded by</Text>
        </SideBySide>
      </View>
    </>
  );
}

export function DropList({ tight, sheet: { trip } }: SheetProps) {
  const y = gaps(tight);
  const shared = {
    deliverTo: { head: "Deliver to", width: { grow: 1.1 } },
    notes: { head: "When / notes", width: { grow: 1.05 } },
    bol: { head: "PO / BOL", width: { grow: 0.75 } },
    pallets: { head: "Pallets", width: { px: 52 }, right: true, style: TNUM },
    lb: { head: "lb", width: { px: 48 }, right: true, style: TNUM },
    received: { head: "Received by / time", width: { px: 112 } },
  };
  return (
    <>
      <TripLetterhead
        title="Drop list"
        subtitle={
          trip.estimate
            ? `Back about ${trip.estimate.backAt} · about ${qty(trip.estimate.totalKm)} km (estimated)`
            : undefined
        }
        trip={trip}
        leaves={trip.estimate?.leavesAt ?? trip.departAt}
        tight={tight}
      />
      <SheetTable
        tight={tight}
        above={y(16)}
        columns={{
          drop: {
            head: "Drop",
            width: { px: trip.pickups.length > 0 ? 72 : 38 },
            style: { ...TNUM, ...SEMIBOLD },
          },
          eta: { head: "ETA", width: { px: 54 }, style: TNUM },
          ...shared,
        }}
        rows={tripRows(trip).map((row) => {
          if (row.kind === "pickup") {
            const p = row.pickup;
            return {
              key: `pickup-${p.pickupId}`,
              cells: {
                drop: markOf(p),
                eta: p.arriveAt ?? "not est.",
                deliverTo: (
                  <>
                    <Text style={SEMIBOLD}>
                      {p.kind === "collect"
                        ? `Collect from ${p.supplierName}`
                        : `${p.kind === "dropoff" ? "Drop off" : "Pick up"}: ${p.description}`}
                    </Text>
                    <PdfAddress address={p.collectFrom} driver />
                  </>
                ),
                notes: (
                  <>
                    <PickupLines pickup={p} />
                    {p.notes && <Text style={MUTED}>{p.notes}</Text>}
                  </>
                ),
                pallets: p.pallets === 0 ? "" : `${p.kind === "dropoff" ? "−" : "+"}${p.pallets}`,
              },
            };
          }
          const { stop } = row;
          return {
            key: stop.despatchNo,
            cells: {
              drop: String(stop.seq),
              eta: stop.arriveAt ?? "—",
              deliverTo: <PdfAddress address={stop.deliverTo} driver />,
              notes: (
                <>
                  <WhenText of={stop} />
                  {stop.blind && <Text style={SEMIBOLD}>Blind load</Text>}
                  {stop.callAhead && (
                    <Text>Call ahead{stop.callAheadNote ? `: ${stop.callAheadNote}` : ""}</Text>
                  )}
                  <Restrictions of={stop.restrictions} />
                  {stop.orderInstructions.map((o) => (
                    <Text key={o.orderNo} style={MEDIUM}>
                      {stop.orderInstructions.length > 1 ? `${o.orderNo}: ` : ""}
                      {o.text}
                    </Text>
                  ))}
                  {stop.deliveryInstructions && (
                    <Text style={MUTED}>{stop.deliveryInstructions}</Text>
                  )}
                  {stop.driverNote && <Text style={MEDIUM}>Driver only: {stop.driverNote}</Text>}
                </>
              ),
              bol: (
                <>
                  {stop.customerPos.length > 0 && <Text>PO {stop.customerPos.join(", ")}</Text>}
                  <Text>BOL {stop.despatchNo}</Text>
                </>
              ),
              pallets: String(stop.pallets),
              lb: (
                <>
                  <Text>{stop.weightLb === null ? "—" : qty(stop.weightLb)}</Text>
                  {stop.weightEstimated && <Text style={MUTED}>est.</Text>}
                </>
              ),
            },
          };
        })}
      />
      {trip.lines.length > 0 && (
        <>
          <PdfSectionHeading above={y(16)}>Planned order lines, not on a BOL yet</PdfSectionHeading>
          <SheetTable
            tight={tight}
            heads={false}
            columns={shared}
            rows={trip.lines.map((l) => ({
              key: l.salesOrderLineId,
              cells: {
                deliverTo: <PdfAddress address={l.deliverTo} driver />,
                notes: (
                  <>
                    <WhenText of={l} />
                    <Restrictions of={l.restrictions} />
                    {l.specialInstructions && <Text style={MEDIUM}>{l.specialInstructions}</Text>}
                  </>
                ),
                bol: (
                  <>
                    {l.customerPo && <Text>PO {l.customerPo}</Text>}
                    <Text>
                      Order {l.orderNo}/{l.lineNo}
                    </Text>
                    <Text>
                      {l.partNo} · {qty(l.quantity)}
                    </Text>
                  </>
                ),
                pallets: String(l.pallets),
                lb: l.weightLb === null ? "—" : qty(l.weightLb),
              },
            }))}
          />
        </>
      )}
      <TripSums
        tight={tight}
        parts={[
          plural(trip.stops.length, "drop"),
          trip.pickups.length > 0 && plural(trip.pickups.length, "pick-up"),
          `${trip.spotsUsed} pallet spaces`,
          tripWeightText(trip),
          trip.notes,
        ]}
      />
    </>
  );
}
