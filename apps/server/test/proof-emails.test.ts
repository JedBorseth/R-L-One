import { expect } from "@effect/vitest";
import { type CustomerCode, PROOF_EMAIL_NO_ADDRESS } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CustomerHandlers } from "../src/customers/handlers.ts";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { MAIL_FROM, type MailMessage } from "../src/mail/Mailer.ts";
import { DriverHandlers } from "../src/transport/driverHandlers.ts";
import { TransportSetupHandlers } from "../src/transport/setupHandlers.ts";
import { TripHandlers } from "../src/transport/tripHandlers.ts";
import { standInMailer } from "./office-records.ts";
import { deliveryAddress, salesOrder } from "./records.ts";
import {
  asRoles,
  insert,
  layer,
  orderEntry,
  refusedAs,
  rpc,
  testLayer,
  testUser,
  update,
} from "./support.ts";
import {
  customerAt,
  newTrip,
  newTruck,
  RECEIPT,
  shipPalletsOf,
  signedFor,
  testDate,
} from "./transport-records.ts";

/**
 * Emailing the proof of delivery (docs/transport.md, "Emailing the proof of delivery"): only to
 * customers switched on, only for our driver's deliveries, by itself only when all good, with
 * the customer's copy attached, once.
 */

const { layer: TestMailer, capturing, failing, reset } = standInMailer();

const COPY = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7]);

/**
 * A customer (switched on or not) with `count` despatches on our truck, on one trip, each going to
 * a delivery address whose contact email is `siteEmail` ("" for none).
 */
const scene = ({ on = true, siteEmail = "zz.dock@example.com", count = 1 } = {}) =>
  Effect.gen(function* () {
    const date = testDate();
    const { customerCode, specVersionId, partId } = yield* customerAt({ lat: 49.1, lng: -122.2 });
    if (on) {
      const updated = yield* rpc.updateCustomer({ code: customerCode as CustomerCode, emailProofOfDelivery: true });
      expect(updated.emailProofOfDelivery).toBe(true);
    }
    const site = { name: "ZZ Dock", contactName: "ZZ Dana", contactEmail: siteEmail };
    const deliveryAddressId = yield* deliveryAddress(customerCode, 1, site);
    const despatchNos: Array<number> = [];
    for (let i = 0; i < count; i++) {
      const order = { deliveryAddressId, createdBy: yield* orderEntry };
      const line = { partId, quantity: 10, price: 1.23 };
      const { lineId } = yield* salesOrder(customerCode, [line], order);
      const to = { customerCode, partId };
      despatchNos.push(yield* shipPalletsOf(to, lineId, date, 1, { deliveryAddressId }));
    }
    const { tripNo } = yield* newTrip(date, yield* newTruck(), despatchNos);
    return { customerCode, specVersionId, despatchNos, tripNo };
  });

/** A delivery recorded in driver mode (despatch staff covering for the driver), with a customer's copy. */
const deliver = (
  tripNo: number,
  despatchNo: number,
  more: Parameters<typeof signedFor>[1] = { customerCopy: COPY },
) =>
  rpc.recordDelivery(
    signedFor({ tripNo, despatchNo }, { capturedAt: new Date("2040-01-01T17:00:00Z"), ...more }),
  );

const emailing = (despatchNo: number) =>
  Effect.map(rpc.getDespatch({ despatchNo }), (bol) => bol.proofEmailing);

