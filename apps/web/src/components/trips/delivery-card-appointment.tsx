import {
  DELIVERY_APPOINTMENT_NOTE_MAX,
  type DeliveryAppointment,
  type DeliveryCard,
  deliveryWindowLabel,
  deliveryWindowRange,
} from "@rl-one/domain";
import { ClockIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Input } from "@/components/ui/input";
import { RadioGroup } from "@/components/ui/radio-group";
import { endOn } from "@/lib/sentence";
import { toastRefusal } from "@/lib/toast-refusal";
import { useSave } from "@/lib/use-save";
import { setDeliveryCardAppointmentMutation, tripsKey } from "@/rpc/trips";
import { CardAction, RadioRow } from "./board-parts";
import { orderText } from "./delivery-board-order";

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

/** The card's appointment button and the dialog it opens. */
export function AppointmentButton({ card }: { readonly card: DeliveryCard }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <CardAction
        aria-label={`Appointment: order ${orderText(card)}`}
        title="Appointment or delivery window"
        onClick={() => setOpen(true)}
      >
        <ClockIcon className="size-3" />
        Appt
      </CardAction>
      <DialogFor on={open || null} onClose={() => setOpen(false)} className="sm:max-w-md">
        {() => <AppointmentForm card={card} onDone={() => setOpen(false)} />}
      </DialogFor>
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
  const save = useSave(setDeliveryCardAppointmentMutation, [tripsKey], toastRefusal);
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
  const ready =
    kind === "none" ||
    kind === "unset" ||
    (kind === "time" && at !== "") ||
    (kind === "window" && from !== "" && to !== "" && to > from);

  const submit = async () => {
    if (!ready) return;
    const appointment =
      kind === "none"
        ? null
        : {
            from: kind === "time" ? at : kind === "window" ? from : null,
            to: kind === "window" ? to : null,
            note: note.trim(),
          };
    const { salesOrderLineId, callOffSeq } = card;
    if (!(await save.run({ salesOrderLineId, callOffSeq, appointment }))) return;
    toast.success(
      `Order ${orderText(card)}: ${appointment ? appointmentText(appointment) : "no appointment"}`,
    );
    onDone();
  };

  return (
    <form onSubmit={submits(submit)} className="flex flex-col gap-4">
      <DialogHead title={<>Appointment for order {orderText(card)}</>}>
        {endOn(card.customerName)} A delivery time or window the customer booked.
        {card.deliveryWindow !== "any" &&
          ` They usually take deliveries: ${deliveryWindowLabel(card.deliveryWindow)}.`}
      </DialogHead>
      <RadioGroup
        value={kind}
        onValueChange={(v) => setKind(v as Kind)}
        aria-label="Appointment"
        className="gap-2.5"
      >
        <RadioRow id="appt-none" value="none" label="No appointment" />
        <RadioRow id="appt-unset" value="unset" label="Appointment, time not set yet" />
        <RadioRow id="appt-time" value="time" label="At a time">
          {kind === "time" && <TimeInput label="Time" value={at} onChange={setAt} />}
        </RadioRow>
        <RadioRow id="appt-window" value="window" label="Delivery window">
          {kind === "window" && (
            <>
              <TimeInput label="From" value={from} onChange={setFrom} />
              <span aria-hidden>–</span>
              <TimeInput label="To" value={to} onChange={setTo} />
            </>
          )}
        </RadioRow>
      </RadioGroup>
      {kind === "window" && from !== "" && to !== "" && to <= from && (
        <p className="text-critical-ink text-xs">The window must end after it starts.</p>
      )}
      {kind !== "none" && (
        <Labelled tight id="appt-note" label="Note">
          <Input
            id="appt-note"
            value={note}
            maxLength={DELIVERY_APPOINTMENT_NOTE_MAX}
            placeholder="Dock 4, ask for Sam"
            onChange={(e) => setNote(e.target.value)}
          />
        </Labelled>
      )}
      <DialogButtons onCancel={onDone} save="Save appointment" disabled={!ready || save.busy} />
    </form>
  );
}

function TimeInput({
  label,
  value,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  return (
    <Input
      type="time"
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-8 w-32"
    />
  );
}
