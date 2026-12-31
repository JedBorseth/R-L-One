import { Text, View } from "@react-pdf/renderer";
import {
  deliveryTimeText,
  TRIP_STATUS_LABELS,
  type TripPickup,
  type TripSheet,
  type TripSheetItem,
  tripLabel,
} from "@rl-one/domain";
import { restrictionLabels } from "@/components/customers/delivery-restrictions";
import { TNUM } from "@/components/pdf/kit/text";
import {
  pickupItemText,
  pickupQtyText,
  tripRows,
  tripWeightText,
} from "@/components/trips/trip-rows";
import { formatDate, qty } from "@/lib/format";
import {
  AddressBlock,
  Cell,
  CheckMark,
  p as cssPx,
  FactList,
  HeadRow,
  Letterhead,
  Row,
  SectionHeading,
  type SheetStyles,
} from "./trip-pdf-parts";

/**
 * A trip's two documents (OrderlineBOX's PCKm028 PickList and Print) as PDF pages: the pick
 * list, what to load in the order it goes on the truck (the last drop first), and the drop
 * list, the stops in driving order for the driver. Collection and quick stops show in their
 * place on both, marked PICK-UP or DROP-OFF, with what to collect. Each prints on one letter
 * page, shrunk to fit (trip-pdf-file.tsx). Pure: the props carry the trip sheet.
 */

const PICKUP_MARK = "PICK-UP";
const DROPOFF_MARK = "DROP-OFF";

/** A quick stop's mark (docs/transport.md, "Board stops"): PICK-UP or DROP-OFF. */
const markOf = (p: TripPickup) => (p.kind === "dropoff" ? DROPOFF_MARK : PICKUP_MARK);

const whereOnTrip = (p: TripPickup) =>
  p.afterStops === 0 ? "before the first drop" : `after drop ${p.afterStops}`;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** What a collection stop picks up, one line per PO line. */
function PickupLines({
  s,
  pickup,
  muted,
}: {
  readonly s: SheetStyles;
  readonly pickup: TripPickup;
  readonly muted?: boolean;
}) {
  return (
    <>
      {pickup.collections.map((c) => (
        <Text key={c.poLineId} style={muted ? s.muted : {}}>
          PO {c.poNo}/{c.lineNo} · {c.partNo ? `${pickupItemText(c)} ` : ""}
          {c.description} · {pickupQtyText(c.tripQty, c)} · {plural(c.pallets, "pallet")}
        </Text>
      ))}
    </>
  );
}

/** When it is to arrive, and its tags from the delivery board. */
function WhenText({
  s,
  of,
}: {
  readonly s: SheetStyles;
  readonly of: Parameters<typeof deliveryTimeText>[0] & {
    readonly tags?: ReadonlyArray<string> | undefined;
  };
}) {
  const time = deliveryTimeText(of);
  return (
    <>
      {time !== null && <Text style={s.semibold}>{time}</Text>}
      {(of.tags?.length ?? 0) > 0 && <Text style={s.medium}>{of.tags?.join(", ")}</Text>}
    </>
  );
}

