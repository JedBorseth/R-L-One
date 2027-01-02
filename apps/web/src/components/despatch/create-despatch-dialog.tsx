import { useAtomValue } from "@effect/atom-react";
import {
  BLIND_TAG_NEEDS_ADDRESS,
  type CreateDespatchPayload,
  type Customer,
  carrierDefaultsFor,
  deliveryPlanOf,
  deliveryTimeText,
  type IsoDate,
  isWholeEnough,
  MAX_SHIPMENT_MEASURE,
  type PalletGroup,
  type PalletTake,
  partBoxText,
  plannedPallets,
  shippingRulesFor,
  shippingStop,
  startsBlind,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { BanIcon, PlusIcon, ReceiptTextIcon, Trash2Icon } from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { Choice } from "@/components/choice";
import { useDirtyDialog, useSavingDialog } from "@/components/confirm";
import { creditStatusMeta } from "@/components/customers/customer-meta";
import { condensedTable } from "@/components/data-table/condensed";
import {
  CarrierDetailsField,
  type CarrierDraft,
  CarrierDraftSchema,
  NO_CARRIER_DETAILS,
  typedCarrierDetails,
} from "@/components/delivery/carrier-details";
import { CarrierGapsWarning } from "@/components/delivery/carrier-gaps";
import {
  type DeliveryTermsDraft,
  DeliveryTermsDraftSchema,
  DeliveryTermsField,
  deliveryTermsText,
  draftOf,
  termsOf,
} from "@/components/delivery/delivery-terms";
import { instructionsOf, OrderInstructionsText } from "@/components/delivery/order-instructions";
import { DialogHead } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { ClosedDateNote } from "@/components/finance/closed-date";
import { useOpenCreditOverride } from "@/components/finance/use-credit-override";
import { useAppForm, useFormDirty } from "@/components/form";
import {
  DespatchFreightField,
  type FreightChoice,
  freightPayload,
  freightProblem,
} from "@/components/freight/despatch-freight";
import { fillColumn, OneLine } from "@/components/one-line";
import { ShippingWithoutPoWarning } from "@/components/orders/po-warnings";
import { ShippingLeavesJobsOpen } from "@/components/production/job-left-open";
import { Refusal } from "@/components/refusal";
import { stockErrors } from "@/components/stock/rpc-errors";
import { TickLabel } from "@/components/tick-box";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useIsMobile } from "@/hooks/use-mobile";
import { useSettled } from "@/hooks/use-settled";
import { useAccess } from "@/lib/access";
import { afterPress } from "@/lib/after-press";
import { formatMoneyIn, formatNumber, todayIso } from "@/lib/format";
import { given } from "@/lib/given";
import { numberTyped } from "@/lib/number-typed";
import { useSave } from "@/lib/use-save";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import {
  createDespatchAtom,
  createDraftDespatchAtom,
  despatchInvoicePreviewAtom,
  despatchKey,
  linePalletsAtom,
  noLinePalletsAtom,
} from "@/rpc/despatch";
import { productionKey } from "@/rpc/production";
import { stockKey } from "@/rpc/stock";
import { tripsKey } from "@/rpc/trips";
import { RlOneClient } from "@/rpc-client";
import { LoadedPallets, loadsOf, palletsToSend } from "./loaded-pallets";
import {
  canShipBlind,
  deliverToLabel,
  draftLabel,
  invoiceRaised,
  isDay,
  type ReadyRow,
  shipDateTick,
  shipTogether,
  stockShort,
} from "./model";
import { Notice } from "./notice";
import {
  despatchPalletCount,
  grossWeightEstimate,
  noWeightReason,
  palletWeightHint,
} from "./pallet-weight";
import { answersFor, NOT_ANSWERED, ShippingStops } from "./shipping-stops";
import { type Rest, restUnanswered, ShortChoice } from "./short-choice";
import { notSentSupply, SUPPLIER_NOT_SENT, SupplierNotSent, unsentPos } from "./supplier-not-sent";
import { useDespatchCustomer } from "./use-despatch-customer";

/** Pallet types and what each weighs empty, for the gross weight hint. */
const palletTypeCodesAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "pallet_type" },
  { timeToLive: "5 minutes" },
);

type Quantities = ReadonlyArray<number | undefined>;

/** What a shipment's pallets are worked out from. */
interface PalletFigures {
  readonly quantities: Quantities;
  readonly linePallets: ReadonlyArray<number | null | undefined>;
  readonly palletCount: number | undefined;
}

const wholeOrBlank = (value: number | null | undefined) =>
  value == null || (Number.isInteger(value) && value >= 0);

/** Whether what was typed breaks a schema's rules. */
const breaks = (schema: Schema.Decoder<unknown>, typed: unknown) =>
  Schema.decodeUnknownExit(schema)(typed)._tag === "Failure";

interface PalletGroupDraft {
  readonly pallets: number | undefined;
  readonly quantity: number | undefined;
  /** The line (its row's id) they carry; "" for the whole shipment. */
  readonly line: string;
}

interface ShipmentProps {
  /** The lines picked. A live list: one that someone else ships leaves it. */
  readonly rows: ReadonlyArray<ReadyRow>;
  readonly onCreated: (despatchNo: number) => void;
  /** Saved as a draft note instead (PCKt027); without it the dialog offers no draft. */
  readonly onDrafted?: ((draftNo: number) => void) | undefined;
  /** The trip whose drops these are: the BOL goes on it. */
  readonly tripNo?: number | undefined;
}

/**
 * Confirms and creates one despatch note for the selected lines of one customer going to one
 * delivery address (the server refuses a mix). The server raises the invoice in the same
 * transaction, so this asks before it submits.
 *
 * A line may ship more than is outstanding, up to the over/under % of its order quantity
 * (`maxQuantity`); the server refuses more with `OverShipment`.
 */
