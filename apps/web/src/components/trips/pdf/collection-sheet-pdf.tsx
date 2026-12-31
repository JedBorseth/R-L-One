import { Text, View } from "@react-pdf/renderer";
import { type CollectionTrip, TRIP_STATUS_LABELS, tripLabel } from "@rl-one/domain";
import { TNUM } from "@/components/pdf/kit/text";
import { formatDate, qty } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import { countWord } from "@/lib/units";
import { sheetCalls, sheetSupplierName } from "./trip-pdf-doc";
import {
  AddressBlock,
  Cell,
  FactList,
  HeadRow,
  Letterhead,
  Row,
  type SheetStyles,
} from "./trip-pdf-parts";

/**
 * A collection trip's collection sheet as a PDF page, for the driver: each supplier in the
 * order the truck calls, what to pick up there, and a box for who handed it over. With
 * `supplierCode` it is one supplier's own sheet (OrderlineBOX PCKm031 SupplierSheet), each call
 * keeping its number on the trip. One letter page, shrunk to fit (trip-pdf-file.tsx). Pure: the
 * props carry the trip.
 */

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function CollectionSheet({
  s,
  trip,
  supplierCode,
}: {
  readonly s: SheetStyles;
  readonly trip: CollectionTrip;
  /** Only this supplier's collections, for a supplier's own sheet. */
  readonly supplierCode?: string | undefined;
}) {
  const calls = sheetCalls(trip, supplierCode);
  const lines = calls.flatMap((c) => c.lines);
  const pallets = lines.reduce((n, l) => n + l.pallets, 0);
  const supplierName = sheetSupplierName(trip, supplierCode);
  const w = {
    call: { px: 36 },
    from: { grow: 1 },
    po: { px: 64 },
    item: { grow: 1.25 },
    quantity: { px: 84 },
    pallets: { px: 72 },
    handed: { px: 112 },
  } as const;
  return (
    <>
      <Letterhead
        s={s}
        title="Collection sheet"
        subtitle={
          supplierName ? `To collect from ${endOn(supplierName)}` : "Collect in this order."
        }
      >
        <FactList
          s={s}
          facts={[
            ["Trip", <Text style={s.mono}>{tripLabel(trip.tripNo)}</Text>],
            ["Date", formatDate(trip.tripDate)],
            ["Truck", trip.truckName],
            ["Driver", trip.driverName ?? "—"],
            ["Leaves", trip.departAt ?? "—"],
            ["Status", TRIP_STATUS_LABELS[trip.status]],
          ]}
        />
      </Letterhead>
      <View style={[s.xs, s.gap]}>
        <HeadRow s={s}>
          <Cell s={s} width={w.call}>
            Call
          </Cell>
          <Cell s={s} width={w.from}>
            Collect from
          </Cell>
          <Cell s={s} width={w.po}>
            PO / line
          </Cell>
          <Cell s={s} width={w.item}>
            Item
          </Cell>
          <Cell s={s} width={w.quantity} right>
            Quantity
          </Cell>
          <Cell s={s} width={w.pallets} right>
            Pallets
          </Cell>
          <Cell s={s} width={w.handed}>
            Handed over by
          </Cell>
        </HeadRow>
        {calls.flatMap((call) =>
          call.lines.map((l, j) => (
            <Row s={s} key={l.poLineId}>
              <Cell s={s} width={w.call} style={[TNUM, s.semibold]}>
                {j === 0 ? String(call.callNo) : ""}
              </Cell>
              <Cell s={s} width={w.from}>
                {j === 0 && <AddressBlock s={s} address={l.collectFrom} />}
              </Cell>
              <Cell s={s} width={w.po} style={TNUM}>
                {`${l.poNo}/${l.lineNo}`}
              </Cell>
              <Cell s={s} width={w.item}>
                <Text>
                  {l.partNo && <Text style={s.mono}>{l.partNo} </Text>}
                  {l.description}
                </Text>
                {l.customerName && <Text style={s.muted}>for {l.customerName}</Text>}
              </Cell>
              <Cell s={s} width={w.quantity} right style={TNUM}>
                <Text>
                  {qty(l.tripQty)} {countWord(l.unitCode)}
                </Text>
                {l.tripQty < l.quantity && <Text style={s.muted}>of {qty(l.quantity)}</Text>}
              </Cell>
              <Cell s={s} width={w.pallets} right style={TNUM}>
                <Text>{l.pallets}</Text>
                {l.palletTypes.map((t) => (
                  <Text key={t.palletTypeCode} style={s.muted}>
                    {t.pallets} × {t.palletTypeCode}
                  </Text>
                ))}
              </Cell>
              <Cell s={s} width={w.handed} />
            </Row>
          )),
        )}
      </View>
      <Text style={[s.xs, s.gap]}>
        {[
          plural(calls.length, "call"),
          plural(lines.length, "line"),
          plural(pallets, "pallet"),
          ...(trip.notes ? [trip.notes] : []),
        ].join(" · ")}
      </Text>
    </>
  );
}
