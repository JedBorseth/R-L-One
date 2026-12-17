import { type DraftDespatch, tripLabel } from "@rl-one/domain";
import type { ReactNode } from "react";
import {
  AddressBlock,
  FactList,
  Letterhead,
  PrintSheet,
  SectionHeading,
} from "@/components/print/print-page";
import { formatDate, qty } from "@/lib/format";
import { draftLabel } from "./model";

/**
 * A draft despatch note (OrderlineBOX PCKt027): what the warehouse picks and loads before the
 * despatch is confirmed. It is not a bill of lading: nothing has shipped and no invoice is
 * raised until the draft is confirmed. One letter page, with columns to write in what was
 * actually loaded.
 */
export function DraftNoteDocument({ draft }: { readonly draft: DraftDespatch }) {
  const address = draft.deliveryAddress;
  return (
    <PrintSheet label="Draft despatch note" onePage>
      <Letterhead title="Draft despatch note" subtitle="For picking and loading. Not a BOL.">
        <FactList
          className="sm:justify-end print:justify-end"
          facts={[
            ["Draft", <span className="font-mono">{draftLabel(draft.draftNo)}</span>],
            ["To go", formatDate(draft.despatchDate)],
            ["Customer", draft.customerCode],
            ...(draft.tripNo === null
              ? []
              : [["Trip", <span className="font-mono">{tripLabel(draft.tripNo)}</span>] as const]),
            ...(draft.haulier ? [["Haulier", draft.haulier] as const] : []),
          ]}
        />
      </Letterhead>
      <div className="mt-4 grid grid-cols-2 gap-6">
        <div>
          <SectionHeading>Deliver to</SectionHeading>
          <AddressBlock
            address={
              address
                ? {
                    name: address.name || draft.customerName,
                    lines: address.addressLines,
                    city: address.city,
                    region: address.region,
                    postcode: address.postcode,
                    country: address.country,
                    phone: address.phone,
                    contactName: address.contactName,
                  }
                : draft.invoiceAddress
            }
          />
        </div>
        <div>
          <SectionHeading>Customer</SectionHeading>
          <p className="font-medium">{draft.customerName}</p>
          {draft.deliveryInstructions && (
            <p className="mt-2 text-xs whitespace-pre-line">{draft.deliveryInstructions}</p>
          )}
        </div>
      </div>
      <table className="mt-5 w-full border-collapse text-xs">
        <thead>
          <tr>
            <Th>Order / line</Th>
            <Th>Job #</Th>
            <Th>Customer PO</Th>
            <Th>Item</Th>
            <Th>Description</Th>
            <Th className="text-right">Qty</Th>
            <Th className="text-right">Pallets</Th>
            <Th className="w-20">Loaded</Th>
          </tr>
        </thead>
        <tbody>
          {draft.lines.map((line) => (
            <tr key={line.salesOrderLineId} className="break-inside-avoid">
              <Td className="tabular">
                {line.orderNo}/{line.lineNo}
                {line.callOffSeq !== null && (
                  <div className="text-muted-foreground">Call-off {line.callOffSeq}</div>
                )}
              </Td>
              <Td className="tabular">{line.woNo ?? "—"}</Td>
              <Td>{line.customerPo || "—"}</Td>
              <Td className="font-mono">
                {line.partNo}
                {line.customerRef && (
                  <div className="text-muted-foreground font-sans">{line.customerRef}</div>
                )}
              </Td>
              <Td>
                {line.description}
                {line.dropShip && (
                  <div className="font-semibold">Ships direct from the supplier</div>
                )}
              </Td>
              <Td className="text-right tabular">{qty(line.quantity)}</Td>
              <Td className="text-right tabular">{line.palletCount ?? ""}</Td>
              <Td />
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <Td className="font-semibold">Total</Td>
            <Td />
            <Td />
            <Td />
            <Td />
            <Td className="text-right font-semibold tabular">{qty(draft.totalQuantity)}</Td>
            <Td className="text-right font-semibold tabular">{draft.palletCount ?? ""}</Td>
            <Td />
          </tr>
        </tfoot>
      </table>
      {draft.narrative && (
        <p className="mt-4 text-sm whitespace-pre-line">
          <span className="text-muted-foreground">Notes: </span>
          {draft.narrative}
        </p>
      )}
      <div className="grow" />
      <div className="mt-8 grid grid-cols-3 gap-6 text-xs">
        {["Picked by", "Loaded by", "Date"].map((label) => (
          <div key={label} className="border-foreground border-t pt-1">
            {label}
          </div>
        ))}
      </div>
    </PrintSheet>
  );
}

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
