import { businessDate, type CsvColumn, inchesOf16ths, yesNo } from "@rl-one/domain";
import type { CustomerContactRow, SpecExportRow, SupplierContactRow } from "./SpecialExportRepo.ts";

/*
 * The columns of each Special Routines export, in order. Dimensions are decimal inches so a
 * spreadsheet can sum and sort them (OrderlineBOX exported raw binary sizes that needed
 * decoding); codes stay as text, and the CSV writer keeps leading zeros.
 */

const status = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** PCKs011: one row per quantity break of each item's latest version. */
export const specColumns: ReadonlyArray<CsvColumn<SpecExportRow>> = [
  { header: "Item", value: (r) => r.itemNo },
  { header: "Version", value: (r) => r.versionNo },
  { header: "Customer code", value: (r) => r.customerCode },
  { header: "Customer", value: (r) => r.customerName },
  { header: "Customer ref", value: (r) => r.customerRef },
  { header: "Alt ref", value: (r) => r.altRef },
  { header: "Description", value: (r) => r.description },
  { header: "Status", value: (r) => status(r.status) },
  { header: "Style", value: (r) => r.styleNo },
  { header: "Flute", value: (r) => r.fluteCode },
  { header: "Length (in)", value: (r) => inchesOf16ths(r.length16ths) },
  { header: "Width (in)", value: (r) => inchesOf16ths(r.width16ths) },
  { header: "Depth (in)", value: (r) => inchesOf16ths(r.depth16ths) },
  { header: "Blank width (in)", value: (r) => inchesOf16ths(r.blankWidth16ths) },
  { header: "Blank length (in)", value: (r) => inchesOf16ths(r.blankLength16ths) },
  { header: "Unit weight (lb)", value: (r) => r.unitWeightLb },
  { header: "Grade", value: (r) => r.grade },
  { header: "Supplier", value: (r) => r.supplierCode },
  { header: "Joint", value: (r) => r.joint },
  { header: "Closure", value: (r) => r.closure },
  { header: "Die cut", value: (r) => yesNo(r.dieCut) },
  { header: "Die ref", value: (r) => r.dieRef },
  { header: "Printed", value: (r) => yesNo(r.printed) },
  { header: "Print method", value: (r) => r.printMethod },
  { header: "Print ref", value: (r) => r.printRef },
  { header: "Colours", value: (r) => r.colours.length },
  { header: "Colour names", value: (r) => r.colours.join(" / ") },
  { header: "Pallet type", value: (r) => r.palletTypeCode },
  { header: "Per pallet", value: (r) => r.palletQty },
  { header: "Per bundle", value: (r) => r.bundleQty },
  { header: "Bought in", value: (r) => yesNo(r.boughtIn) },
  { header: "Route", value: (r) => r.route },
  { header: "Break", value: (r) => r.seq },
  { header: "Quantity", value: (r) => r.quantity },
  { header: "Price each", value: (r) => r.priceEach },
  { header: "Price unit", value: (r) => r.priceUnitCode },
  { header: "Created", value: (r) => businessDate(r.createdAt) },
];

const accountType = (t: string) => (t === "prospect" ? "Prospect" : "Customer");

const accountColumns: ReadonlyArray<CsvColumn<CustomerContactRow>> = [
  { header: "Account code", value: (r) => r.customerCode },
  { header: "Account", value: (r) => r.customerName },
  { header: "Type", value: (r) => accountType(r.accountType) },
  { header: "Rep code", value: (r) => r.repCode },
  { header: "Rep", value: (r) => r.repName },
  { header: "Sector", value: (r) => r.sectorCode },
  { header: "Lapsed reason", value: (r) => r.lapsedReasonCode },
  { header: "Inactive", value: (r) => yesNo(r.inactive) },
];

const addressColumns: ReadonlyArray<CsvColumn<CustomerContactRow>> = [
  { header: "Address 1", value: (r) => r.addressLines[0] ?? "" },
  { header: "Address 2", value: (r) => r.addressLines[1] ?? "" },
  { header: "Address 3", value: (r) => r.addressLines[2] ?? "" },
  { header: "Address 4", value: (r) => r.addressLines[3] ?? "" },
  { header: "City", value: (r) => r.city },
  { header: "Province", value: (r) => r.region },
  { header: "Postcode", value: (r) => r.postcode },
  { header: "Country", value: (r) => r.country },
  { header: "Account phone", value: (r) => r.accountPhone },
  { header: "Account email", value: (r) => r.accountEmail },
];

const contactColumns: ReadonlyArray<CsvColumn<CustomerContactRow>> = [
  { header: "Surname", value: (r) => r.surname },
  { header: "Forename", value: (r) => r.forename },
  { header: "Salutation", value: (r) => r.salutation },
  { header: "Job title", value: (r) => r.jobTitle },
  { header: "Position", value: (r) => r.position },
  { header: "Phone", value: (r) => r.phone },
  { header: "Mobile", value: (r) => r.mobile },
  { header: "Fax", value: (r) => r.fax },
  { header: "Email", value: (r) => r.email },
  {
    header: "Exclude from mailshots",
    value: (r) => (r.excludeFromMailshots === null ? null : yesNo(r.excludeFromMailshots)),
  },
  { header: "Notes", value: (r) => r.notes },
];

/** SOPs016: every contact with its account and the account's address. */
export const customerContactColumns = [...accountColumns, ...contactColumns, ...addressColumns];

/** SOPs016 "Export Email Addresses Only": who to write to and nothing else. */
export const customerEmailColumns: ReadonlyArray<CsvColumn<CustomerContactRow>> = [
  { header: "Account code", value: (r) => r.customerCode },
  { header: "Account", value: (r) => r.customerName },
  { header: "Forename", value: (r) => r.forename },
  { header: "Surname", value: (r) => r.surname },
  { header: "Email", value: (r) => r.email },
];

/** SOPs016 "Accounts With no Contacts Only": one row per account. */
export const accountsWithoutContactsColumns = [...accountColumns, ...addressColumns];

/** PCKs027: as SOPs016, the mailing list for a campaign. */
export const marketingContactColumns = customerContactColumns;

/** PCKs023. */
export const supplierContactColumns: ReadonlyArray<CsvColumn<SupplierContactRow>> = [
  { header: "Supplier code", value: (r) => r.supplierCode },
  { header: "Supplier", value: (r) => r.supplierName },
  { header: "Inactive", value: (r) => yesNo(r.inactive) },
  { header: "Main contact", value: (r) => yesNo(r.isMain) },
  { header: "Surname", value: (r) => r.surname },
  { header: "Forename", value: (r) => r.forename },
  { header: "Salutation", value: (r) => r.salutation },
  { header: "Job title", value: (r) => r.jobTitle },
  { header: "Contact code", value: (r) => r.contactCode },
  { header: "Phone", value: (r) => r.phone },
  { header: "Mobile", value: (r) => r.mobile },
  { header: "Fax", value: (r) => r.fax },
  { header: "Email", value: (r) => r.email },
  { header: "Notes", value: (r) => r.notes },
  { header: "Supplier phone", value: (r) => r.supplierPhone },
  { header: "Supplier email", value: (r) => r.supplierEmail },
  { header: "PO email", value: (r) => r.poEmail },
];
