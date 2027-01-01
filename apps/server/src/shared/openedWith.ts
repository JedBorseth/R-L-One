import { InvalidState } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { canonical } from "./canonical.ts";

/** The fields of the records edited this way, as staff call them. */
const NAMES: Readonly<Record<string, string>> = {
  addressLines: "address",
  active: "status",
  assignedTo: "person it is for",
  boardFlutes: "board flutes",
  boardCombination: "linerboard combination",
  burstLbs: "Mullen burst",
  callAhead: "call ahead",
  callAheadNote: "call-ahead note",
  charges: "charges",
  contactId: "contact",
  customerDeliveryAddressId: "delivery address",
  currencyCode: "currency",
  cellDiffFrom16ths: "end cell size",
  cellDiffTo16ths: "end cell size",
  customerPo: "customer PO",
  declaredValue: "declared value",
  deliverTo: "delivery address",
  deliveryAddressId: "delivery address",
  deliveryMethod: "delivery method",
  deliveryRef: "delivery reference",
  deliveryWindow: "delivery window",
  description: "description",
  despatchNo: "BOL",
  despatchDate: "ship date",
  discountPct: "discount",
  disposablePallets: "disposable pallets",
  driverNote: "note for the driver",
  deliveryCode: "delivery code",
  dueOn: "due date",
  ect: "ECT",
  exactQty: "exact quantity",
  exchangeRate: "exchange rate",
  expenseCostCentre: "cost centre",
  expenseDepartment: "department",
  expenseNominal: "nominal code",
  fluteCode: "flute",
  freight: "freight",
  freightBillTo: "bill freight to",
  freightClass: "freight class",
  freightTerms: "freight terms",
  glueFlap16ths: "glue flap",
  grossWeight: "gross weight",
  haulier: "carrier",
  inactive: "status",
  isMain: "main contact",
  jobNotes: "job notes",
  location: "place on the map",
  lbsPerMsf: "weight",
  linePallets: "pallets",
  machineCode: "machine",
  narrative: "notes",
  netWeight: "net weight",
  notes: "notes",
  operationCode: "operation",
  operators: "crew",
  orderNo: "order",
  orderDate: "order date",
  outsideProcessCode: "outside work",
  outcome: "outcome",
  packSize: "pack size",
  palletCount: "pallets",
  palletPrice: "price per pallet",
  plannedQty: "planned quantity",
  poEmail: "PO email",
  postcode: "postal code",
  price: "price",
  proNumber: "PRO number",
  quantity: "quantity",
  raisedOn: "date it was raised",
  ratingPct: "rating",
  reason: "reason",
  reasonCode: "reason",
  region: "province or state",
  repCode: "rep",
  runSpeed: "run speed",
  rush: "rush",
  salesOrderNo: "sales order",
  setupMinutes: "setup time",
  shipTo: "ship-to address",
  specialInstructions: "special instructions",
  specialRequirements: "special requirements",
  supplierAddressId: "supplier address",
  supplierRef: "supplier reference",
  takeUp: "take-up",
  taskTypeCode: "type",
  taxCode: "tax code",
  thickness16ths: "thickness",
  tooling: "die or plates",
  unitCode: "unit",
  vOnFlats: "V on flats",
  volume: "volume",
  withMillScores: "mill scores",
  worksOrderNo: "job",
};

/** A field's name as words: "minSheetWidth" is "min sheet width". */
const inWords = (field: string) =>
  field.replace(
    /([a-z0-9])([A-Z])/g,
    (_, before: string, next: string) => `${before} ${next.toLowerCase()}`,
  );

/** Whether `now` still holds everything `opened` says; a field `opened` leaves out is not asked. */
const holds = (opened: unknown, now: unknown): boolean => {
  if (Array.isArray(opened)) {
    return (
      Array.isArray(now) &&
      now.length === opened.length &&
      opened.every((value, i) => holds(value, now[i]))
    );
  }
  if (opened !== null && typeof opened === "object") {
    return (
      now !== null &&
      typeof now === "object" &&
      Object.entries(opened).every(([key, value]) =>
        holds(value, (now as Record<string, unknown>)[key]),
      )
    );
  }
  return canonical(opened) === canonical(now ?? null);
};

/**
 * Refuses a save made from a form whose fields someone else has changed since it was opened
 * (`Opened`). `record` is the record as it stands, locked; `saving` is what the save asks for: a
 * field already holding that is no clash.
 */
export const refuseChanged = (
  about: { readonly entity: string; readonly key: string },
  saving: { readonly opened?: Readonly<Record<string, unknown>> | undefined },
  record: object,
): Effect.Effect<void, InvalidState> => {
  const now = record as Readonly<Record<string, unknown>>;
  const wanted = saving as Readonly<Record<string, unknown>>;
  const clashes = Object.entries(saving.opened ?? {}).flatMap(([field, value]) =>
    holds(value, now[field]) ||
    (wanted[field] !== undefined && canonical(wanted[field]) === canonical(now[field]))
      ? []
      : [NAMES[field] ?? inWords(field)],
  );
  if (clashes.length === 0) return Effect.void;
  const names = [...new Set(clashes)];
  const list =
    names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return Effect.fail(
    new InvalidState({
      ...about,
      message: `Someone else changed the ${list} while you had this open, so nothing was saved`,
    }),
  );
};
