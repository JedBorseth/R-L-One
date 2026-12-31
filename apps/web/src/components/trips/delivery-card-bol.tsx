import { useAtomSet } from "@effect/atom-react";
import {
  BLIND_TAG_NEEDS_ADDRESS,
  type CustomerCode,
  type DeliveryCard,
  type DeliveryTag,
  type DraftDespatchLineInput,
  type IsoDate,
  MAX_SHIPMENT_MEASURE,
  startsBlind,
} from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { PrinterIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { draftLabel } from "@/components/despatch/model";
import { ShipButton } from "@/components/despatch/ship-line-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime, formatDate, formatInteger } from "@/lib/format";
import {
  currentPlace,
  rememberPlanningScroll,
  useRestorePlanningScroll,
} from "@/lib/planning-back";
import { createDraftDespatchAtom, despatchKey } from "@/rpc/despatch";
import { tripsKey } from "@/rpc/trips";

/**
 * Print BOL on a delivery board card (Trello card 80). Before goods ship, a delivery's BOL is its
 * draft note (D1, D2…: docs/despatch-drafts.md), printed for the warehouse to pick and load;
 * "Ship and invoice" later turns it into the BOL proper. A card on no draft gets **Print BOL**,
 * which makes the draft (the same `createDraftDespatch` the Shipping screen uses) and opens it to
 * print; a card on one gets **Print BOL**, or **Reprint BOL** once printed. The print page comes
 * back to the board, at the same week and scroll position. **Ship** sits beside it (card 83).
 */

const orderText = (c: DeliveryCard) =>
  `${c.orderNo}/${c.lineNo}${c.callOffSeq === null ? "" : ` #${c.callOffSeq}`}`;

/** Back on the board from printing a BOL: scroll where it was. */
export const useRestoreBoardScroll = useRestorePlanningScroll;

/** Opens a draft note's print page, which comes back to this board. */
function usePrintDraft() {
  const navigate = useNavigate();
  return (draftNo: number) => {
    rememberPlanningScroll();
    void navigate({
      to: "/despatches/drafts/$draftNo/print",
      params: { draftNo: String(draftNo) },
      search: { back: currentPlace() },
    });
  };
}

/** The card's Print BOL / Reprint BOL button, and when its BOL was printed. */
export function CardBolButton({
  card,
  cards,
  tags,
  today,
}: {
  readonly card: DeliveryCard;
  /** Every card on the board: those going with it can go on the same BOL. */
  readonly cards: ReadonlyArray<DeliveryCard>;
  readonly tags: ReadonlyArray<DeliveryTag>;
  readonly today: string;
}) {
  const access = useAccess();
  const print = usePrintDraft();
  const [asked, setAsked] = useState(false);
  const draftNo = card.bolDraftNo;
  if (draftNo === null && !access.canCall("createDraftDespatch")) return null;
  if (draftNo !== null && !access.canCall("getDraftDespatch")) return null;
  const printed = card.bolPrintedAt !== null;
  return (
    <>
      <Button
        type="button"
        variant={printed ? "ghost" : "outline"}
        size="sm"
        className="h-7 min-w-0 flex-1 gap-1 px-2 text-xs has-[>svg]:px-2"
        aria-label={`${printed ? "Reprint" : "Print"} BOL: order ${orderText(card)}`}
        onClick={() => (draftNo === null ? setAsked(true) : print(draftNo))}
      >
        <PrinterIcon className="size-3.5" />
        {printed ? "Reprint BOL" : "Print BOL"}
      </Button>
      {draftNo === null && (
        <Dialog open={asked} onOpenChange={setAsked}>
          <DialogContent className="sm:max-w-lg">
            {asked && (
              <MakeBolForm
                card={card}
                cards={cards}
                tags={tags}
                today={today}
                onCancel={() => setAsked(false)}
                onMade={(no) => {
                  setAsked(false);
                  print(no);
                }}
              />
            )}
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

/**
 * The card's Ship button (Trello card 83), beside Print BOL and as wide: on a draft, it confirms that draft;
 * otherwise the cards going with it (as for Print BOL) start ticked on the new BOL.
 */
export function CardShipButton({
  card,
  cards,
}: {
  readonly card: DeliveryCard;
  readonly cards: ReadonlyArray<DeliveryCard>;
}) {
  return (
    <ShipButton
      compact
      className="min-w-0 flex-1"
      target={{
        customerCode: card.customerCode,
        orderNo: card.orderNo,
        lineNo: card.lineNo,
        salesOrderLineId: card.salesOrderLineId,
        callOffSeq: card.callOffSeq,
        tripNo: card.tripNo,
        onTrip: card.tripNo !== null && card.tripStatus === "planned" ? card.tripNo : null,
        withLines: cards
          .filter((c) => goesWith(card, c))
          .map((c) => ({ salesOrderLineId: c.salesOrderLineId, callOffSeq: c.callOffSeq })),
        draftNo: card.bolDraftNo,
      }}
    />
  );
}

/** Beside Tag and Appt (under them when there is no room): which BOL it is on, and when printed. */
export function CardBolHint({ card }: { readonly card: DeliveryCard }) {
  if (card.bolDraftNo === null) return null;
  const label = `BOL ${draftLabel(card.bolDraftNo)}`;
  return (
    <span
      className="text-muted-foreground ml-auto px-1 text-right text-[10.5px]"
      title={
        card.bolPrintedAt
          ? `Printed ${dateTime(card.bolPrintedAt)}${card.bolPrintedBy ? ` by ${card.bolPrintedBy}` : ""}`
          : undefined
      }
    >
      {card.bolPrintedAt
        ? `${label} printed ${formatDate(card.bolPrintedAt)}`
        : `${label} not printed`}
      {card.bolBlind ? " · blind" : ""}
    </span>
  );
}

/**
 * Whether `other` goes with `card`: same customer and address, on no BOL yet, and on the same
 * trip (ours or a courier's), or on the same day on no trip.
 */
const goesWith = (card: DeliveryCard, other: DeliveryCard) =>
  other.customerCode === card.customerCode &&
  other.deliveryAddressId === card.deliveryAddressId &&
  other.bolDraftNo === null &&
  other.salesOrderLineId !== card.salesOrderLineId &&
  (card.tripNo !== null
    ? other.tripNo === card.tripNo
    : card.courierTripId !== null
      ? other.courierTripId === card.courierTripId
      : card.lane === "day" &&
        other.lane === "day" &&
        other.tripNo === null &&
        other.courierTripId === null &&
        other.plannedOn === card.plannedOn);

/** The draft line for a card: its own call-off instalment, or the quantity none calls off. */
const lineFor = (c: DeliveryCard): DraftDespatchLineInput => ({
  salesOrderLineId: c.salesOrderLineId,
  quantity: c.quantity,
  palletCount: c.pallets,
  ...(c.callOffId !== null ? { callOffId: c.callOffId } : c.unscheduled ? { callOffId: null } : {}),
});

/**
 * Make the BOL (a draft note) for a card, with the other deliveries going to the same place on
 * the same trip or day ticked to go on it too, then print it.
 */
function MakeBolForm({
  card,
  cards,
  tags,
  today,
  onCancel,
  onMade,
}: {
  readonly card: DeliveryCard;
  readonly cards: ReadonlyArray<DeliveryCard>;
  readonly tags: ReadonlyArray<DeliveryTag>;
  readonly today: string;
  readonly onCancel: () => void;
  readonly onMade: (draftNo: number) => void;
}) {
  const create = useAtomSet(createDraftDespatchAtom, { mode: "promiseExit" });
  // One card per order line: a draft takes a line once.
  const others = cards
    .filter((c) => goesWith(card, c))
    .filter((c, i, all) => all.findIndex((o) => o.salesOrderLineId === c.salesOrderLineId) === i);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(
    () => new Set(others.map((c) => `${c.salesOrderLineId}-${c.callOffSeq ?? 0}`)),
  );
  const chosen = [
    card,
    ...others.filter((c) => ticked.has(`${c.salesOrderLineId}-${c.callOffSeq ?? 0}`)),
  ];
  const blindTags = new Set(tags.filter((t) => t.blind).map((t) => t.tagId));
  const canBlind = card.deliveryAddressId !== null && card.deliverToName.trim() !== "";
  // The rule every BOL starts from, on the lines ticked now; what someone ticks stays.
  const rule = startsBlind({
    tagged: chosen.some((c) => c.tagIds.some((id) => blindTags.has(id))),
    alwaysBlind: card.alwaysBlind,
    addressNamed: canBlind,
  });
  const [blindTicked, setBlindTicked] = useState<boolean | null>(null);
  const blind = blindTicked ?? rule === true;
  const blindStop = blindTicked === null && rule === "address_needs_name";
  const [saving, setSaving] = useState(false);
  // What they should weigh together, for the gross weight box until someone types in it.
  const estimate = chosen.reduce<number | null>(
    (n, c) => (n === null || c.weightLb === null ? null : n + c.weightLb),
    0,
  );
  const [typedWeight, setTypedWeight] = useState<string | null>(null);
  const weightShown = typedWeight ?? (estimate === null ? "" : String(estimate));
  const grossWeight = weightShown === "" ? null : Number(weightShown);
  const shipOn = card.plannedOn ?? today;
  const onTrip = card.tripNo !== null && card.tripStatus === "planned" ? card.tripNo : null;

  const submit = async () => {
    setSaving(true);
    const exit = await create({
      payload: {
        customerCode: card.customerCode as CustomerCode,
        ...(card.deliveryAddressId !== null ? { deliveryAddressId: card.deliveryAddressId } : {}),
        despatchDate: shipOn as IsoDate,
        ...(blindTicked === null ? {} : { blind: blindTicked }),
        ...(onTrip !== null ? { tripNo: onTrip } : {}),
        ...(grossWeight === null ? {} : { grossWeight }),
        lines: chosen.map(lineFor),
      },
      reactivityKeys: [tripsKey, despatchKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`BOL ${draftLabel(exit.value.draftNo)} made`);
      onMade(exit.value.draftNo);
    } else toast.error(describeExit(exit) ?? "Could not make the BOL");
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="flex flex-col gap-4"
    >
      <DialogHeader>
        <DialogTitle>Print BOL for order {orderText(card)}</DialogTitle>
        <DialogDescription>
          {card.customerName}
          {card.deliverToName !== card.customerName ? ` to ${card.deliverToName}` : ""}, going{" "}
          {formatDate(shipOn)}. RL One makes the BOL as a draft note to pick and load from; nothing
          ships or is invoiced until it is confirmed on Shipping.
        </DialogDescription>
      </DialogHeader>
      <fieldset className="grid gap-2">
        <legend className="mb-1.5 text-sm font-medium">On this BOL</legend>
        <BolLine card={card} checked disabled onChange={() => {}} />
        {others.map((c) => {
          const key = `${c.salesOrderLineId}-${c.callOffSeq ?? 0}`;
          return (
            <BolLine
              key={key}
              card={c}
              checked={ticked.has(key)}
              onChange={(on) =>
                setTicked((prev) => {
                  const next = new Set(prev);
                  if (on) next.add(key);
                  else next.delete(key);
                  return next;
                })
              }
            />
          );
        })}
      </fieldset>
      <div className="grid gap-2">
        <Label htmlFor="bol-gross-weight">Gross weight (lb)</Label>
        <Input
          id="bol-gross-weight"
          type="number"
          inputMode="decimal"
          className="tabular max-w-40"
          placeholder="Optional"
          min={0}
          max={MAX_SHIPMENT_MEASURE}
          step="any"
          value={weightShown}
          onChange={(e) => setTypedWeight(e.target.value)}
        />
        {estimate !== null && typedWeight === null && (
          <p className="text-muted-foreground text-xs">
            Estimated from the board. Type the real weight if you have it.
          </p>
        )}
      </div>
      <div className="flex items-center gap-2 text-sm">
        <Checkbox
          id="bol-blind"
          checked={blind}
          disabled={!canBlind}
          onCheckedChange={(v) => setBlindTicked(v === true)}
        />
        <Label htmlFor="bol-blind" className="font-normal">
          Blind (no RL Packaging)
        </Label>
        {!canBlind && !blindStop && (
          <span className="text-muted-foreground text-xs">Only to a named delivery address.</span>
        )}
      </div>
      {blindStop && (
        <p role="alert" className="text-critical-ink text-xs">
          {BLIND_TAG_NEEDS_ADDRESS}.
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving || blindStop}>
          <PrinterIcon />
          Make BOL and print
        </Button>
      </DialogFooter>
    </form>
  );
}

function BolLine({
  card,
  checked,
  disabled,
  onChange,
}: {
  readonly card: DeliveryCard;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onChange: (on: boolean) => void;
}) {
  const id = `bol-line-${card.salesOrderLineId}-${card.callOffSeq ?? 0}`;
  return (
    <div className="flex items-center gap-2 text-sm">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(v) => onChange(v === true)}
      />
      <Label htmlFor={id} className="font-normal">
        <span className="font-mono font-semibold">{orderText(card)}</span>
        <span className="text-muted-foreground">
          {" "}
          · {card.partNo} · {formatInteger(card.quantity)} · {card.pallets} plt
        </span>
      </Label>
    </div>
  );
}
