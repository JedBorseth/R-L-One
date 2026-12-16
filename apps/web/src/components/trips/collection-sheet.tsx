import {
  type CollectionTrip,
  TRIP_STATUS_LABELS,
  type TripCollection,
  tripLabel,
} from "@rl-one/domain";
import type { ReactNode } from "react";
import { AddressBlock, FactList, Letterhead, PrintSheet } from "@/components/print/print-page";
import { formatDate, qty } from "@/lib/format";

/**
 * A collection trip's collection sheet (OrderlineBOX PCKm031 SupplierSheet): for the driver,
 * each supplier in the order the truck calls, what to pick up there, and a box for who
 * handed it over. Fits one letter page.
 */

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
}: {
  readonly children?: ReactNode;
  readonly className?: string;
}) {
  return (
    <td className={`border-border border-b px-1 py-1 align-top ${className ?? ""}`}>{children}</td>
  );
}

/** The trip's collections as calls: one per run of lines from the same supplier. */
export const supplierCalls = (collections: ReadonlyArray<TripCollection>) => {
  const calls: Array<{ supplierCode: string; lines: Array<TripCollection> }> = [];
  for (const c of collections) {
    const last = calls[calls.length - 1];
    if (last && last.supplierCode === c.supplierCode) last.lines.push(c);
    else calls.push({ supplierCode: c.supplierCode, lines: [c] });
  }
  return calls;
};

export function CollectionSheetDocument({
  trip,
  supplierCode,
}: {
  readonly trip: CollectionTrip;
  /** Only this supplier's collections, for a supplier's own sheet. */
  readonly supplierCode?: string | undefined;
}) {
  const calls = supplierCalls(trip.collections).filter(
    (c) => supplierCode === undefined || c.supplierCode === supplierCode,
  );
  const lines = calls.flatMap((c) => c.lines);
  const pallets = lines.reduce((n, l) => n + l.pallets, 0);
  return (
    <PrintSheet label="Collection sheet" onePage>
      <Letterhead title="Collection sheet" subtitle="Collect in this order.">
        <FactList
          className="sm:justify-end print:justify-end"
          facts={[
            ["Trip", <span className="font-mono">{tripLabel(trip.tripNo)}</span>],
            ["Date", formatDate(trip.tripDate)],
            ["Truck", trip.truckName],
            ["Driver", trip.driverName ?? "—"],
            ["Leaves", trip.departAt ?? "—"],
            ["Status", TRIP_STATUS_LABELS[trip.status]],
          ]}
        />
      </Letterhead>
      <table className="mt-4 w-full border-collapse text-xs">
        <thead>
          <tr>
            <Th>Call</Th>
            <Th>Collect from</Th>
            <Th>PO / line</Th>
            <Th>Item</Th>
            <Th className="text-right">Quantity</Th>
            <Th className="text-right">Pallets</Th>
            <Th className="w-28">Handed over by</Th>
          </tr>
        </thead>
        <tbody>
          {calls.flatMap((call, i) =>
            call.lines.map((l, j) => (
              <tr key={l.poLineId} className="break-inside-avoid">
                <Td className="tabular font-semibold">{j === 0 ? i + 1 : ""}</Td>
                <Td>{j === 0 && <AddressBlock address={l.collectFrom} />}</Td>
                <Td className="tabular">
                  {l.poNo}/{l.lineNo}
                </Td>
                <Td>
                  {l.partNo && <span className="font-mono">{l.partNo} </span>}
                  {l.description}
                  {l.customerName && (
                    <div className="text-muted-foreground">for {l.customerName}</div>
                  )}
                </Td>
                <Td className="tabular text-right">
                  {qty(l.tripQty)} {l.unitCode}
                  {l.tripQty < l.quantity && (
                    <div className="text-muted-foreground">of {qty(l.quantity)}</div>
                  )}
                </Td>
                <Td className="tabular text-right">
                  {l.pallets}
                  {l.palletTypes.map((t) => (
                    <div key={t.palletTypeCode} className="text-muted-foreground">
                      {t.pallets} × {t.palletTypeCode}
                    </div>
                  ))}
                </Td>
                <Td />
              </tr>
            )),
          )}
        </tbody>
      </table>
      <p className="mt-4 text-xs">
        {calls.length} call{calls.length === 1 ? "" : "s"} · {lines.length} line
        {lines.length === 1 ? "" : "s"} · {pallets} pallet{pallets === 1 ? "" : "s"}
        {trip.notes && <> · {trip.notes}</>}
      </p>
    </PrintSheet>
  );
}