function TripFacts({ s, sheet }: { readonly s: SheetStyles; readonly sheet: TripSheet }) {
  const { trip } = sheet;
  return (
    <FactList
      s={s}
      facts={[
        ["Trip", <Text style={s.mono}>{tripLabel(trip.tripNo)}</Text>],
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

/** Part number over its description. */
function ItemText({
  s,
  item,
}: {
  readonly s: SheetStyles;
  readonly item: { readonly partNo: string; readonly description: string };
}) {
  return (
    <>
      <Text style={s.medium}>{item.partNo}</Text>
      <Text style={s.muted}>{item.description}</Text>
    </>
  );
}

export function PickList({ s, sheet }: { readonly s: SheetStyles; readonly sheet: TripSheet }) {
  const { trip, items } = sheet;
  // The last drop goes on first, so it comes off last.
  const loadOrder = [...trip.stops].reverse();
  const planned = items.filter((i) => i.despatchNo === null);
  const pallets = trip.stops.reduce((n, st) => n + st.pallets, 0);
  // A PICK-UP or DROP-OFF mark widens the drop column, as it widened the HTML table's.
  const w = {
    load: { px: 38 },
    drop: { px: trip.pickups.length > 0 ? 72 : 36 },
    bol: { px: 76 },
    customer: { grow: 1.15 },
    item: { grow: 1.55 },
    qty: { px: 52 },
    pallets: { grow: 1.5 },
    check: { px: 32 },
    span: { grow: 1 },
    order: { px: 70 },
  } as const;
  return (
    <>
      <Letterhead
        s={s}
        title="Pick list"
        subtitle="Load in this order: the last drop goes on first."
      >
        <TripFacts s={s} sheet={sheet} />
      </Letterhead>
      <View style={[s.xs, s.gap]}>
        <HeadRow s={s}>
          <Cell s={s} width={w.load}>
            Load
          </Cell>
          <Cell s={s} width={w.drop}>
            Drop
          </Cell>
          <Cell s={s} width={w.bol}>
            BOL / order
          </Cell>
          <Cell s={s} width={w.customer}>
            Customer
          </Cell>
          <Cell s={s} width={w.item}>
            Item
          </Cell>
          <Cell s={s} width={w.qty} right>
            Qty
          </Cell>
          <Cell s={s} width={w.pallets}>
            Pallets (location)
          </Cell>
          <Cell s={s} width={w.check}>
            <CheckMark />
          </Cell>
        </HeadRow>
        {[...tripRows(trip)].reverse().flatMap((row) => {
          if (row.kind === "pickup") {
            const p = row.pickup;
            // A quick drop-off is loaded here; anything picked up on the way needs room.
            return [
              <Row s={s} key={`pickup-${p.pickupId}`}>
                <Cell s={s} width={w.load} />
                <Cell s={s} width={w.drop} style={s.semibold}>
                  {markOf(p)}
                </Cell>
                <Cell s={s} width={w.span}>
                  {p.kind === "dropoff" ? (
                    <>
                      <Text>
                        Load for a drop-off {whereOnTrip(p)}: {p.description}
                        {p.pallets > 0 && ` (${plural(p.pallets, "pallet")})`}.
                      </Text>
                      {p.notes && <Text style={s.muted}>{p.notes}</Text>}
                    </>
                  ) : (
                    <>
                      <Text>
                        {p.kind === "collect" ? "Collected" : "Picked up"} on the way,{" "}
                        {whereOnTrip(p)}: {p.kind === "collect" ? p.supplierName : p.description}.
                        {p.pallets > 0 && ` Leave room for ${plural(p.pallets, "pallet")}.`}
                      </Text>
                      <PickupLines s={s} pickup={p} muted />
                    </>
                  )}
                </Cell>
                <Cell s={s} width={w.check} />
              </Row>,
            ];
          }
          const stop = row.stop;
          const i = loadOrder.indexOf(stop);
          const lines = items.filter((it) => it.despatchNo === stop.despatchNo);
          return lines.map((item, j) => (
            <Row s={s} key={`${stop.despatchNo}-${item.salesOrderLineId}-${j}`}>
              <Cell s={s} width={w.load} style={TNUM}>
                {j === 0 ? String(i + 1) : ""}
              </Cell>
              <Cell s={s} width={w.drop} style={TNUM}>
                {j === 0 ? String(stop.seq) : ""}
              </Cell>
              <Cell s={s} width={w.bol}>
                <Text>BOL {stop.despatchNo}</Text>
                <Text style={s.muted}>
                  {item.orderNo}/{item.lineNo}
                </Text>
              </Cell>
              <Cell s={s} width={w.customer}>
                {j === 0 ? stop.deliverTo.name : ""}
              </Cell>
              <Cell s={s} width={w.item}>
                <ItemText s={s} item={item} />
              </Cell>
              <Cell s={s} width={w.qty} right style={TNUM}>
                {qty(item.quantity)}
              </Cell>
              <Cell s={s} width={w.pallets}>
                {palletsText(item)}
              </Cell>
              <Cell s={s} width={w.check} />
            </Row>
          ));
        })}
      </View>
      {planned.length > 0 && (
        <>
          <SectionHeading s={s}>Planned order lines, not on a BOL yet</SectionHeading>
          <View style={s.xs}>
            <HeadRow s={s}>
              <Cell s={s} width={w.order}>
                Order
              </Cell>
              <Cell s={s} width={w.customer}>
                Customer
              </Cell>
              <Cell s={s} width={w.item}>
                Item
              </Cell>
              <Cell s={s} width={w.qty} right>
                Qty
              </Cell>
              <Cell s={s} width={w.pallets}>
                Pallets to pick (location)
              </Cell>
              <Cell s={s} width={w.check}>
                <CheckMark />
              </Cell>
            </HeadRow>
            {planned.map((item) => {
              const line = trip.lines.find((l) => l.salesOrderLineId === item.salesOrderLineId);
              return (
                <Row s={s} key={item.salesOrderLineId}>
                  <Cell s={s} width={w.order}>{`${item.orderNo}/${item.lineNo}`}</Cell>
                  <Cell s={s} width={w.customer}>
                    <Text>{line?.deliverTo.name ?? ""}</Text>
                    {line && <WhenText s={s} of={line} />}
                  </Cell>
                  <Cell s={s} width={w.item}>
                    <ItemText s={s} item={item} />
                  </Cell>
                  <Cell s={s} width={w.qty} right style={TNUM}>
                    {qty(item.quantity)}
                  </Cell>
                  <Cell s={s} width={w.pallets}>
                    {palletsText(item)}
                  </Cell>
                  <Cell s={s} width={w.check} />
                </Row>
              );
            })}
          </View>
        </>
      )}
      <View wrap={false} style={s.xs}>
        <Text style={s.gap}>
          {[
            plural(trip.stops.length, "drop"),
            plural(pallets, "pallet"),
            ...(trip.lines.length > 0
              ? [
                  `${plural(trip.lines.length, "planned line")}, ${plural(
                    trip.lines.reduce((n, l) => n + l.pallets, 0),
                    "pallet",
                  )}`,
                ]
              : []),
            tripWeightText(trip),
            ...(trip.pickups.length > 0
              ? [`${plural(trip.pickups.length, "pick-up")} on the way`]
              : []),
          ].join(" · ")}
        </Text>
        <View style={s.signatures}>
          <Text style={s.signature}>Picked by</Text>
          <View style={{ width: cssPx(32) }} />
          <Text style={s.signature}>Loaded by</Text>
        </View>
      </View>
    </>
  );
}

export function DropList({ s, sheet }: { readonly s: SheetStyles; readonly sheet: TripSheet }) {
  const { trip } = sheet;
  const w = {
    drop: { px: trip.pickups.length > 0 ? 72 : 38 },
    eta: { px: 54 },
    deliverTo: { grow: 1.1 },
    notes: { grow: 1.05 },
    bol: { grow: 0.75 },
    pallets: { px: 52 },
    lb: { px: 48 },
    received: { px: 112 },
  } as const;
  return (
    <>
      <Letterhead
        s={s}
        title="Drop list"
        subtitle={
          trip.estimate
            ? `Back about ${trip.estimate.backAt} · about ${qty(trip.estimate.totalKm)} km (estimated)`
            : undefined
        }
      >
        <TripFacts s={s} sheet={sheet} />
      </Letterhead>
      <View style={[s.xs, s.gap]}>
        <HeadRow s={s}>
          <Cell s={s} width={w.drop}>
            Drop
          </Cell>
          <Cell s={s} width={w.eta}>
            ETA
          </Cell>
          <Cell s={s} width={w.deliverTo}>
            Deliver to
          </Cell>
          <Cell s={s} width={w.notes}>
            When / notes
          </Cell>
          <Cell s={s} width={w.bol}>
            PO / BOL
          </Cell>
          <Cell s={s} width={w.pallets} right>
            Pallets
          </Cell>
          <Cell s={s} width={w.lb} right>
            lb
          </Cell>
          <Cell s={s} width={w.received}>
            Received by / time
          </Cell>
        </HeadRow>
        {tripRows(trip).map((row) => {
          if (row.kind === "pickup") {
            const p = row.pickup;
            return (
              <Row s={s} key={`pickup-${p.pickupId}`}>
                <Cell s={s} width={w.drop} style={s.semibold}>
                  {markOf(p)}
                </Cell>
                <Cell s={s} width={w.eta} style={TNUM}>
                  {p.arriveAt ?? "not est."}
                </Cell>
                <Cell s={s} width={w.deliverTo}>
                  <Text style={s.semibold}>
                    {p.kind === "collect"
                      ? `Collect from ${p.supplierName}`
                      : `${p.kind === "dropoff" ? "Drop off" : "Pick up"}: ${p.description}`}
                  </Text>
                  <AddressBlock s={s} address={p.collectFrom} />
                </Cell>
                <Cell s={s} width={w.notes}>
                  <PickupLines s={s} pickup={p} />
                  {p.notes && <Text style={s.muted}>{p.notes}</Text>}
                </Cell>
                <Cell s={s} width={w.bol} />
                <Cell s={s} width={w.pallets} right style={TNUM}>
                  {p.pallets === 0 ? "" : `${p.kind === "dropoff" ? "−" : "+"}${p.pallets}`}
                </Cell>
                <Cell s={s} width={w.lb} />
                <Cell s={s} width={w.received} />
              </Row>
            );
          }
          const stop = row.stop;
          return (
            <Row s={s} key={stop.despatchNo}>
              <Cell s={s} width={w.drop} style={[TNUM, s.semibold]}>
                {String(stop.seq)}
              </Cell>
              <Cell s={s} width={w.eta} style={TNUM}>
                {stop.arriveAt ?? "—"}
              </Cell>
              <Cell s={s} width={w.deliverTo}>
                <AddressBlock s={s} address={stop.deliverTo} />
              </Cell>
              <Cell s={s} width={w.notes}>
                <WhenText s={s} of={stop} />
                {stop.blind && <Text style={s.semibold}>Blind load</Text>}
                {stop.callAhead && (
                  <Text>Call ahead{stop.callAheadNote ? `: ${stop.callAheadNote}` : ""}</Text>
                )}
                {stop.restrictions.length > 0 && (
                  <Text>{stop.restrictions.map((r) => restrictionLabels[r]).join(", ")}</Text>
                )}
                {stop.orderInstructions.map((o) => (
                  <Text key={o.orderNo} style={s.medium}>
                    {stop.orderInstructions.length > 1 ? `${o.orderNo}: ` : ""}
                    {o.text}
                  </Text>
                ))}
                {stop.deliveryInstructions && (
                  <Text style={s.muted}>{stop.deliveryInstructions}</Text>
                )}
                {stop.driverNote && <Text style={s.medium}>Driver only: {stop.driverNote}</Text>}
              </Cell>
              <Cell s={s} width={w.bol}>
                {stop.customerPos.length > 0 && <Text>PO {stop.customerPos.join(", ")}</Text>}
                <Text>BOL {stop.despatchNo}</Text>
              </Cell>
              <Cell s={s} width={w.pallets} right style={TNUM}>
                {String(stop.pallets)}
              </Cell>
              <Cell s={s} width={w.lb} right style={TNUM}>
                <Text>{stop.weightLb === null ? "—" : qty(stop.weightLb)}</Text>
                {stop.weightEstimated && <Text style={s.muted}>est.</Text>}
              </Cell>
              <Cell s={s} width={w.received} />
            </Row>
          );
        })}
      </View>
      {trip.lines.length > 0 && (
        <>
          <SectionHeading s={s}>Planned order lines, not on a BOL yet</SectionHeading>
          <View style={s.xs}>
            {trip.lines.map((l) => (
              <Row s={s} key={l.salesOrderLineId}>
                <Cell s={s} width={w.deliverTo}>
                  <AddressBlock s={s} address={l.deliverTo} />
                </Cell>
                <Cell s={s} width={w.notes}>
                  <WhenText s={s} of={l} />
                  {l.restrictions.length > 0 && (
                    <Text>{l.restrictions.map((r) => restrictionLabels[r]).join(", ")}</Text>
                  )}
                  {l.specialInstructions && <Text style={s.medium}>{l.specialInstructions}</Text>}
                </Cell>
                <Cell s={s} width={w.bol}>
                  {l.customerPo && <Text>PO {l.customerPo}</Text>}
                  <Text>
                    Order {l.orderNo}/{l.lineNo}
                  </Text>
                  <Text>
                    {l.partNo} · {qty(l.quantity)}
                  </Text>
                </Cell>
                <Cell s={s} width={w.pallets} right style={TNUM}>
                  {String(l.pallets)}
                </Cell>
                <Cell s={s} width={w.lb} right style={TNUM}>
                  {l.weightLb === null ? "—" : qty(l.weightLb)}
                </Cell>
                <Cell s={s} width={w.received} />
              </Row>
            ))}
          </View>
        </>
      )}
      <Text style={[s.xs, s.gap]}>
        {[
          plural(trip.stops.length, "drop"),
          ...(trip.pickups.length > 0 ? [plural(trip.pickups.length, "pick-up")] : []),
          `${trip.spotsUsed} pallet spaces`,
          tripWeightText(trip),
          ...(trip.notes ? [trip.notes] : []),
        ].join(" · ")}
      </Text>
    </>
  );
}