layer(
  testLayer(
    Layer.mergeAll(
      TripHandlers,
      TransportSetupHandlers,
      DespatchHandlers,
      DriverHandlers,
      CustomerHandlers,
      TestMailer,
    ),
  ),
)("proof of delivery emails", (it) => {
  it.within(reset)("emails an all-good delivery to a customer switched on, once", function* () {
    const sent = capturing();
    const s = yield* scene({ siteEmail: " zz.dock@example.com " });
    const [despatchNo] = s.despatchNos as [number];
    const once = { customerCopy: COPY, idempotencyKey: `zz-once-${despatchNo}` };
    yield* deliver(s.tripNo, despatchNo, once);
    // With an invoice, too, the customer gets their own copy, never the photo.
    const copy = yield* rpc.getProofOfDelivery({ despatchNo, forCustomer: true });
    expect(Array.from(copy.data)).toEqual(Array.from(COPY));

    expect(sent).toHaveLength(1);
    const [message] = sent as [MailMessage];
    expect(message).toMatchObject({
      to: ["zz.dock@example.com"],
      // Nobody asked for it: replies come to the mailbox the desk reads, and no copy goes out.
      replyTo: MAIL_FROM,
      subject: `Delivered: your PO PO-ZZ1 (BOL ${despatchNo})`,
    });
    expect(message.cc).toBeUndefined();
    // 17:00 UTC is the morning in Vancouver: 9 or 10, depending on whether B.C. keeps
    // standard time in 2040, which the time zone data decides, not this test.
    expect(message.text).toMatch(
      /Your order was delivered on 01\/01\/40 at (9|10):00 AM, and received by ZZ Receiver\./,
    );
    expect(message.text).toContain("- 10 x Test RSC");
    expect(message.text).toContain("RL Packaging");
    // No price, no staff name.
    expect(message.text).not.toContain("1.23");
    expect(message.text).not.toContain("ZZ Driver");
    // The customer's copy, never the receipt (which may hold the photo).
    expect(message.attachments).toEqual([
      { name: `proof-of-delivery-BOL-${despatchNo}.jpg`, contentType: "image/jpeg", content: COPY },
    ]);

    // Sent again from the phone's queue: recorded once, emailed once.
    yield* deliver(s.tripNo, despatchNo, once);
    // Recorded again (a new key) after it went: not emailed by itself again.
    yield* deliver(s.tripNo, despatchNo);
    expect(sent).toHaveLength(1);

    expect(yield* emailing(despatchNo)).toMatchObject({
      customerOn: true,
      hasCustomerCopy: true,
      recipient: "zz.dock@example.com",
      emails: [
        {
          automatic: true,
          outcome: "sent",
          recipients: ["zz.dock@example.com"],
          subject: message.subject,
        },
      ],
    });

    // Who it went to is a contact: the shop floor sees that it went.
    const floor = yield* rpc.getDespatch({ despatchNo }).pipe(asRoles(["shopfloor"]));
    expect(floor.proofEmailing.recipient).toBe("");
    expect(floor.proofEmailing.emails[0]).toMatchObject({ outcome: "sent", recipients: [] });

    // The BOL's button sends it again.
    const again = yield* rpc.emailProofOfDelivery({ despatchNo });
    expect(again.email).toMatchObject({ automatic: false, outcome: "sent" });
    expect(again.despatch.proofEmailing.emails.map((e) => e.automatic)).toEqual([true, false]);
    expect(sent).toHaveLength(2);
    // A person did: they are copied and get the replies.
    expect(sent[1]).toMatchObject({ cc: [testUser.email], replyTo: testUser.email });
  });

  it.within(reset)("emails nothing for a customer switched off", function* () {
    const sent = capturing();
    const s = yield* scene({ on: false });
    const [despatchNo] = s.despatchNos as [number];
    yield* deliver(s.tripNo, despatchNo);
    expect(sent).toHaveLength(0);
    expect(yield* emailing(despatchNo)).toMatchObject({
      customerOn: false,
      hasCustomerCopy: true,
      emails: [],
    });
    yield* rpc.emailProofOfDelivery({ despatchNo }).pipe(refusedAs("InvalidState"));
    expect(sent).toHaveLength(0);
  });

  it.within(reset)("sends a short, damaged or refused delivery only from the BOL", function* () {
    const sent = capturing();
    const s = yield* scene({ count: 3 });
    const [short, damaged, refused] = s.despatchNos as [number, number, number];
    const problem = { customerCopy: COPY, note: "ZZ one pallet short" };
    yield* deliver(s.tripNo, short, { ...problem, outcome: "short" });
    yield* deliver(s.tripNo, damaged, { ...problem, outcome: "damaged" });
    yield* deliver(s.tripNo, refused, { ...problem, outcome: "refused" });
    expect(sent).toHaveLength(0);
    expect((yield* emailing(short)).emails).toEqual([]);

    // Once the office has spoken to the customer.
    expect((yield* rpc.emailProofOfDelivery({ despatchNo: short })).email).toMatchObject({
      automatic: false,
      outcome: "sent",
      recipients: ["zz.dock@example.com"],
    });
    expect(sent).toHaveLength(1);
    // The driver's note is not in it.
    expect(sent[0]!.text).not.toContain("ZZ one pallet short");
  });

  it.within(reset)(
    "never emails a carrier's scan, or a delivery with no customer's copy",
    function* () {
      const sent = capturing();
      const s = yield* scene({ count: 2 });
      const [scanned, oldPhone] = s.despatchNos as [number, number];
      yield* rpc.uploadProofOfDelivery({
        despatchNo: scanned,
        fileName: "signed-bol.pdf",
        contentType: "application/pdf",
        data: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
      });
      expect(yield* emailing(scanned)).toMatchObject({ hasCustomerCopy: false, emails: [] });
      yield* rpc.emailProofOfDelivery({ despatchNo: scanned }).pipe(refusedAs("InvalidState"));
      // A scan goes with the invoice as it is.
      const signed = yield* rpc.getProofOfDelivery({ despatchNo: scanned, forCustomer: true });
      expect(signed.fileName).toBe("signed-bol.pdf");

      // A delivery queued on a phone before it drew a customer's copy.
      yield* deliver(s.tripNo, oldPhone, {});
      expect(yield* emailing(oldPhone)).toMatchObject({ hasCustomerCopy: false, emails: [] });
      yield* rpc.emailProofOfDelivery({ despatchNo: oldPhone }).pipe(refusedAs("InvalidState"));
      expect(sent).toHaveLength(0);
      // Staff see the receipt; nothing of it may go to the customer.
      const ours = yield* rpc.getProofOfDelivery({ despatchNo: oldPhone });
      expect(Array.from(ours.data)).toEqual(Array.from(RECEIPT));
      yield* rpc
        .getProofOfDelivery({ despatchNo: oldPhone, forCustomer: true })
        .pipe(refusedAs("NotFound"));
    },
  );

  it.within(reset)(
    "records that there was no email address, and falls back to the item's contact",
    function* () {
      const sent = capturing();
      const { customerCode, ...s } = yield* scene({ siteEmail: "", count: 2 });
      const [nobody, itemContact] = s.despatchNos as [number, number];
      yield* deliver(s.tripNo, nobody);
      expect(sent).toHaveLength(0);
      expect(yield* emailing(nobody)).toMatchObject({
        recipient: null,
        emails: [
          { automatic: true, outcome: "logged", recipients: [], detail: PROOF_EMAIL_NO_ADDRESS },
        ],
      });

      // With an email on the item's contact, it goes there.
      const buyer = { customerCode, surname: "ZZ Buyer", email: "zz.buyer@example.com" };
      const contactId = yield* insert("contacts", buyer);
      yield* update("spec_versions", { id: s.specVersionId }, { contactId });
      yield* deliver(s.tripNo, itemContact);
      expect(sent.map((m) => m.to)).toEqual([["zz.buyer@example.com"]]);

      // Whoever placed the order comes before the item's contact.
      const orderer = { customerCode, surname: "ZZ Orderer", email: "zz.orderer@example.com" };
      const ordererId = yield* insert("contacts", orderer);
      yield* update("sales_orders", { customerCode }, { contactId: ordererId });
      expect((yield* emailing(itemContact)).recipient).toBe("zz.orderer@example.com");
    },
  );

  it.within(reset)("keeps the delivery when the email does not go out", function* () {
    failing("ZZ refused");
    const s = yield* scene();
    const [despatchNo] = s.despatchNos as [number];
    const trip = yield* deliver(s.tripNo, despatchNo);
    expect(trip.stops[0]!.delivery).toMatchObject({ outcome: "delivered" });
    expect((yield* emailing(despatchNo)).emails).toMatchObject([
      { outcome: "failed", automatic: true, detail: expect.stringContaining("ZZ refused") },
    ]);
  });
});
