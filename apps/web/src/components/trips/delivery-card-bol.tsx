import {
  BLIND_TAG_NEEDS_ADDRESS,
  type CustomerCode,
  type DeliveryCard,
  type DraftDespatchLineInput,
  type IsoDate,
  MAX_SHIPMENT_MEASURE,
  startsBlind,
} from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import { PrinterIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { draftLabel } from "@/components/despatch/model";
import { ShipButton } from "@/components/despatch/ship-line-dialog";
import { DialogButtons, DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { dateTime, formatDate, formatInteger } from "@/lib/format";
import {
  currentPlace,
  rememberPlanningScroll,
  useRestorePlanningScroll,
} from "@/lib/planning-back";
import { toastRefusal } from "@/lib/toast-refusal";
import { useSave } from "@/lib/use-save";
import { createDraftDespatchAtom, despatchKey } from "@/rpc/despatch";
import { tripsKey } from "@/rpc/trips";
import { useBoard } from "./board-context";
import { cardKey, orderText } from "./delivery-board-order";

/**
 * Before goods ship, a delivery's BOL is its draft note (docs/despatch-drafts.md), to pick and load
 * from.
 */

/** Back on the board from printing a BOL: scroll where it was. */
export const useRestoreBoardScroll = useRestorePlanningScroll;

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

export function CardBolButton({ card }: { readonly card: DeliveryCard }) {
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
        <DialogFor on={asked || null} onClose={() => setAsked(false)} className="sm:max-w-lg">
          {() => (
            <MakeBolForm
              card={card}
              onCancel={() => setAsked(false)}
              onMade={(no) => {
                setAsked(false);
                print(no);
              }}
            />
          )}
        </DialogFor>
      )}
    </>
  );
}

/** On a draft, confirms it; else the cards going with this one start ticked on the new BOL. */
export function CardShipButton({ card }: { readonly card: DeliveryCard }) {
  const { cards } = useBoard();
  return (
    <ShipButton
      compact
      className="min-w-0 flex-1"
      target={{
        ...card,
        onTrip: card.tripNo !== null && card.tripStatus === "planned" ? card.tripNo : null,
        withLines: cards
          .filter((c) => goesWith(card, c))
          .map((c) => ({ salesOrderLineId: c.salesOrderLineId, callOffSeq: c.callOffSeq })),
        draftNo: card.bolDraftNo,
      }}
    />
  );
}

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

/** Same customer and address, on no BOL yet, and on the same trip, or the same day on none. */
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

const lineFor = (c: DeliveryCard): DraftDespatchLineInput => ({
  salesOrderLineId: c.salesOrderLineId,
  quantity: c.quantity,
  palletCount: c.pallets,
  ...(c.callOffId !== null ? { callOffId: c.callOffId } : c.unscheduled ? { callOffId: null } : {}),
});

/** Makes a card's BOL, those going with it ticked to go on it too, then prints it. */
function MakeBolForm({
  card,
  onCancel,
  onMade,
}: {
  readonly card: DeliveryCard;
  readonly onCancel: () => void;
  readonly onMade: (draftNo: number) => void;
}) {
  const { cards, tags, today } = useBoard();
  const create = useSave(createDraftDespatchAtom, [tripsKey, despatchKey], toastRefusal);
  // One card per order line: a draft takes a line once.
  const others = cards
    .filter((c) => goesWith(card, c))
    .filter((c, i, all) => all.findIndex((o) => o.salesOrderLineId === c.salesOrderLineId) === i);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(others.map(cardKey)));
  const chosen = [card, ...others.filter((c) => ticked.has(cardKey(c)))];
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
    const made = await create.run({
      customerCode: card.customerCode as CustomerCode,
      ...(card.deliveryAddressId !== null ? { deliveryAddressId: card.deliveryAddressId } : {}),
      despatchDate: shipOn as IsoDate,
      ...(blindTicked === null ? {} : { blind: blindTicked }),
      ...(onTrip !== null ? { tripNo: onTrip } : {}),
      ...(grossWeight === null ? {} : { grossWeight }),
      lines: chosen.map(lineFor),
    });
    if (!made) return;
    toast.success(`BOL ${draftLabel(made.value.draftNo)} made`);
    onMade(made.value.draftNo);
  };

  return (
    <form onSubmit={submits(submit)} className="flex flex-col gap-4">
      <DialogHead title={<>Print BOL for order {orderText(card)}</>}>
        {card.customerName}
        {card.deliverToName !== card.customerName ? ` to ${card.deliverToName}` : ""}, going{" "}
        {formatDate(shipOn)}. RL One makes the BOL as a draft note to pick and load from; nothing
        ships or is invoiced until it is confirmed on Shipping.
      </DialogHead>
      <fieldset className="grid gap-2">
        <legend className="mb-1.5 text-sm font-medium">On this BOL</legend>
        {[card, ...others].map((c) => {
          const key = cardKey(c);
          const id = `bol-line-${key}`;
          return (
            <div key={key} className="flex items-center gap-2 text-sm">
              <Checkbox
                id={id}
                checked={c === card || ticked.has(key)}
                disabled={c === card}
                onCheckedChange={(on) =>
                  setTicked(
                    new Set(on === true ? [...ticked, key] : [...ticked].filter((k) => k !== key)),
                  )
                }
              />
              <Label htmlFor={id} className="font-normal">
                <span className="font-mono font-semibold">{orderText(c)}</span>
                <span className="text-muted-foreground">
                  {" "}
                  · {c.partNo} · {formatInteger(c.quantity)} · {c.pallets} plt
                </span>
              </Label>
            </div>
          );
        })}
      </fieldset>
      <Labelled id="bol-gross-weight" label="Gross weight (lb)">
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
      </Labelled>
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
      <DialogButtons
        onCancel={onCancel}
        save={
          <>
            <PrinterIcon />
            Make BOL and print
          </>
        }
        disabled={create.busy || blindStop}
      />
    </form>
  );
}
