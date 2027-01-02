import {
  type CompanySettings,
  type DespatchDetail,
  type DraftDespatch,
  type PalletGroup,
  palletsOnLines,
} from "@rl-one/domain";
import type { AddressLike } from "@/components/print/print-page";
import { fileNameOf, namedInFile } from "@/lib/file-name";
import { formatInteger, formatNumber, formatPlace, qty } from "@/lib/format";
import { draftLabel } from "./model";

/**
 * What a BOL prints, worked out without React (the PDF is pdf/bol-pdf.tsx). A blind one leaves off
 * everything that names RL Packaging or the customer's account (docs/departures.md, "Blind despatch
 * notes").
 */

/**
 * A freight company charges by the weight, so the BOL leaves a blank to write it in and the screen
 * says so.
 */
export const needsWeight = (
  d: Pick<DespatchDetail, "deliveryMethod" | "haulier" | "grossWeight">,
) => d.grossWeight === null && (d.deliveryMethod === "carrier" || d.haulier.trim() !== "");

const addressOf = (a: NonNullable<DespatchDetail["deliveryAddress"]>): AddressLike => ({
  name: a.name,
  lines: a.addressLines,
  city: a.city,
  region: a.region,
  postcode: a.postcode,
  country: a.country,
  phone: a.phone,
  contactName: a.contactName,
});

/** Where the goods went: the despatch's delivery address, else the customer's own. */
export const shipTo = (d: DespatchDetail): AddressLike =>
  d.deliveryAddress
    ? { ...addressOf(d.deliveryAddress), name: d.deliveryAddress.name || d.customerName }
    : d.invoiceAddress;

/**
 * Only the delivery address and its own name, never the customer's name or account address. An
 * older note without one prints no consignee rather than the customer.
 */
export const blindShipTo = (d: DespatchDetail): AddressLike | null => {
  const a = d.deliveryAddress;
  return a && a.name.trim() !== "" ? addressOf(a) : null;
};

/** 88 114 */
export const canPrintBlind = (d: DespatchDetail) => blindShipTo(d) !== null;

/** The pallets recorded on the despatch, else the stock pallets it was taken from. */
export const palletCount = (d: DespatchDetail) =>
  d.palletCount ?? new Set(d.lines.flatMap((l) => l.pallets.map((p) => p.palletId))).size;

/** Each line's pallets, adding up to `palletCount` (`palletsOnLines`). */
export const linePallets = (d: Pick<DespatchDetail, "lines" | "palletCount">) =>
  palletsOnLines(
    d.lines.map((l) => ({
      palletCount: l.palletCount,
      stockPallets: l.pallets.map((p) => p.palletId),
    })),
    d.palletCount,
  );

/** "3 × 500, 1 × 120": the pallets by size, of a consignment or of one of its lines. */
export const palletBreakdown = (d: { readonly palletGroups: ReadonlyArray<PalletGroup> }) =>
  d.palletGroups.map((g) => `${formatInteger(g.pallets)} × ${formatNumber(g.quantity)}`).join(", ");

/** A blind one names nothing of RL Packaging's, so it is a packing slip. */
export const bolLabel = (d: Pick<DespatchDetail, "despatchNo" | "blind">) =>
  d.blind ? `Packing slip ${d.despatchNo}` : `BOL ${d.despatchNo}`;

/** A cancelled BOL shipped nothing, so it never prints. */
export const printableBols = (despatches: ReadonlyArray<DespatchDetail>) =>
  despatches.filter((d) => d.status !== "cancelled");

/** A print run of BOLs' PDF title: the BOL's own label for one, else "3 BOLs 1001-1003". */
export const bolsTitle = (printable: ReadonlyArray<DespatchDetail>) => {
  const [first] = printable;
  if (first === undefined) return "BOLs";
  if (printable.length === 1) return bolLabel(first);
  // A trip's are in the order of its stops, not of their numbers.
  const nos = printable.map((d) => d.despatchNo);
  return `${printable.length} BOLs ${Math.min(...nos)}-${Math.max(...nos)}`;
};

/** What the PDF is saved as: one BOL by the customer's PO, its label and its date, else the title. */
export const bolsFileName = (printable: ReadonlyArray<DespatchDetail>) => {
  const [only] = printable;
  return printable.length === 1 && only
    ? fileNameOf(namedInFile(only.customerPos), bolLabel(only), only.despatchDate)
    : bolsTitle(printable);
};

/** "Draft BOL D812": a draft BOL's PDF title and file name. */
export const draftBolFileName = (draft: Pick<DraftDespatch, "draftNo">) =>
  `Draft BOL ${draftLabel(draft.draftNo)}`;

/** What to tell the customer, to paste into an email or a text, or read out. */
export const pickupMessage = (d: DespatchDetail, company: CompanySettings | null): string => {
  const pos = [...new Set(d.lines.map((l) => l.customerPo).filter((po) => po !== ""))];
  const pallets = palletCount(d);
  return [
    `Your order${pos.length === 0 ? "" : ` (PO ${pos.join(", ")})`} is ready for pickup.`,
    "",
    ...d.lines.map((l) =>
      `- ${qty(l.quantity)} × ${l.customerRef || l.partNo} ${l.description}`.trim(),
    ),
    "",
    ...(pallets === 0 ? [] : [`${pallets} pallet${pallets === 1 ? "" : "s"}`]),
    ...(d.grossWeight === null ? [] : [`About ${qty(Math.round(d.grossWeight))} lb`]),
    `Please quote BOL ${d.despatchNo}.`,
    ...(company === null
      ? []
      : [
          "",
          "Pick up from:",
          company.name,
          ...company.addressLines,
          ...formatPlace(company),
          company.phone,
        ].filter((line, i) => i === 0 || line !== "")),
  ].join("\n");
};