export function CreateDespatchDialog({
  open,
  onOpenChange,
  ...shipment
}: ShipmentProps & {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="gap-0 p-0 sm:max-w-5xl xl:max-w-6xl">
        {open && (
          <CreateDespatchBody
            {...shipment}
            onBusyChange={setBusy}
            onCancel={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** What the dialog holds, for a dialog of its own or another's (a planning view's Ship button). */
export function CreateDespatchBody({
  rows: liveRows,
  onBusyChange,
  onCancel,
  onCreated,
  onDrafted,
  tripNo,
  cancelLabel = "Cancel",
}: ShipmentProps & {
  /** While the shipment or draft saves, the dialog must not close: the result shows in it. */
  readonly onBusyChange: (busy: boolean) => void;
  readonly onCancel: () => void;
  /** "Back" when a step came before. */
  readonly cancelLabel?: string;
}) {
  const { can, canCall } = useAccess();
  // Planning views (trips, the delivery board) show what is still to ship.
  const create = useSave(
    createDespatchAtom,
    [despatchKey, stockKey, tripsKey, productionKey],
    stockErrors,
  );
  const createDraft = useSave(createDraftDespatchAtom, [despatchKey, tripsKey], stockErrors);
  const busy = create.busy || createDraft.busy;
  const refuse = (why: string | null) => {
    createDraft.refuse(null);
    create.refuse(why);
  };
  const during = async <A,>(save: Promise<A>) => {
    onBusyChange(true);
    const saved = await save;
    onBusyChange(false);
    return saved;
  };
  // The lines as picked on opening, with their latest figures. What is typed is kept by
  // position, so a line that leaves the live list keeps its place here and is only marked gone.
  const [picked] = useState(liveRows);
  const rows = picked.map((r) => liveRows.find((live) => live.id === r.id) ?? r);
  const phone = useIsMobile();
  const someDirect = rows.some((r) => r.line.dropShipPoNo !== null);
  // Not while saving: our own shipment takes the lines off the live list too.
  const gone = new Set(
    busy ? [] : rows.filter((r) => !liveRows.some((live) => live.id === r.id)).map((r) => r.id),
  );
  const goneCount = gone.size;
  /** The lines still here, each with its place among those picked. */
  const here = rows.flatMap((r, i) => (gone.has(r.id) ? [] : [{ r, i }]));
  const several = here.length > 1;
  // Lines the supplier ships straight to the customer (back-to-back): no stock of ours.
  const [dropShips, setDropShips] = useState<ReadonlyArray<boolean>>(() =>
    rows.map((r) => r.dropShip),
  );
  /** The POs these lines ship direct on that no supplier was sent. */
  const unsent = unsentPos(
    here.map(({ r, i }) => notSentSupply(r.line.dropShipSupply, dropShips[i] ?? false)),
  );
  const [supplierHasOrder, setSupplierHasOrder] = useState(false);
  /** Nothing here leaves our building. */
  const allDirect = here.every(({ i }) => dropShips[i]);
  /** The most of a row that can go the way it ships, whatever the order still allows. */
  const mostOf = (r: ReadyRow, i: number): number =>
    dropShips[i] ? (r.line.dropShipSupply?.delivered ?? r.line.maxQuantity) : r.available;
  // What becomes of the rest of a line that ships short (PCKt009's complete tick), once said.
  // By row id: the rows are a live list, so a line someone else ships can leave it.
  const [rests, setRests] = useState<Readonly<Record<string, Rest>>>({});
  // The customer's PO for lines that came with none (PCKt009's `custorder`).
  const [customerPos, setCustomerPos] = useState<Readonly<Record<string, string>>>({});
  // The pallets said to be loaded, by row id: until then, the ones the server would take.
  const [loaded, setLoaded] = useState<Readonly<Record<string, ReadonlyArray<PalletTake>>>>({});
  const [lineIds] = useState(() => picked.map((r) => r.line.salesOrderLineId));
  const linePallets = AsyncResult.getOrElse(
    useAtomValue(
      useMemo(() => (lineIds.length > 0 ? linePalletsAtom(lineIds) : noLinePalletsAtom), [lineIds]),
    ),
    () => [],
  );
  const loadsFor = (quantities: Quantities) =>
    loadsOf(
      rows.map((r, i) => ({
        salesOrderLineId: r.line.salesOrderLineId,
        quantity: gone.has(r.id) || dropShips[i] ? 0 : (quantities[i] ?? 0),
        chosen: loaded[r.id] ?? [],
      })),
      linePallets,
    );
  const first = here[0]?.r ?? rows[0];
  const { customer, failed: customerFailed } = useDespatchCustomer(first?.customerCode);
  const creditStatus = customer?.creditStatus ?? null;
  const stopped = creditStatus === "on_stop";
  // A credit override (PCKs017) lets one despatch through; the server uses it up.
  const override = useDespatchOverride(first, stopped);
  const onStop = stopped && override === null;
  // Orders their customer pays for before they ship; the server refuses them until it has.
  const unpaid = [
    ...new Set(here.flatMap(({ r }) => (r.line.prepaymentDue ? [r.line.orderNo] : []))),
  ];
  const partPaid = here.some(({ r }) => r.line.partPaid);
  // Freight: what the freight settings propose unless the shipper changes or removes it.
  const [freight, setFreight] = useState<FreightChoice>({ kind: "proposed" });
  // One key per dialog: a double submit or a retry returns the despatch already made.
  const idempotencyKey = useMemo(() => crypto.randomUUID(), []);
  const mixedAddresses = new Set(rows.map((r) => r.line.deliveryAddressId)).size > 1;
  const oneOrder = new Set(rows.map((r) => r.line.orderNo)).size === 1;
  const deliveryAddressId = first?.line.deliveryAddressId ?? null;
  const addresses = customer?.deliveryAddresses ?? [];
  // Where the goods go: the lines' address unless staff pick another, which moves the order.
  const [shipTo, setShipTo] = useState<number | null>(deliveryAddressId);
  const [moveOrders, setMoveOrders] = useState(false);
  const shipToAddress = addresses.find((a) => a.id === shipTo) ?? null;
  const elsewhere = shipTo !== null && shipTo !== deliveryAddressId;
  /** The carrier the order's last BOL went by, for the rest of it (`lastCarrierFor`). */
  const last = elsewhere || !oneOrder ? null : (first?.line.lastCarrier ?? null);
  /** What a carrier BOL starts with: that one, else the address's usual one, else the customer's. */
  const usual = last ?? carrierDefaultsFor(customer ?? null, shipToAddress);
  /** How it goes until somebody changes it. */
  const usually =
    customer && last
      ? { ...customer, deliveryMethod: "carrier" as const, freightTerms: last.freightTerms }
      : customer;
  /** The delivery terms as they stand; null until the customer's usual ones are known. */
  const termsNow = (delivery: DeliveryTermsDraft | null) => delivery ?? usually;
  const goesByCarrier = (delivery: DeliveryTermsDraft | null) =>
    termsNow(delivery)?.deliveryMethod === "carrier";
  /** What has to happen first, and the note for the driver: the customer's and the address's. */
  const rules = {
    ...shippingRulesFor(customer ?? null, shipToAddress),
    // The line knows too, for someone who may not open the customer; not once it goes elsewhere.
    ...(!elsewhere && first !== undefined
      ? {
          notifyBeforeShipping: first.line.notifyBeforeShipping,
          invoiceBeforeShipping: first.line.invoiceBeforeShipping,
        }
      : {}),
  };
  const [answers, setAnswers] = useState(NOT_ANSWERED);
  /** What the delivery board says of the lines: when they are to arrive, and whether blind. */
  const plan = deliveryPlanOf(
    customer?.deliveryWindow ?? "any",
    here.map(({ r }) => r.line.marks),
  );
  /** The board's own appointment or part of the day; null when it only has the customer's usual. */
  const plannedTime =
    plan.appointment !== null || plan.deliveryWindow !== (customer?.deliveryWindow ?? "any")
      ? deliveryTimeText(plan)
      : null;
  // What the shipper ticked; until then, the rule every BOL starts from (`startsBlind`).
  const [blindTicked, setBlindTicked] = useState<boolean | null>(null);
  const instructions = instructionsOf(here.map(({ r }) => r.line));
  // A blind note names only the consignee, so it needs a delivery address with a name.
  const blindAllowed = elsewhere
    ? (shipToAddress?.name.trim() ?? "") !== ""
    : first !== undefined && canShipBlind(first.line);
  const blindRule = startsBlind({
    tagged: plan.blind,
    alwaysBlind: shipToAddress?.alwaysBlind ?? false,
    addressNamed: blindAllowed,
  });
  /** Tagged to ship blind with no named address: nobody may miss it, so the BOL can't be made. */
  const blindStop = blindTicked === null && blindRule === "address_needs_name";
  const blind = blindTicked ?? blindRule === true;
  const [palletGroups, setPalletGroups] = useState<ReadonlyArray<PalletGroupDraft>>([]);
  const setGroup = (index: number, patch: Partial<PalletGroupDraft>) =>
    setPalletGroups((groups) => groups.map((g, i) => (i === index ? { ...g, ...patch } : g)));
  /** The breakdown of one line, or with "" that of the whole shipment. */
  const groupsFor = (line: string): ReadonlyArray<PalletGroup> =>
    palletGroups.flatMap(({ line: of, pallets = 0, quantity = 0 }) =>
      of === line && pallets > 0 && quantity > 0 ? [{ pallets, quantity }] : [],
    );
  const palletsIn = (groups: ReadonlyArray<PalletGroup>) =>
    groups.length > 0 ? groups.reduce((n, g) => n + g.pallets, 0) : undefined;
  /**
   * Each line's pallets: the count typed (null: cleared), else its own breakdown's, else what it
   * comes off when its stock is one lump. Those give way to a count or breakdown of
   * the whole shipment that they don't add up to.
   */
  const palletsByLine = (value: PalletFigures): ReadonlyArray<number | undefined> => {
    const told = rows.map((r, i) => {
      const count = value.linePallets[i];
      return count === undefined ? palletsIn(groupsFor(r.id)) : count;
    });
    const loads = loadsFor(value.quantities);
    const planned = rows.map((r, i) =>
      told[i] === undefined
        ? plannedPallets(r.line.piecesPerPallet, loads[i]?.takes ?? [])
        : (told[i] ?? undefined),
    );
    const total = value.palletCount ?? palletsIn(groupsFor(""));
    const agrees =
      total === undefined ||
      (planned.every((n) => n !== undefined) && planned.reduce((n, p) => n + p, 0) === total);
    return agrees ? planned : told.map((count) => count ?? undefined);
  };
  const today = todayIso();
  const palletTypes = AsyncResult.getOrElse(useAtomValue(palletTypeCodesAtom), () => []);
  // The gross weight box follows the estimate until someone types in it, or clears it.
  const [grossTyped, setGrossTyped] = useState(false);

  /** What to do about a line with no quantity, when one has none: the others may leave it no stock. */
  const quantityMissing = (quantities: Quantities): string | null => {
    const missing = here.find(({ i }) => !((quantities[i] ?? 0) > 0));
    if (missing === undefined) return null;
    const { r: row } = missing;
    const sharing = here.filter(({ r, i }) => r.line.partId === row.line.partId && !dropShips[i]);
    const short = stockShort(
      sharing.map(({ r }) => r),
      sharing.map(({ i }) => (i === missing.i ? 0.01 : (quantities[i] ?? 0))),
    );
    return !dropShips[missing.i] && short
      ? `No ${row.partNo} is left in stock for line ${row.orderRef}: the other lines take it all. Ship less on one of them, or leave this line off.`
      : "Enter a quantity above 0 on every line";
  };

  const defaultValues = {
    despatchDate: today,
    /** A date other than today needs confirming: it may move the invoice between reports. */
    dateConfirmed: false,
    despatchNo: undefined as number | undefined,
    palletCount: undefined as number | undefined,
    /** Undefined until typed: the box shows the pallets planned. Null once cleared. */
    linePallets: rows.map(() => undefined) as Array<number | null | undefined>,
    /** Null until typed: the box shows the customer's usual carrier. */
    haulier: null as string | null,
    narrative: "",
    /** Null until typed: the box shows the standing note. */
    driverNote: null as string | null,
    grossWeight: undefined as number | undefined,
    netWeight: undefined as number | undefined,
    volume: undefined as number | undefined,
    // Empty for a line the ones above it leave nothing for.
    quantities: shipTogether(rows).map((q) => (q > 0 ? q : undefined)),
    /** Null keeps the customer's delivery terms; "Change" fills it in to edit them. */
    delivery: null as DeliveryTermsDraft | null,
    /** Only what was typed: the rest follows the customer's or the address's usual details. */
    carrier: {} as Partial<CarrierDraft>,
  };
  type FormValues = typeof defaultValues;

  /** What is wrong with the pallets, weights or volume typed, naming the box; null when nothing. */
  const figuresProblem = (value: FormValues): string | null =>
    ![value.palletCount, ...value.linePallets].every(wholeOrBlank)
      ? "Pallets must be a whole number, 0 or more"
      : [value.grossWeight, value.netWeight, value.volume].some(
            (v) => v !== undefined && !(v >= 0 && v <= MAX_SHIPMENT_MEASURE),
          )
        ? `Weights and volume must be from 0 to ${formatNumber(MAX_SHIPMENT_MEASURE)}`
        : null;

  /** The first thing typed that is still to fix, which keeps the button disabled. */
  const typedProblem = (value: FormValues): string | null => {
    if (!isDay(value.despatchDate)) return "Pick the ship date";
    if (value.despatchDate !== today && !value.dateConfirmed)
      return `Tick “${shipDateTick(value.despatchDate)}” under the ship date, or set it to today`;
    const figures = quantityMissing(value.quantities) ?? figuresProblem(value);
    if (figures !== null) return figures;
    if (value.delivery !== null && breaks(DeliveryTermsDraftSchema, value.delivery))
      return "Give the delivery window's start and end, the end after the start";
    return breaks(CarrierDraftSchema, { ...NO_CARRIER_DETAILS, ...value.carrier })
      ? "Give a declared value from 0 to 9,999,999"
      : null;
  };

  const form = useAppForm({
    defaultValues,
    validators: { onChange: ({ value }) => typedProblem(value) ?? undefined },
    onSubmit: async ({ value }) => {
      refuse(null);
      const problem =
        problemWith(value) ??
        restUnsaid(value.quantities) ??
        shippingStop(rules, answers) ??
        (unsent.length > 0 && !supplierHasOrder ? `${SUPPLIER_NOT_SENT}.` : null) ??
        freightProblem(freight, termsNow(value.delivery)?.freightTerms ?? null);
      if (problem !== null || !first) return refuse(problem);
      const loads = loadsFor(value.quantities);
      const payload = payloadOf(value, first);
      const saved = await during(
        create.run({
          ...payload,
          lines: payload.lines.map((line, n) => ({
            ...line,
            ...palletsToSend(loads[here[n]!.i]!, line.quantity),
          })),
          ...freightPayload(freight),
          ...answersFor(rules, answers),
          ...(unsent.length > 0 ? { supplierHasOrder } : {}),
          idempotencyKey,
          ...given({ despatchNo: value.despatchNo }),
        }),
      );
      if (!saved) return;
      const { despatchNo, invoiceNo } = saved.value;
      toast.success(`BOL ${despatchNo} created`, {
        description: invoiceNo ? invoiceRaised(invoiceNo, canCall("issueInvoices")) : undefined,
      });
      onCreated(despatchNo);
    },
  });

  /** What the shipment should weigh, from the items' boards; null when one has no weight. */
  const estimatedGross = (value: PalletFigures): number | null => {
    const pallets = palletsByLine(value);
    return grossWeightEstimate(
      here.map(({ r, i }) => ({
        quantity: value.quantities[i] ?? 0,
        unitWeightLb: r.line.unitWeightLb,
        piecesPerPallet: r.line.piecesPerPallet,
        palletTypeCode: r.line.palletTypeCode,
      })),
      despatchPalletCount(
        value.palletCount,
        groupsFor(""),
        here.map(({ i }) => pallets[i]),
      ),
      palletTypes,
    );
  };
  /** The gross weight the BOL gets: what was typed, else the estimate the box shows. */
  const grossOf = (value: PalletFigures & Pick<FormValues, "grossWeight">): number | undefined =>
    grossTyped ? value.grossWeight : (estimatedGross(value) ?? undefined);

  useDirtyDialog(useFormDirty(form));
  useSavingDialog(busy);
  // Opened with a line the others leave no stock for: say so at once, not only after a change.
  // A line that has gone needs no quantity: check again without it.
  const [startsEmpty] = useState(() => quantityMissing(form.state.values.quantities) !== null);
  useEffect(() => {
    if (startsEmpty || goneCount > 0) void form.validate("change");
  }, [startsEmpty, goneCount, form]);

  /** The lines these quantities ship the last of, by order; goods the supplier sends aside. */
  const shippedInFullBy = (quantities: Quantities) => {
    const shipping = new Map<number, { row: ReadyRow; quantity: number; closes: boolean }>();
    for (const { r: row, i } of here) {
      if (dropShips[i]) continue;
      const id = row.line.salesOrderLineId;
      const sum = shipping.get(id) ?? { row, quantity: 0, closes: false };
      shipping.set(id, {
        row,
        quantity: sum.quantity + (quantities[i] ?? 0),
        closes: sum.closes || (rests[row.id] === "closed" && shipsShort(row, quantities[i])),
      });
    }
    const byOrder = new Map<number, ReadonlyArray<number>>();
    for (const [id, { row, quantity, closes }] of shipping) {
      if (!closes && quantity < row.line.quantity - row.line.despatchedQty) continue;
      byOrder.set(row.line.orderNo, [...(byOrder.get(row.line.orderNo) ?? []), id]);
    }
    return byOrder;
  };

  /** The first line shipping short with nobody saying what becomes of the rest; null when none. */
  const restUnsaid = (quantities: Quantities): string | null => {
    const unsaid = here.find(
      ({ r, i }) => shipsShort(r, quantities[i]) && rests[r.id] === undefined,
    );
    return unsaid
      ? restUnanswered(unsaid.r.orderRef, shortBy(unsaid.r, quantities[unsaid.i]))
      : null;
  };

  /** What stops these lines shipping as entered, checked before the server is asked. */
  const problemWith = ({ quantities }: FormValues): string | null => {
    if (!first) return "Pick the lines to ship";
    if (onStop) return `${first.customerName} is on stop: nothing can be shipped to it.`;
    if (unpaid.length > 0) return "The customer pays before these lines ship: record the payment.";
    if (mixedAddresses)
      return "These lines go to different delivery addresses: ship them separately.";
    const shipping = here.map(({ r, i }) => ({
      r,
      quantity: quantities[i] ?? 0,
      direct: dropShips[i] ?? false,
      most: mostOf(r, i),
    }));
    const overLimit = shipping.find(({ r, quantity }) => quantity > r.line.maxQuantity)?.r;
    if (overLimit)
      return `Line ${overLimit.orderRef} can ship at most ${formatNumber(overLimit.line.maxQuantity)}: what is left of the order quantity plus the ${formatNumber(overLimit.line.overUnderPct)}% over/under allowance.`;
    const parted = shipping.find(({ r, quantity }) => !isWholeEnough(quantity, r.outstanding));
    if (parted) return partBoxText(parted.r.orderRef, parted.quantity);
    if (elsewhere && !moveOrders)
      return "The orders deliver somewhere else: tick “Move the orders to this address” to ship there.";
    const over = shipping.find((s) => !s.direct && s.quantity > s.most)?.r;
    if (over)
      return `Line ${over.orderRef} has only ${formatNumber(over.available)} in stock to ship.`;
    const beyond = shipping.find(
      (s) => s.direct && s.r.line.dropShipSupply?.delivered != null && s.quantity > s.most,
    );
    if (beyond)
      return `The supplier delivered only ${formatNumber(beyond.most)} of line ${beyond.r.orderRef}, and its PO is closed: ship that, so that is what the customer is billed.`;
    const short = stockShort(
      shipping.map(({ r }) => r),
      shipping.map(({ direct, quantity }) => (direct ? 0 : quantity)),
    );
    if (short)
      return `Lines ${short.orderRefs.join(", ")} want ${formatNumber(short.wanted)} of ${short.partNo} between them, but only ${formatNumber(short.inStock)} are in stock. Ship less on one of them.`;
    if (blindStop) return `${BLIND_TAG_NEEDS_ADDRESS}.`;
    // A row left wholly empty is ignored; half of one is a slip, not an answer.
    const half = palletGroups.findIndex((g) => (g.pallets ?? 0) > 0 !== (g.quantity ?? 0) > 0);
    if (half >= 0)
      return `Pallet breakdown, row ${half + 1}: enter ${(palletGroups[half]?.pallets ?? 0) > 0 ? "the quantity on each pallet" : "how many pallets"}, or remove the row.`;
    if (!palletGroups.every((g) => wholeOrBlank(g.pallets)))
      return "Pallet breakdown: pallets must be a whole number.";
    if (groupsFor("").length > 0 && palletGroups.some((g) => g.line !== ""))
      return "Pallet breakdown: name the line on every row, or on none.";
    for (const { r, quantity } of shipping) {
      const own = groupsFor(r.id);
      const held = own.reduce((sum, g) => sum + g.pallets * g.quantity, 0);
      if (own.length > 0 && Math.abs(held - quantity) >= 0.005)
        return `Pallet breakdown: line ${r.orderRef}'s pallets hold ${formatNumber(held)}, not the ${formatNumber(quantity)} shipping.`;
    }
    return null;
  };

  /** The despatch as entered, for `createDespatch` or `createDraftDespatch`. */
  const payloadOf = (value: FormValues, { customerCode }: ReadyRow) => {
    const pallets = palletsByLine(value);
    const some = (groups: ReadonlyArray<PalletGroup>) => (groups.length > 0 ? groups : undefined);
    return {
      customerCode: customerCode as Customer["code"],
      despatchDate: value.despatchDate as IsoDate,
      lines: here.map(({ r, i }) => ({
        salesOrderLineId: r.line.salesOrderLineId,
        quantity: value.quantities[i] ?? 0,
        ...given({
          callOffId: r.line.callOffId !== null || r.line.unscheduled ? r.line.callOffId : undefined,
          palletCount: pallets[i],
          palletGroups: some(groupsFor(r.id)),
          dropShip: dropShips[i] || undefined,
          // Either answer: a draft keeps it, so confirming it doesn't ask again.
          completeLine:
            rests[r.id] !== undefined && shipsShort(r, value.quantities[i])
              ? rests[r.id] === "closed"
              : undefined,
          // Typed on a line that came with none.
          customerPo: (r.customerPo.trim() === "" && customerPos[r.id]?.trim()) || undefined,
        }),
      })),
      ...(value.delivery !== null ? termsOf(value.delivery) : {}),
      ...(goesByCarrier(value.delivery) ? typedCarrierDetails(value.carrier) : {}),
      ...given({
        // Left to the server until someone ticks it: the same rule, on the board's tags as they are.
        blind: blindTicked === null ? undefined : blindTicked && blindAllowed,
        deliveryAddressId: shipTo ?? undefined,
        moveOrdersToAddress: elsewhere || undefined,
        palletCount: value.palletCount,
        palletGroups: some(groupsFor("")),
        // Cleared is sent too: left out, the server names the usual carrier, and the standing note.
        haulier: value.haulier?.trim(),
        driverNote: value.driverNote?.trim(),
        narrative: value.narrative.trim() || undefined,
        grossWeight: grossOf(value),
        netWeight: value.netWeight,
        volume: value.volume,
        tripNo,
      }),
    };
  };

  /**
   * Save as a draft note for the warehouse to pick (PCKt027): nothing moves and nothing is
   * invoiced until it is confirmed. Its date is the day it is to go, so it needs no warning.
   */
  const saveDraft = async () => {
    const value = form.state.values;
    const problem = !isDay(value.despatchDate)
      ? "Pick the date the shipment is to go"
      : (quantityMissing(value.quantities) ??
        figuresProblem(value) ??
        (value.despatchNo !== undefined
          ? "A draft takes its BOL number when it is confirmed: clear the BOL number."
          : problemWith(value)));
    refuse(problem);
    if (problem !== null || !first) return;
    const saved = await during(createDraft.run(payloadOf(value, first)));
    if (!saved) return;
    toast.success(`Draft note ${draftLabel(saved.value.draftNo)} saved`, {
      description: "Print it for picking; confirm it once the goods are loaded.",
    });
    onDrafted?.(saved.value.draftNo);
  };

  const goneRefs = rows.filter((r) => gone.has(r.id)).map((r) => r.orderRef);
  if (goneRefs.length === rows.length) {
    return (
      <div className="grid gap-5 p-6">
        <DialogHead title="Create BOL">
          Nothing here is left to ship. {goneText(goneRefs)}
        </DialogHead>
        <DialogFooter>
          <Button onClick={onCancel}>Close</Button>
        </DialogFooter>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        void form.handleSubmit();
      }}
    >
      <DialogHead framed title="Create BOL">
        {here.length} {several ? "lines" : "line"} for{" "}
        <span className="text-foreground font-medium">{first?.customerName}</span>{" "}
        <span className="font-mono text-xs">{first?.customerCode}</span>, to{" "}
        <span className="text-foreground">{first?.deliverTo}</span>
      </DialogHead>

      <div className="relative grid max-h-[60vh] gap-5 overflow-y-auto px-6 py-5">
        {stopped && override !== null && (
          <Notice role="status">
            <div>
              <p className="font-medium">
                {first?.customerName} is on stop: a credit override lets this shipment through
              </p>
              <p className="opacity-90">
                Given by {override.createdBy || "accounts"}
                {override.reason && `: ${override.reason}`}
              </p>
            </div>
          </Notice>
        )}
        {onStop ? (
          <Notice stops role="alert" icon={BanIcon}>
            <div>
              <p className="font-medium">{first?.customerName} is on stop</p>
              <p className="opacity-90">
                Nothing can be shipped to the account until accounts take it off stop.
              </p>
            </div>
          </Notice>
        ) : (
          (creditStatus === "refer" || creditStatus === "limit_exceeded") && (
            <Notice>
              <p>
                <span className="font-medium">Credit: {creditStatusMeta[creditStatus].label}.</span>{" "}
                {creditStatusMeta[creditStatus].hint}.
              </p>
            </Notice>
          )
        )}
        {!onStop && unpaid.length > 0 && (
          <Notice stops role="alert" icon={BanIcon}>
            <p>
              <span className="font-medium">Waiting for payment.</span> {first?.customerName} pays
              for {unpaid.length === 1 ? "order" : "orders"} {unpaid.join(", ")} before shipping:
              record {partPaid ? "the rest of the payment" : "the payment"} on the order first.
            </p>
          </Notice>
        )}
        {goneRefs.length > 0 && (
          <Notice role="status">
            <p>
              {goneText(goneRefs)} This BOL leaves {goneRefs.length === 1 ? "it" : "them"} off.
            </p>
          </Notice>
        )}
        <ShippingStops rules={rules} answers={answers} onChange={setAnswers} />
        <SupplierNotSent unsent={unsent} has={supplierHasOrder} onChange={setSupplierHasOrder} />
        <div className="overflow-x-auto rounded-lg border">
          {/* One line a row. What is typed comes straight after the line, so however long the PO
              or the description the ship quantity is never off to the side. On a phone the
              quantities stay put and the rest goes under the line, so nothing is cut off. */}
          <table className={cn("w-full text-sm max-sm:table-fixed", condensedTable)}>
            <thead className="bg-muted/40 text-muted-foreground text-xs">
              <tr className="sm:[&>th]:whitespace-nowrap [&>th]:h-8 [&>th]:px-3 max-sm:[&>th]:px-2 [&>th]:font-medium">
                <th className="text-left">Line</th>
                <th className="text-right max-sm:hidden">Outstanding</th>
                <th className="text-right max-sm:hidden">In stock</th>
                <th className="text-right max-sm:w-28">Ship</th>
                <th className="text-right max-sm:w-16">Pallets</th>
                {someDirect && <th className="text-left max-sm:hidden">Ships direct</th>}
                {!phone && (
                  <>
                    <th className="text-left">Customer PO</th>
                    <th className={cn(fillColumn, "text-left")}>Description</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {here.map(({ r, i }) => {
                const direct = r.line.dropShipPoNo !== null && (
                  <TickLabel
                    className="text-xs max-sm:mt-1"
                    checked={dropShips[i] ?? false}
                    onChange={(ticked) =>
                      setDropShips((prev) => prev.map((d, j) => (j === i ? ticked : d)))
                    }
                    aria-label={`Supplier ships line ${r.orderRef} direct`}
                  >
                    <span>
                      Direct (PO {r.line.dropShipPoNo})
                      {r.line.dropShipSupply?.delivered != null && (
                        <span className="text-muted-foreground block">
                          Supplier delivered {formatNumber(r.line.dropShipSupply.delivered)}
                        </span>
                      )}
                    </span>
                  </TickLabel>
                );
                const description = r.callOffLabel
                  ? `${r.callOffLabel} · ${r.description}`
                  : r.description;
                const customerPo = r.customerPo.trim() ? (
                  `PO ${r.customerPo}`
                ) : (
                  <Input
                    className="h-7 w-full min-w-40 text-xs"
                    aria-label={`Customer PO for line ${r.orderRef}`}
                    placeholder="No customer PO: add it"
                    value={customerPos[r.id] ?? ""}
                    onChange={(e) =>
                      setCustomerPos((prev) => ({ ...prev, [r.id]: e.target.value }))
                    }
                  />
                );
                return (
                  <Fragment key={r.id}>
                    <tr className="border-t align-top sm:align-middle [&>td]:px-3 max-sm:[&>td]:px-2 [&>td]:py-2">
                      <td>
                        <div className="flex items-baseline gap-x-2 max-sm:flex-wrap sm:whitespace-nowrap">
                          <Code>{r.orderRef}</Code>
                          <span className="font-mono text-xs">{r.partNo}</span>
                        </div>
                        {phone && (
                          <div className="text-muted-foreground space-y-1 text-xs">
                            <p className="truncate">{description}</p>
                            <div>{customerPo}</div>
                          </div>
                        )}
                        <div className="text-muted-foreground mt-1 text-xs tabular sm:hidden">
                          {formatNumber(r.outstanding)} outstanding
                          {r.line.maxQuantity > r.outstanding &&
                            ` (up to ${formatNumber(r.line.maxQuantity)})`}
                          , {formatNumber(r.available)} in stock
                          {direct}
                        </div>
                      </td>
                      <td className="text-muted-foreground text-right whitespace-nowrap tabular max-sm:hidden">
                        {formatNumber(r.outstanding)}
                        {r.line.maxQuantity > r.outstanding && (
                          <span className="block text-xs">
                            up to {formatNumber(r.line.maxQuantity)}
                          </span>
                        )}
                      </td>
                      <td className="text-muted-foreground text-right tabular max-sm:hidden">
                        {formatNumber(r.available)}
                      </td>
                      <td className="text-right sm:whitespace-nowrap">
                        <form.Field name={`quantities[${i}]`}>
                          {(field) => {
                            const value = field.state.value;
                            const invalid =
                              value === undefined ||
                              value <= 0 ||
                              value > Math.min(mostOf(r, i), r.line.maxQuantity);
                            return (
                              <Input
                                type="number"
                                reads={Number.isInteger(r.outstanding) ? "whole" : "number"}
                                inputMode="decimal"
                                aria-label={`Quantity to ship for line ${r.orderRef}`}
                                className="h-8 text-right tabular sm:inline-flex sm:w-24"
                                aria-invalid={invalid || undefined}
                                min={0}
                                step="any"
                                value={value ?? ""}
                                onBlur={() => afterPress(field.handleBlur)}
                                onChange={numberTyped(field.handleChange)}
                              />
                            );
                          }}
                        </form.Field>
                      </td>
                      <td className="text-right">
                        <form.Field name={`linePallets[${i}]`}>
                          {(field) => (
                            <form.Subscribe selector={(state) => palletsByLine(state.values)[i]}>
                              {(count) => (
                                <Input
                                  type="number"
                                  inputMode="numeric"
                                  aria-label={`Pallets for line ${r.orderRef}`}
                                  className="h-8 text-right tabular sm:w-16"
                                  min={0}
                                  step={1}
                                  placeholder="—"
                                  value={count ?? ""}
                                  onBlur={() => afterPress(field.handleBlur)}
                                  onChange={numberTyped((count) =>
                                    field.handleChange(count ?? null),
                                  )}
                                />
                              )}
                            </form.Subscribe>
                          )}
                        </form.Field>
                      </td>
                      {someDirect && (
                        <td className="text-muted-foreground whitespace-nowrap max-sm:hidden">
                          {direct}
                        </td>
                      )}
                      {!phone && (
                        <>
                          <td className="text-muted-foreground">
                            {typeof customerPo === "string" ? (
                              <OneLine className="max-w-40">{customerPo}</OneLine>
                            ) : (
                              customerPo
                            )}
                          </td>
                          <td className="text-muted-foreground">
                            <OneLine fill>{description}</OneLine>
                          </td>
                        </>
                      )}
                    </tr>
                    <form.Subscribe selector={(state) => state.values.quantities[i]}>
                      {(quantity) =>
                        shipsShort(r, quantity) && (
                          <tr>
                            <td colSpan={8} className="px-3 pb-3 max-sm:px-2">
                              <ShortChoice
                                lineRef={r.orderRef}
                                source={{
                                  short: shortBy(r, quantity),
                                  inStock: dropShips[i] ? 0 : r.available - (quantity ?? 0),
                                  jobNo: r.line.restJobNo ?? null,
                                  poNo: r.line.restPoNo ?? null,
                                }}
                                value={rests[r.id]}
                                onChange={(rest) => setRests((prev) => ({ ...prev, [r.id]: rest }))}
                                billedAhead={r.line.billedAheadQty}
                                shipping={quantity ?? 0}
                              />
                            </td>
                          </tr>
                        )
                      }
                    </form.Subscribe>
                    {!dropShips[i] && (
                      <form.Subscribe selector={(state) => state.values.quantities}>
                        {(quantities) => {
                          const load = loadsFor(quantities)[i];
                          return load === undefined || load.pallets.length === 0 ? null : (
                            <tr>
                              <td colSpan={8} className="px-3 pb-3 max-sm:px-2">
                                <LoadedPallets
                                  lineRef={r.orderRef}
                                  load={load}
                                  whole={Number.isInteger(r.outstanding)}
                                  onChange={(takes, quantity) => {
                                    setLoaded((prev) => ({ ...prev, [r.id]: takes }));
                                    form.setFieldValue(
                                      `quantities[${i}]`,
                                      quantity > 0 ? quantity : undefined,
                                    );
                                  }}
                                />
                              </td>
                            </tr>
                          );
                        }}
                      </form.Subscribe>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <ShippingWithoutPoWarning
          customer={customer}
          lines={here.flatMap(({ r }) =>
            r.customerPo.trim() || customerPos[r.id]?.trim() ? [] : [r.orderRef],
          )}
        />

        <form.Subscribe selector={(s) => s.values.quantities}>
          {(quantities) =>
            [...shippedInFullBy(quantities)].map(([orderNo, lineIds]) => (
              <ShippingLeavesJobsOpen key={orderNo} orderNo={orderNo} lineIds={lineIds} />
            ))
          }
        </form.Subscribe>

        <div className="grid gap-5 sm:grid-cols-3">
          <form.AppField name="despatchDate">
            {(f) => (
              <div className="grid content-start gap-1.5">
                <f.TextField label="Ship date" type="date" />
                <form.Subscribe selector={(s) => s.values.despatchDate}>
                  {(day) => <ClosedDateNote date={day} />}
                </form.Subscribe>
              </div>
            )}
          </form.AppField>
          <form.Subscribe selector={(s) => s.values.delivery}>
            {(delivery) => (
              <form.Field name="haulier">
                {(field) => (
                  <Labelled id={field.name} label="Carrier" className="content-start">
                    <Input
                      id={field.name}
                      name={field.name}
                      placeholder="Optional"
                      value={
                        field.state.value ?? (goesByCarrier(delivery) ? usual.carrierName : "")
                      }
                      onBlur={() => afterPress(field.handleBlur)}
                      onChange={(e) => field.handleChange(e.target.value)}
                    />
                  </Labelled>
                )}
              </form.Field>
            )}
          </form.Subscribe>
          <form.AppField name="despatchNo">
            {(f) => <f.NumberField label="BOL number" placeholder="Automatic" min={1} step={1} />}
          </form.AppField>
        </div>
        <form.Subscribe selector={(s) => s.values.despatchDate}>
          {(despatchDate) =>
            despatchDate !== today && despatchDate !== "" ? (
              <form.Field name="dateConfirmed">
                {(field) => (
                  <Notice>
                    <div className="grid gap-2">
                      <p>
                        <span className="font-medium">The ship date is not today.</span> The invoice
                        takes the same date, so changing it may affect invoicing reports.
                      </p>
                      <TickLabel checked={field.state.value} onChange={field.handleChange}>
                        {shipDateTick(despatchDate)}
                      </TickLabel>
                      {!field.state.value && (
                        <p className="text-xs">Tick this to ship on that date.</p>
                      )}
                    </div>
                  </Notice>
                )}
              </form.Field>
            ) : null
          }
        </form.Subscribe>
        {addresses.length > 0 && (
          <Labelled id="despatch-ship-to" label="Deliver to">
            <Choice
              value={shipTo === null ? "account" : String(shipTo)}
              onChange={(next) => {
                setShipTo(next === "account" ? null : Number(next));
                setMoveOrders(false);
              }}
              options={[
                deliveryAddressId === null && ["account", "Account address"],
                ...addresses.map(
                  (a) =>
                    [
                      String(a.id),
                      [a.name.trim() || `Address ${a.number}`, a.city, a.postcode]
                        .filter(Boolean)
                        .join(" · "),
                    ] as const,
                ),
              ]}
              id="despatch-ship-to"
              className="w-full"
            />
            {elsewhere && (
              <TickLabel checked={moveOrders} onChange={setMoveOrders}>
                Move the {oneOrder ? "order" : "orders"} to this address (now{" "}
                {first ? deliverToLabel(first.line) : ""})
              </TickLabel>
            )}
          </Labelled>
        )}
        <form.AppField name="delivery">
          {(f) =>
            f.state.value === null ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-sm">
                <div>
                  <p className="text-muted-foreground text-xs">Delivery</p>
                  <p>
                    {usually
                      ? deliveryTermsText(
                          { ...usually, deliveryWindow: plan.deliveryWindow },
                          "",
                          allDirect,
                        )
                      : customerFailed
                        ? "The customer's usual terms (they couldn't be loaded: close this and try again to see or change them)"
                        : "Loading the customer's terms…"}
                  </p>
                  {plannedTime !== null && (
                    <p className="text-muted-foreground text-xs">
                      From the delivery board: {plannedTime}
                    </p>
                  )}
                  {customer?.callAhead && (
                    <p className="text-muted-foreground text-xs">
                      Call ahead{customer.callAheadNote ? `: ${customer.callAheadNote}` : ""}
                    </p>
                  )}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={customer === null}
                  onClick={() =>
                    usually &&
                    f.handleChange(draftOf({ ...usually, deliveryWindow: plan.deliveryWindow }))
                  }
                >
                  Change
                </Button>
              </div>
            ) : (
              <fieldset className="grid gap-3 rounded-lg border px-3.5 py-3">
                <legend className="text-muted-foreground px-1 text-xs">Delivery</legend>
                <DeliveryTermsField />
              </fieldset>
            )
          }
        </form.AppField>
        <form.Subscribe selector={(s) => goesByCarrier(s.values.delivery)}>
          {(byCarrier) =>
            byCarrier && (
              <form.AppField name="carrier">
                {() => <CarrierDetailsField usual={usual} />}
              </form.AppField>
            )
          }
        </form.Subscribe>
        <div className="grid gap-5 sm:grid-cols-3">
          <form.Subscribe
            selector={({ values: { palletCount, linePallets, quantities } }) =>
              [palletCount, linePallets, quantities] as const
            }
          >
            {([palletCount, linePallets, quantities]) => {
              const figures = { palletCount, linePallets, quantities };
              const estimate = estimatedGross(figures);
              // With no estimate, say what the empty pallets weigh; never add it.
              const hint = palletWeightHint(
                despatchPalletCount(palletCount, groupsFor(""), palletsByLine(figures)),
                rows.map((r) => r.line.palletTypeCode),
                palletTypes,
              );
              const noWeight = noWeightReason(here.map(({ r }) => r.line));
              return (
                <form.Field name="grossWeight">
                  {(field) => (
                    <Labelled id={field.name} label="Gross weight (lb)" className="content-start">
                      <Input
                        id={field.name}
                        name={field.name}
                        type="number"
                        inputMode="decimal"
                        className="tabular"
                        placeholder="Optional"
                        min={0}
                        step="any"
                        aria-describedby="gross-weight-note"
                        value={(grossTyped ? field.state.value : estimate) ?? ""}
                        onBlur={() => afterPress(field.handleBlur)}
                        onChange={numberTyped((weight) => {
                          setGrossTyped(true);
                          field.handleChange(weight);
                        })}
                      />
                      <p id="gross-weight-note" className="text-muted-foreground text-xs">
                        {estimate !== null
                          ? grossTyped
                            ? `Estimated: ${formatNumber(estimate)} lb.`
                            : "Estimated from the board. Type the real weight if you have it."
                          : [
                              noWeight &&
                                `${noWeight} Type the weight, or the BOL prints without one.`,
                              hint &&
                                `${formatNumber(hint.pallets)} ${hint.palletType} ${hint.pallets === 1 ? "pallet weighs" : "pallets weigh"} ${formatNumber(hint.weightLb)} lb empty.`,
                            ]
                              .filter(Boolean)
                              .join(" ") || null}
                      </p>
                    </Labelled>
                  )}
                </form.Field>
              );
            }}
          </form.Subscribe>
          <form.AppField name="netWeight">
            {(f) => <f.NumberField label="Net weight (lb)" placeholder="Optional" min={0} />}
          </form.AppField>
          <form.AppField name="volume">
            {(f) => <f.NumberField label="Volume (ft³)" placeholder="Optional" min={0} />}
          </form.AppField>
        </div>
        <div className="grid gap-3 rounded-lg border px-3.5 py-3">
          <div className="flex items-end gap-3">
            <form.AppField name="palletCount">
              {(f) => <f.NumberField label="Pallets" placeholder="Optional" min={0} step={1} />}
            </form.AppField>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setPalletGroups((groups) => [
                  ...groups,
                  { pallets: undefined, quantity: undefined, line: "" },
                ])
              }
            >
              <PlusIcon />
              Pallet breakdown
            </Button>
          </div>
          {palletGroups.map((group, index) => (
            <div key={index} className="flex flex-wrap items-center gap-2 text-sm">
              <Input
                type="number"
                min={1}
                step={1}
                className="h-8 w-20 text-right tabular"
                aria-label={`Pallets in group ${index + 1}`}
                value={group.pallets ?? ""}
                onChange={numberTyped((pallets) => setGroup(index, { pallets }))}
              />
              <span className="text-muted-foreground">pallets of</span>
              <Input
                type="number"
                reads={rows.every((r) => Number.isInteger(r.outstanding)) ? "whole" : "number"}
                min={0}
                step="any"
                className="h-8 w-28 text-right tabular"
                aria-label={`Quantity per pallet in group ${index + 1}`}
                value={group.quantity ?? ""}
                onChange={numberTyped((quantity) => setGroup(index, { quantity }))}
              />
              {several && (
                <Choice
                  value={group.line === "" ? "all" : group.line}
                  onChange={(next) => setGroup(index, { line: next === "all" ? "" : next })}
                  options={[
                    ["all", "The whole shipment"],
                    ...here.map(({ r }) => [r.id, <>Line {r.orderRef}</>] as const),
                  ]}
                  className="h-8 w-44"
                  aria-label={`Line on the pallets in group ${index + 1}`}
                />
              )}
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label={`Remove pallet group ${index + 1}`}
                onClick={() => setPalletGroups((groups) => groups.filter((_, i) => i !== index))}
              >
                <Trash2Icon />
              </Button>
            </div>
          ))}
          {palletGroups.length > 0 && (
            <p className="text-muted-foreground text-xs">
              {several
                ? "Name a line to print its pallets beside it on the BOL and the invoice. Its groups must hold all of it; groups for the whole shipment, everything shipped."
                : "The groups must hold everything shipped. They print on the BOL and the invoice."}
            </p>
          )}
        </div>
        {canCall("proposeDespatchFreight") && first && (
          <form.Subscribe
            selector={({ values: v }) =>
              [
                v.quantities,
                v.linePallets,
                v.palletCount,
                v.grossWeight,
                v.volume,
                v.delivery,
              ] as const
            }
          >
            {([quantities, linePallets, palletCount, typedWeight, volume, delivery]) => {
              const figures = { quantities, linePallets, palletCount };
              const pallets = palletsByLine(figures);
              const ifPositive = (n: number | undefined) =>
                n !== undefined && n >= 0 ? n : undefined;
              const counted = (n: number | undefined) =>
                ifPositive(n) === undefined ? undefined : Math.round(n!);
              return (
                <DespatchFreightField
                  prices={can("prices.view")}
                  currency={first}
                  value={freight}
                  onChange={setFreight}
                  terms={termsNow(delivery)?.freightTerms ?? null}
                  request={{
                    customerCode: first.customerCode,
                    deliveryAddressId: shipTo,
                    lines: here.map(({ r, i }) => ({
                      salesOrderLineId: r.line.salesOrderLineId,
                      quantity: Math.max(quantities[i] ?? 0, 0.01),
                      ...given({ palletCount: counted(pallets[i]) }),
                    })),
                    ...given({
                      palletCount: counted(palletCount),
                      grossWeight: ifPositive(grossOf({ ...figures, grossWeight: typedWeight })),
                      volume: ifPositive(volume),
                    }),
                  }}
                />
              );
            }}
          </form.Subscribe>
        )}
        {customer?.deliveryInstructions && (
          <div className="text-sm">
            <p className="text-muted-foreground text-xs">
              The customer's standing instructions (printed on every BOL)
            </p>
            <p className="whitespace-pre-line">{customer.deliveryInstructions}</p>
          </div>
        )}
        {instructions.length > 0 && (
          <div
            className="bg-info-soft text-info-ink rounded-lg px-3.5 py-3 text-sm"
            data-testid="order-instructions"
          >
            <p className="text-xs">
              {instructions.length === 1 ? "The order's" : "The orders'"} special instructions
              (printed on this BOL)
            </p>
            <OrderInstructionsText instructions={instructions} />
          </div>
        )}
        <form.AppField name="narrative">
          {(f) => <f.TextareaField label="Notes" placeholder="Optional" rows={2} />}
        </form.AppField>
        <form.Field name="driverNote">
          {(field) => (
            <Labelled id={field.name} label="Driver only">
              <Textarea
                id={field.name}
                name={field.name}
                rows={2}
                maxLength={500}
                placeholder="Optional"
                aria-describedby="driver-note-note"
                value={field.state.value ?? rules.driverNote}
                onBlur={() => afterPress(field.handleBlur)}
                onChange={(e) => field.handleChange(e.target.value)}
              />
              <p id="driver-note-note" className="text-muted-foreground text-xs">
                On the trip sheet and the driver's phone. Never on the BOL or the invoice.
              </p>
            </Labelled>
          )}
        </form.Field>
        <div className="grid gap-1">
          <TickLabel
            checked={blind && blindAllowed}
            disabled={!blindAllowed}
            onChange={setBlindTicked}
          >
            Blind BOL (no RL Packaging name, logo or address)
          </TickLabel>
          {blindAllowed && blindTicked === null && blind && (
            <p className="text-muted-foreground text-xs">
              {plan.blind
                ? "Tagged to ship blind on the delivery board."
                : "This address always ships blind."}
            </p>
          )}
          {blindStop && (
            <p role="alert" className="text-critical-ink text-xs">
              {BLIND_TAG_NEEDS_ADDRESS}.
            </p>
          )}
          {!blindAllowed && !blindStop && (
            <p className="text-muted-foreground text-xs">
              Only for an order delivered to a named delivery address: a blind note never shows the
              customer's own name or address.
            </p>
          )}
        </div>

        <form.Subscribe selector={(state) => state.values}>
          {(value) => (
            <InvoiceNotice
              shipment={
                first && can("prices.view") && problemWith(value) === null
                  ? { ...payloadOf(value, first), ...freightPayload(freight) }
                  : null
              }
              direct={allDirect ? "all" : dropShips.some(Boolean) ? "some" : "none"}
            />
          )}
        </form.Subscribe>
      </div>

      {/* Outside the scrolling part too, so it is read before either button is pressed. */}
      <form.Subscribe selector={(s) => s.values}>
        {({ delivery, haulier, carrier }) => {
          const terms = termsNow(delivery);
          return (
            <div className="px-6 pb-4 empty:hidden">
              <CarrierGapsWarning
                facts={
                  terms && {
                    deliveryMethod: terms.deliveryMethod,
                    freightTerms: terms.freightTerms,
                    haulier: haulier ?? (goesByCarrier(delivery) ? usual.carrierName : ""),
                    freightBillTo: carrier.freightBillTo ?? usual.freightBillTo,
                  }
                }
              />
            </div>
          );
        }}
      </form.Subscribe>

      {/* Outside the scrolling part, so it is in view from the button that caused it. */}
      <Refusal message={create.error ?? createDraft.error} className="mx-6 mb-4" />

      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        {/* Why the button is disabled, beside it: the first thing still to fix. */}
        <form.Subscribe selector={(s) => s.errors}>
          {(errors) => {
            const reason = errors.find((e) => typeof e === "string");
            return reason ? (
              <p
                role="status"
                className="text-warning-ink mr-auto self-center text-sm"
                data-testid="despatch-blocked-reason"
              >
                {reason}
              </p>
            ) : null;
          }}
        </form.Subscribe>
        <Button variant="ghost" disabled={busy} onClick={onCancel}>
          {cancelLabel}
        </Button>
        {canCall("createDraftDespatch") && onDrafted && (
          <Button variant="outline" disabled={onStop || busy} onClick={() => void saveDraft()}>
            Save as draft
          </Button>
        )}
        <form.AppForm>
          <form.SubmitButton disabled={onStop || unpaid.length > 0 || busy}>
            Ship and invoice
          </form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

/** Says which lines left the list while the dialog was open. */
const goneText = (refs: ReadonlyArray<string>) =>
  `${refs.length === 1 ? `Line ${refs[0]} is` : `Lines ${refs.join(", ")} are`} no longer ready to ship: someone else has just shipped ${refs.length === 1 ? "it" : "them"}, or the stock has gone.`;

const shortBy = (r: ReadyRow, quantity: number | undefined) =>
  Math.round((r.outstanding - (quantity ?? 0)) * 100) / 100;

/**
 * Whether the line can be closed on this shipment with some of it never shipped. Not while a
 * call-off schedule has more to deliver than this row: closing the line would drop the rest.
 */
const shipsShort = (r: ReadyRow, quantity: number | undefined) =>
  r.outstanding >= r.line.quantity - r.line.despatchedQty &&
  quantity !== undefined &&
  quantity > 0 &&
  shortBy(r, quantity) > 0;

/**
 * The credit override that lets this shipment through, for an account on stop. The line names who
 * gave it, for a shipper who may not read the overrides themselves.
 */
function useDespatchOverride(
  first: ReadyRow | undefined,
  stopped: boolean,
): { readonly createdBy: string; readonly reason: string } | null {
  const listed = useOpenCreditOverride(first?.customerCode, "despatch", stopped);
  if (!stopped || listed !== null) return listed;
  const by = first?.line.stopOverriddenBy;
  return by == null ? null : { createdBy: by, reason: "" };
}

/**
 * Says that shipping raises the invoice, and what it comes to: the server makes the shipment as
 * entered and undoes it, so pallets, freight, charges and what was billed ahead all count.
 * `shipment` is null while it can't ship as entered, or for someone who may not see prices.
 */
function InvoiceNotice({
  shipment,
  direct,
}: {
  readonly shipment: CreateDespatchPayload | null;
  /** How much of it the supplier ships straight to the customer: none of that is our stock. */
  readonly direct: "all" | "some" | "none";
}) {
  // One string: Object identity changes on every keystroke elsewhere in the form.
  const settled = useSettled(shipment ?? undefined, 600);
  const result = useAtomValue(
    queryIf(settled !== undefined, () => despatchInvoicePreviewAtom(settled!)),
  );
  const current = JSON.stringify(settled) === JSON.stringify(shipment ?? undefined);
  const invoice = current && AsyncResult.isSuccess(result) ? result.value : null;
  const total = invoice?.goodsTotal ?? null;
  return (
    <Notice icon={ReceiptTextIcon}>
      <div>
        <p className="font-medium" data-testid="invoice-preview">
          This also raises the invoice
          {invoice !== null && total !== null
            ? `: ${formatMoneyIn(total, invoice)} before tax${
                invoice.palletTotal > 0
                  ? `, with ${formatMoneyIn(invoice.palletTotal, invoice)} for pallets`
                  : ""
              }`
            : ""}
          .
        </p>
        <p className="opacity-90">
          {direct === "all"
            ? "No stock of ours moves: the supplier delivers it. If its PO closes with less received, this invoice is lowered to what came."
            : direct === "some"
              ? "The stock comes off its pallets now, except what the supplier delivers."
              : "The stock comes off its pallets now."}{" "}
          Until the invoice is issued the shipment can be cancelled from its BOL; after that only a
          credit note reverses the invoice.
        </p>
      </div>
    </Notice>
  );
}
