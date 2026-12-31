import * as Schema from "effect/Schema";
import { type DeliveryWindow, deliveryWindowLabel, deliveryWindowRange } from "./Delivery.ts";
import { TimeOfDay } from "./Transport.ts";

/**
 * What the delivery board says of a delivery (its appointment and tags), and the one rule that
 * carries it onto the BOL, the printed trip and driver mode (docs/transport.md, "From the board
 * to the driver"). Every way a BOL is made goes through `deliveryPlanOf` and `startsBlind`.
 */

/**
 * A delivery's appointment: at a time (`from` alone), in a window (`from` to `to`), or wanted
 * with the time not set yet (neither); with a short note ("dock 4").
 */
export const DeliveryAppointment = Schema.Struct({
  from: Schema.NullOr(TimeOfDay),
  to: Schema.NullOr(TimeOfDay),
  note: Schema.String,
});
export type DeliveryAppointment = typeof DeliveryAppointment.Type;

/** The part of the day a tag can stand for: Morning, Afternoon. */
export const TagWindow = Schema.Literals(["am", "pm"]);
export type TagWindow = typeof TagWindow.Type;

/** What the board says of one delivery: an order line, or one call-off instalment of it. */
export const BoardMarks = Schema.Struct({
  appointment: Schema.NullOr(DeliveryAppointment),
  tags: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      blind: Schema.Boolean,
      deliveryWindow: Schema.NullOr(TagWindow),
    }),
  ),
});
export type BoardMarks = typeof BoardMarks.Type;

/** When the goods are to arrive and how, for one BOL or one planned line. */
export interface DeliveryPlan {
  readonly deliveryWindow: DeliveryWindow;
  readonly appointment: DeliveryAppointment | null;
  /** The tags' names, for the driver; one that only says Morning or Afternoon is the window. */
  readonly tags: ReadonlyArray<string>;
  /** One of the deliveries is tagged to ship blind. */
  readonly blind: boolean;
}

const within = (inner: string, outer: string) => {
  const [a, b] = [deliveryWindowRange(inner), deliveryWindowRange(outer)];
  return a !== null && b !== null && a[0] >= b[0] && a[1] <= b[1];
};

/**
 * The plan for deliveries going together, from what the board says of each: an appointment's
 * window, else the part of the day a tag stands for, else the customer's own `usual` window
 * (kept when it already falls inside the tag's). With several appointments the earliest counts,
 * with every note.
 */
export const deliveryPlanOf = (
  usual: DeliveryWindow,
  marks: ReadonlyArray<BoardMarks>,
): DeliveryPlan => {
  const appointments = marks
    .flatMap((m) => (m.appointment === null ? [] : [m.appointment]))
    .sort((a, b) => (a.from ?? "99").localeCompare(b.from ?? "99"));
  const first = appointments[0];
  const tags = marks.flatMap((m) => m.tags);
  const tagged = tags.find((t) => t.deliveryWindow !== null)?.deliveryWindow ?? null;
  return {
    deliveryWindow:
      first?.from && first.to
        ? `${first.from}-${first.to}`
        : tagged !== null && !within(usual, tagged)
          ? tagged
          : usual,
    appointment: first
      ? {
          from: first.from,
          to: first.to,
          note: [...new Set(appointments.map((a) => a.note.trim()).filter(Boolean))].join("; "),
        }
      : null,
    tags: [...new Set(tags.filter((t) => t.deliveryWindow === null).map((t) => t.name))],
    blind: tags.some((t) => t.blind),
  };
};

/**
 * Whether a BOL starts blind: a delivery on it is tagged to ship blind, or its address always
 * ships blind. A blind BOL names only the consignee, so it needs a delivery address with a name:
 * `address_needs_name` is a delivery tagged blind that has none, which must not go out under our
 * name unnoticed.
 */
export const startsBlind = (input: {
  readonly tagged: boolean;
  readonly alwaysBlind: boolean;
  readonly addressNamed: boolean;
}): boolean | "address_needs_name" =>
  input.tagged
    ? input.addressNamed || "address_needs_name"
    : input.alwaysBlind && input.addressNamed;

/** What to say when a delivery tagged blind has no named address to go to. */
export const BLIND_TAG_NEEDS_ADDRESS =
  "This delivery is tagged to ship blind, but its delivery address has no name, so the BOL would show our name. Name the address on the customer, or take the tag off on the delivery board";

/** "8:00–10:00", "10:30" or "" for one with no time yet. */
export const appointmentTime = (a: DeliveryAppointment): string => {
  const short = (time: string) => time.replace(/^0(\d)/, "$1");
  return a.from === null ? "" : a.to === null ? short(a.from) : `${short(a.from)}–${short(a.to)}`;
};

/**
 * When a delivery is to arrive, in words for the driver and the BOL: "Appointment 8:00–10:00 ·
 * dock 4", "Morning"; null for any time.
 */
export const deliveryTimeText = (plan: {
  readonly deliveryWindow: string;
  readonly appointment?: DeliveryAppointment | null | undefined;
}): string | null => {
  const window = plan.deliveryWindow === "any" ? [] : [deliveryWindowLabel(plan.deliveryWindow)];
  const a = plan.appointment;
  if (!a) return window[0] ?? null;
  const time = appointmentTime(a);
  return [
    ...(time ? [`Appointment ${time}`] : ["Appointment, time not set", ...window]),
    ...(a.note ? [a.note] : []),
  ].join(" · ");
};

/** `deliveryWindowRange` with an appointment at one time as a window with no width. */
export const deliveryTimeRange = (plan: {
  readonly deliveryWindow: string;
  readonly appointment?: DeliveryAppointment | null | undefined;
}): readonly [number, number] | null => {
  const a = plan.appointment;
  if (a?.from && !a.to) {
    const at = Number(a.from.slice(0, 2)) * 60 + Number(a.from.slice(3));
    return [at, at];
  }
  return deliveryWindowRange(plan.deliveryWindow);
};
