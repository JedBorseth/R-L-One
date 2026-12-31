import { useAtomSet } from "@effect/atom-react";
import {
  DELIVERY_APPOINTMENT_NOTE_MAX,
  type DeliveryAppointment,
  type DeliveryCard,
  deliveryWindowLabel,
  deliveryWindowRange,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { ClockIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { describeExit } from "@/lib/errors";
import { endOn } from "@/lib/sentence";
import { setDeliveryCardAppointmentMutation, tripsKey } from "@/rpc/trips";

/**
 * A delivery's appointment on the delivery board (Trello card 78): a time ("Appt 10:30"), a
 * window ("8:00–12:00"), or wanted with the time not set yet; with a short note.
 */

/** "08:00" as "8:00". */
const short = (time: string) => time.replace(/^0(\d)/, "$1");

const minutesText = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

export const appointmentText = (a: DeliveryAppointment) =>
  a.from === null
    ? "Appointment (time not set)"
    : a.to === null
      ? `Appt ${short(a.from)}`
      : `Appt ${short(a.from)}–${short(a.to)}`;

/** On the card: the appointment, its note on hover. */
export function AppointmentChip({ appointment }: { readonly appointment: DeliveryAppointment }) {
  return (
    <span
      className="bg-info-soft text-info-ink inline-flex items-center gap-0.5 rounded px-1.5 text-[10px] font-semibold"
      title={appointment.note || undefined}
    >
      <ClockIcon className="size-2.5" aria-hidden />
      {appointmentText(appointment)}
      {appointment.note && <span className="font-normal">· {appointment.note}</span>}
    </span>
  );
}

const orderText = (c: DeliveryCard) =>
  `${c.orderNo}/${c.lineNo}${c.callOffSeq === null ? "" : ` #${c.callOffSeq}`}`;

/** The card's appointment button and the dialog it opens. */
export function AppointmentButton({ card }: { readonly card: DeliveryCard }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label={`Appointment: order ${orderText(card)}`}
        title="Appointment or delivery window"
        className="text-muted-foreground h-6 gap-1 px-1.5 text-[11px] has-[>svg]:px-1.5"
        onClick={() => setOpen(true)}
      >
        <ClockIcon className="size-3" />
        Appt
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          {open && <AppointmentForm card={card} onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

type Kind = "none" | "unset" | "time" | "window";

function AppointmentForm({
  card,
  onDone,
}: {
  readonly card: DeliveryCard;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(setDeliveryCardAppointmentMutation, { mode: "promiseExit" });
  const a = card.appointment;
  // The customer's usual window, as a hint and the window to start from.
  const usual = deliveryWindowRange(card.deliveryWindow);
  const [kind, setKind] = useState<Kind>(
    a === null ? "none" : a.from === null ? "unset" : a.to === null ? "time" : "window",
  );
  const [at, setAt] = useState(a?.to === null && a.from !== null ? a.from : "");
  const [from, setFrom] = useState(
    a?.to != null ? (a.from ?? "") : usual ? minutesText(usual[0]) : "",
  );
  const [to, setTo] = useState(a?.to ?? (usual ? minutesText(usual[1]) : ""));
  const [note, setNote] = useState(a?.note ?? "");
  const [saving, setSaving] = useState(false);
  const ready =
    kind === "none" ||
    kind === "unset" ||
    (kind === "time" && at !== "") ||
    (kind === "window" && from !== "" && to !== "" && to > from);

  const submit = async () => {
    const appointment =
      kind === "none"
        ? null
        : {
            from: kind === "time" ? at : kind === "window" ? from : null,
            to: kind === "window" ? to : null,
            note: note.trim(),
          };
    setSaving(true);
    const exit = await save({
      payload: {
        salesOrderLineId: card.salesOrderLineId,
        callOffSeq: card.callOffSeq,
        appointment,
      },
      reactivityKeys: [tripsKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        appointment
          ? `Order ${orderText(card)}: ${appointmentText(appointment)}`
          : `Order ${orderText(card)}: no appointment`,
      );
      onDone();
    } else toast.error(describeExit(exit) ?? "Could not save the appointment");
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) void submit();
      }}
      className="flex flex-col gap-4"
    >
      <DialogHeader>
        <DialogTitle>Appointment for order {orderText(card)}</DialogTitle>
        <DialogDescription>
          {endOn(card.customerName)} A delivery time or window the customer booked.
          {card.deliveryWindow !== "any" &&
            ` They usually take deliveries: ${deliveryWindowLabel(card.deliveryWindow)}.`}
        </DialogDescription>
      </DialogHeader>
      <RadioGroup
        value={kind}
        onValueChange={(v) => setKind(v as Kind)}
        aria-label="Appointment"
        className="gap-2.5"
      >
        <div className="flex items-center gap-2 text-sm">
          <RadioGroupItem id="appt-none" value="none" />
          <Label htmlFor="appt-none" className="font-normal">
            No appointment
          </Label>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <RadioGroupItem id="appt-unset" value="unset" />
          <Label htmlFor="appt-unset" className="font-normal">
            Appointment, time not set yet
          </Label>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <RadioGroupItem id="appt-time" value="time" />
          <Label htmlFor="appt-time" className="font-normal">
            At a time
          </Label>
          {kind === "time" && (
            <Input
              type="time"
              aria-label="Time"
              value={at}
              onChange={(e) => setAt(e.target.value)}
              className="h-8 w-32"
            />
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <RadioGroupItem id="appt-window" value="window" />
          <Label htmlFor="appt-window" className="font-normal">
            Delivery window
          </Label>
          {kind === "window" && (
            <>
              <Input
                type="time"
                aria-label="From"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="h-8 w-32"
              />
              <span aria-hidden>–</span>
              <Input
                type="time"
                aria-label="To"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                className="h-8 w-32"
              />
            </>
          )}
        </div>
      </RadioGroup>
      {kind === "window" && from !== "" && to !== "" && to <= from && (
        <p className="text-critical-ink text-xs">The window must end after it starts.</p>
      )}
      {kind !== "none" && (
        <div className="grid gap-1.5">
          <Label htmlFor="appt-note">Note</Label>
          <Input
            id="appt-note"
            value={note}
            maxLength={DELIVERY_APPOINTMENT_NOTE_MAX}
            placeholder="Dock 4, ask for Sam"
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ready || saving}>
          Save appointment
        </Button>
      </DialogFooter>
    </form>
  );
}
