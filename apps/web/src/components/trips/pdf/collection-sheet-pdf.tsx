import { Text } from "@react-pdf/renderer";
import type { CollectionTrip } from "@rl-one/domain";
import { MUTED, PdfAddress } from "@/components/pdf/kit/parts";
import { TNUM } from "@/components/pdf/kit/text";
import { FONT, gaps } from "@/components/pdf/kit/theme";
import { qty } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import { countWord } from "@/lib/units";
import { sheetCalls, sheetSupplierName } from "./trip-pdf-doc";
import { plural, SEMIBOLD, SheetTable, TripLetterhead, TripSums } from "./trip-pdf-parts";

/**
 * A collection trip's collection sheet, for the driver: each supplier in the order the truck
 * calls, what to pick up there, and a box for who handed it over. With `supplierCode` it is one
 * supplier's own sheet (OrderlineBOX PCKm031 SupplierSheet).
 */
export function CollectionSheet({
  tight,
  trip,
  supplierCode,
}: {
  readonly tight: boolean;
  readonly trip: CollectionTrip;
  readonly supplierCode?: string | undefined;
}) {
  const calls = sheetCalls(trip, supplierCode);
  const lines = calls.flatMap((c) => c.lines);
  const pallets = lines.reduce((n, l) => n + l.pallets, 0);
  const supplierName = sheetSupplierName(trip, supplierCode);
  return (
    <>
      <TripLetterhead
        title="Collection sheet"
        subtitle={
          supplierName ? `To collect from ${endOn(supplierName)}` : "Collect in this order."
        }
        trip={trip}
        tight={tight}
      />
      <SheetTable
        tight={tight}
        above={gaps(tight)(16)}
        columns={{
          call: { head: "Call", width: { px: 36 }, style: { ...TNUM, ...SEMIBOLD } },
          from: { head: "Collect from", width: { grow: 1 } },
          po: { head: "PO / line", width: { px: 64 }, style: TNUM },
          item: { head: "Item", width: { grow: 1.25 } },
          quantity: { head: "Quantity", width: { px: 84 }, right: true, style: TNUM },
          pallets: { head: "Pallets", width: { px: 72 }, right: true, style: TNUM },
          handed: { head: "Handed over by", width: { px: 112 } },
        }}
        rows={calls.flatMap((call) =>
          call.lines.map((l, j) => ({
            key: l.poLineId,
            cells: {
              call: j === 0 ? String(call.callNo) : "",
              from: j === 0 && <PdfAddress address={l.collectFrom} driver />,
              po: `${l.poNo}/${l.lineNo}`,
              item: (
                <>
                  <Text>
                    {l.partNo && <Text style={{ fontFamily: FONT.mono }}>{l.partNo} </Text>}
                    {l.description}
                  </Text>
                  {l.customerName && <Text style={MUTED}>for {l.customerName}</Text>}
                </>
              ),
              quantity: (
                <>
                  <Text>
                    {qty(l.tripQty)} {countWord(l.unitCode)}
                  </Text>
                  {l.tripQty < l.quantity && <Text style={MUTED}>of {qty(l.quantity)}</Text>}
                </>
              ),
              pallets: (
                <>
                  <Text>{l.pallets}</Text>
                  {l.palletTypes.map((t) => (
                    <Text key={t.palletTypeCode} style={MUTED}>
                      {t.pallets} × {t.palletTypeCode}
                    </Text>
                  ))}
                </>
              ),
            },
          })),
        )}
      />
      <TripSums
        tight={tight}
        parts={[
          plural(calls.length, "call"),
          plural(lines.length, "line"),
          plural(pallets, "pallet"),
          trip.notes,
        ]}
      />
    </>
  );
}
