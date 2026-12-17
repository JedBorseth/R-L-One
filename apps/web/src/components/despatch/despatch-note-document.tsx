import {
  type CompanySettings,
  DELIVERY_METHOD_LABELS,
  type DespatchDetail,
  deliveryWindowLabel,
  FREIGHT_TERMS_LABELS,
} from "@rl-one/domain";
import { companyAddressLines } from "@/components/invoices/invoice-document";
import {
  AddressBlock,
  type AddressLike,
  Barcode,
  FactList,
  Letterhead,
  PrintSheet,
  SectionHeading,
} from "@/components/print/print-page";
import { formatDate, formatInteger, formatNumber } from "@/lib/format";

/**
 * The despatch note, which is also the bill of lading and packing slip: who shipped what to
 * where, on which pallets, with room for the carrier's and the consignee's signatures. It
 * carries no prices (the invoice does).
 *
 * A blind note (`despatch.blind`) is for goods shipped on a customer's behalf: like a blind
 * pallet label it leaves off RL Packaging's logo and name and its own references (invoice and
 * account numbers, our order, job and part numbers, pallet ids, the barcode) and the customer's
 * account address, and keeps the customer's PO and references, the ship-to address, the
 * quantities and the signatures (docs/orderline-departures.md, "Blind despatch notes").
 */

/** Where the goods went: the despatch's delivery address, else the customer's own. */
export const shipTo = (d: DespatchDetail): AddressLike => {
  const a = d.deliveryAddress;
  if (!a) return d.invoiceAddress;
  return {
    name: a.name || d.customerName,
    lines: a.addressLines,
    city: a.city,
    region: a.region,
    postcode: a.postcode,
    country: a.country,
    phone: a.phone,
    contactName: a.contactName,
  };
};

/**
 * Where a blind note's goods went: only the delivery address and its own name, never the
 * customer's name or account address (the server refuses blind without a named delivery
 * address; an older note without one prints no consignee rather than the customer).
 */
export const blindShipTo = (d: DespatchDetail): AddressLike | null => {
  const a = d.deliveryAddress;
  if (!a || a.name.trim() === "") return null;
  return {
    name: a.name,
    lines: a.addressLines,
    city: a.city,
    region: a.region,
    postcode: a.postcode,
    country: a.country,
    phone: a.phone,
    contactName: a.contactName,
  };
};

/** Whether this despatch can print blind: it went to a delivery address with a name. */
export const canPrintBlind = (d: DespatchDetail) => blindShipTo(d) !== null;

/** The pallets recorded on the despatch, else the stock pallets it was taken from. */
export const palletCount = (d: DespatchDetail) =>
  d.palletCount ?? new Set(d.lines.flatMap((l) => l.pallets.map((p) => p.palletId))).size;

/** The pallets a line went on: as recorded, else the stock pallets it was taken from. */
const linePallets = (l: DespatchDetail["lines"][number]) => l.palletCount ?? l.pallets.length;

/** "3 × 500, 1 × 120": the consignment's pallets by size. */
export const palletBreakdown = (d: DespatchDetail) =>
  d.palletGroups.map((g) => `${formatInteger(g.pallets)} × ${formatNumber(g.quantity)}`).join(", ");

export function DespatchNoteDocument({
  despatch: d,
  company = null,
}: {
  readonly despatch: DespatchDetail;
  /** RL Packaging's details (Setup > Company) for "Shipped from"; never on a blind note. */
  readonly company?: CompanySettings | null;
}) {
  return d.blind ? (
    <BlindDespatchNote despatch={d} />
  ) : (
    <StandardDespatchNote despatch={d} company={company} />
  );
}

