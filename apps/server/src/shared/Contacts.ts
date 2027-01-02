import {
  CurrentUser,
  type DeliveryAppointment,
  type OrderInstructions,
  PrintedAddress,
  type StaffUser,
  type StopDelivery,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";

/** An answer as the person asking may see it, `blank` taking out what they may not (docs/auth.md). */
export const shownBy =
  <A>(blank: (user: StaffUser, answer: A) => A) =>
  <E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const answer = yield* effect;
      return blank(yield* CurrentUser, answer);
    });

/** `shownBy` for a list. */
export const eachShownBy = <A>(blank: (user: StaffUser, answer: A) => A) =>
  shownBy((user, answers: ReadonlyArray<A>) => answers.map((answer) => blank(user, answer)));

/**
 * Customer contact details as `user` may see them. Staff without `contacts.view` (the shop
 * floor) see a customer's name and code but not its street addresses, phone numbers, emails,
 * contact people, payment terms or credit standing (docs/auth.md). Each area's handlers use
 * these to blank them, as they blank prices.
 */
export const seesContacts = (user: StaffUser): boolean => user.can("contacts.view");

/** What `effect` answers, through `hide` for staff without `contacts.view`. */
export const withContacts =
  <A>(hide: (value: A) => A) =>
  <E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R | CurrentUser> =>
    CurrentUser.use((user) => (seesContacts(user) ? effect : Effect.map(effect, hide)));

/** The address with only its name left: the name is what a pallet label prints. */
export const nameOnly = (address: PrintedAddress): PrintedAddress =>
  new PrintedAddress({
    name: address.name,
    lines: [],
    city: "",
    region: "",
    postcode: "",
    country: "",
    phone: "",
  });

export const CONTACT_HIDDEN = "[contact hidden]";

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
/** North American numbers however they are punctuated, with or without the leading 1. */
const PHONE = /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}\b/g;

/**
 * Free text (instructions, notes) with any email address or phone number in it replaced.
 * The rest stays: "no deliveries after 3pm" is the floor's business too.
 */
export const withoutContacts = (text: string): string =>
  text.replace(EMAIL, CONTACT_HIDDEN).replace(PHONE, CONTACT_HIDDEN);

/** `withoutContacts`, over each order's special instructions. */
export const instructionsWithoutContacts = (
  instructions: ReadonlyArray<OrderInstructions>,
): ReadonlyArray<OrderInstructions> =>
  instructions.map((i) => ({ ...i, text: withoutContacts(i.text) }));

/** An appointment with no phone number or email in its note. */
export const appointmentWithoutContacts = (
  appointment: DeliveryAppointment | null,
): DeliveryAppointment | null =>
  appointment && { ...appointment, note: withoutContacts(appointment.note) };

/** A delivery record without who signed for it or where. */
export const deliveryWithoutContacts = <D extends StopDelivery>(delivery: D): D => ({
  ...delivery,
  receiverName: "",
  location: null,
  note: withoutContacts(delivery.note),
});