function StandardDespatchNote({
  despatch: d,
  company,
}: {
  readonly despatch: DespatchDetail;
  readonly company: CompanySettings | null;
}) {
  const pallets = palletCount(d);
  return (
    <PrintSheet label={`BOL ${d.despatchNo}`} className="space-y-4 text-[12px]">
      <Letterhead title="BOL" subtitle="Bill of lading · packing slip">
        <div className="mt-1 flex items-start justify-end gap-4">
          <FactList
            className="text-[12px]"
            facts={[
              ["BOL no.", <span className="font-mono">{d.despatchNo}</span>],
              ["Date", formatDate(d.despatchDate)],
              ["Invoice no.", d.invoiceNo === null ? "—" : String(d.invoiceNo)],
              ["Account", d.customerCode],
            ]}
          />
          <Barcode value={String(d.despatchNo)} className="h-14 w-40" showText={false} />
        </div>
      </Letterhead>

      <div className="grid grid-cols-3 gap-4">
        <div>
          <SectionHeading>Shipped from</SectionHeading>
          <address className="not-italic" data-testid="shipped-from">
            <div className="font-medium">{company?.name || "RL Packaging"}</div>
            {company && (
              <>
                {companyAddressLines(company).map((line) => (
                  <div key={line}>{line}</div>
                ))}
                {company.phone && <div>Tel. {company.phone}</div>}
              </>
            )}
          </address>
        </div>
        <div>
          <SectionHeading>Sold to</SectionHeading>
          <AddressBlock address={d.invoiceAddress} />
        </div>
        <div>
          <SectionHeading>Ship to</SectionHeading>
          <AddressBlock address={shipTo(d)} />
        </div>
      </div>

      <ShippingFacts despatch={d} pallets={pallets} />

      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-foreground border-b-2 text-[11px] tracking-[0.04em] uppercase">
            <th className="py-1 pr-2 font-semibold">Customer PO</th>
            <th className="py-1 pr-2 font-semibold">Our order</th>
            <th className="py-1 pr-2 font-semibold">Job #</th>
            <th className="py-1 pr-2 font-semibold">Item</th>
            <th className="py-1 pr-2 text-right font-semibold">Ordered</th>
            <th className="py-1 pr-2 text-right font-semibold">Shipped</th>
            <th className="py-1 text-right font-semibold">Pallets</th>
          </tr>
        </thead>
        <tbody>
          {d.lines.map((l) => (
            <tr key={l.id} className="border-foreground/20 border-b align-top break-inside-avoid">
              <td className="py-1.5 pr-2 font-medium">{l.customerPo || "—"}</td>
              <td className="py-1.5 pr-2 font-mono text-[11px]">
                {l.orderNo}/{l.lineNo}
              </td>
              <td className="py-1.5 pr-2 font-mono text-[11px]">{l.woNo ?? "—"}</td>
              <td className="py-1.5 pr-2">
                <div className="font-medium">{l.description}</div>
                <div className="text-muted-foreground text-[11px]">
                  {[
                    l.partNo,
                    l.customerRef && `Your ref. ${l.customerRef}`,
                    l.callOff &&
                      `Call-off ${l.callOff.seq}${l.callOff.reference ? ` (${l.callOff.reference})` : ""}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
                {l.pallets.length > 0 && (
                  <div className="text-muted-foreground font-mono text-[10px]">
                    {l.pallets
                      .map((p) => `#${p.palletId} × ${formatInteger(p.quantity)}`)
                      .join("  ")}
                  </div>
                )}
              </td>
              <td className="py-1.5 pr-2 text-right tabular">{formatInteger(l.orderedQty)}</td>
              <td className="py-1.5 pr-2 text-right font-semibold tabular">
                {formatInteger(l.quantity)}
                <div className="text-muted-foreground text-[10px] font-normal">
                  {l.completeLine ? "Complete" : "Part"}
                </div>
              </td>
              <td className="py-1.5 text-right tabular">{formatInteger(linePallets(l))}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-foreground border-t-2 font-semibold">
            <td colSpan={5} className="py-1.5 pr-2 text-right">
              Total
            </td>
            <td className="py-1.5 pr-2 text-right tabular">{formatInteger(d.totalQuantity)}</td>
            <td className="py-1.5 text-right tabular">{formatInteger(pallets)}</td>
          </tr>
        </tfoot>
      </table>

      <ReceiptSection />
    </PrintSheet>
  );
}

/** The blind note: no RL Packaging name, logo, address or internal references. */
function BlindDespatchNote({ despatch: d }: { readonly despatch: DespatchDetail }) {
  const pallets = palletCount(d);
  const blindTo = blindShipTo(d);
  return (
    <PrintSheet label={`BOL ${d.despatchNo}`} className="space-y-4 text-[12px]">
      <header className="flex flex-row items-start justify-between gap-4 border-b-2 border-foreground pb-3">
        <div>
          <div className="text-xl font-bold tracking-[0.08em] uppercase">Packing slip</div>
          <div className="text-muted-foreground text-xs">Bill of lading</div>
        </div>
        <FactList
          className="text-[12px]"
          facts={[
            ["Note no.", <span className="font-mono">{d.despatchNo}</span>],
            ["Date", formatDate(d.despatchDate)],
          ]}
        />
      </header>

      <div>
        <SectionHeading>Ship to</SectionHeading>
        {blindTo ? <AddressBlock address={blindTo} /> : <div>—</div>}
      </div>

      <ShippingFacts despatch={d} pallets={pallets} />

      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-foreground border-b-2 text-[11px] tracking-[0.04em] uppercase">
            <th className="py-1 pr-2 font-semibold">PO</th>
            <th className="py-1 pr-2 font-semibold">Item</th>
            <th className="py-1 pr-2 text-right font-semibold">Ordered</th>
            <th className="py-1 pr-2 text-right font-semibold">Shipped</th>
            <th className="py-1 text-right font-semibold">Pallets</th>
          </tr>
        </thead>
        <tbody>
          {d.lines.map((l) => (
            <tr key={l.id} className="border-foreground/20 border-b align-top break-inside-avoid">
              <td className="py-1.5 pr-2">{l.customerPo || "—"}</td>
              <td className="py-1.5 pr-2">
                <div className="font-medium">{l.description}</div>
                {l.customerRef && (
                  <div className="text-muted-foreground text-[11px]">Ref. {l.customerRef}</div>
                )}
              </td>
              <td className="py-1.5 pr-2 text-right tabular">{formatInteger(l.orderedQty)}</td>
              <td className="py-1.5 pr-2 text-right font-semibold tabular">
                {formatInteger(l.quantity)}
              </td>
              <td className="py-1.5 text-right tabular">{formatInteger(linePallets(l))}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-foreground border-t-2 font-semibold">
            <td colSpan={3} className="py-1.5 pr-2 text-right">
              Total
            </td>
            <td className="py-1.5 pr-2 text-right tabular">{formatInteger(d.totalQuantity)}</td>
            <td className="py-1.5 text-right tabular">{formatInteger(pallets)}</td>
          </tr>
        </tfoot>
      </table>

      <ReceiptSection />
    </PrintSheet>
  );
}

function ShippingFacts({
  despatch: d,
  pallets,
}: {
  readonly despatch: DespatchDetail;
  readonly pallets: number;
}) {
  return (
    <div className="grid grid-cols-3 gap-4 rounded-sm border border-foreground/30 px-3 py-2">
      <FactList
        className="text-[12px]"
        facts={[
          ["Delivery", DELIVERY_METHOD_LABELS[d.deliveryMethod]],
          ...(d.haulier ? [["Carrier", d.haulier] as const] : []),
          ["Freight", FREIGHT_TERMS_LABELS[d.freightTerms]],
          ...(d.deliveryWindow !== "any"
            ? [["Window", deliveryWindowLabel(d.deliveryWindow)] as const]
            : []),
          ["Pallets", formatInteger(pallets)],
          ...(d.palletGroups.length > 0 ? [["Pallet sizes", palletBreakdown(d)] as const] : []),
          ...(d.grossWeight !== null
            ? [["Gross weight", `${formatNumber(d.grossWeight)} lb`] as const]
            : []),
          ...(d.netWeight !== null
            ? [["Net weight", `${formatNumber(d.netWeight)} lb`] as const]
            : []),
          ...(d.volume !== null ? [["Volume", `${formatNumber(d.volume)} ft³`] as const] : []),
        ]}
      />
      <FactList
        className="text-[12px]"
        facts={[
          ["Lines", formatInteger(d.lineCount)],
          ["Total quantity", formatInteger(d.totalQuantity)],
        ]}
      />
      <div className="space-y-1">
        {d.deliveryInstructions && (
          <p>
            <span className="text-muted-foreground">Delivery instructions: </span>
            {d.deliveryInstructions}
          </p>
        )}
        {d.callAhead && (
          <p>
            <span className="text-muted-foreground">Call ahead: </span>
            {d.callAheadNote || "phone before arriving"}
          </p>
        )}
        {d.narrative && (
          <p>
            <span className="text-muted-foreground">Note: </span>
            {d.narrative}
          </p>
        )}
      </div>
    </div>
  );
}

function ReceiptSection() {
  return (
    <section className="break-inside-avoid space-y-3 pt-2">
      <p className="text-muted-foreground text-[11px]">
        Received the goods above in good order and condition unless noted below.
      </p>
      <div className="border-foreground/40 h-12 rounded-sm border px-2 py-1 text-[11px]">
        <span className="text-muted-foreground">Exceptions (shortages, damage)</span>
      </div>
      <div className="grid grid-cols-3 gap-4">
        <SignatureBox title="Shipped by" lines={["Name", "Signature", "Date"]} />
        <SignatureBox title="Carrier" lines={["Driver", "Signature", "Trailer no."]} />
        <SignatureBox title="Received by" lines={["Name", "Signature", "Date and time"]} />
      </div>
    </section>
  );
}

function SignatureBox({
  title,
  lines,
}: {
  readonly title: string;
  readonly lines: ReadonlyArray<string>;
}) {
  return (
    <div>
      <SectionHeading>{title}</SectionHeading>
      <div className="space-y-3">
        {lines.map((l) => (
          <div key={l} className="border-foreground/50 border-b pt-4 text-[10px]">
            <span className="text-muted-foreground">{l}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
