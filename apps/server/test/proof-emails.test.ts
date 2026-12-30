import { expect, layer } from "@effect/vitest";
import {
  type CustomerCode,
  CustomerRpcs,
  DespatchRpcs,
  DriverRpcs,
  type IsoDate,
  PROOF_EMAIL_NO_ADDRESS,
  TransportSetupRpcs,
  TripRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { CustomerHandlers } from "../src/customers/handlers.ts";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import {
  loggingMailer,
  MAIL_FROM,
  Mailer,
  type MailerService,
  MailFailed,
  type MailMessage,
  NOT_SET_UP,
} from "../src/mail/Mailer.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { DriverHandlers } from "../src/transport/driverHandlers.ts";
import { TransportSetupHandlers } from "../src/transport/setupHandlers.ts";
import { TripHandlers } from "../src/transport/tripHandlers.ts";
import { asRoles, fixtures, orderEntry, testLayer, testUser, zz } from "./support.ts";

/**
 * Emailing the proof of delivery (docs/transport.md, "Emailing the proof of delivery"): only to
 * customers switched on, only for our driver's deliveries, by itself only when all good, with
 * the customer's copy attached, once.
 */

// A stand-in mailer: each test sets what it does (no network).
let mailer: MailerService = loggingMailer;
const TestMailer = Layer.succeed(Mailer, {
  send: (message: MailMessage) => Effect.suspend(() => mailer.send(message)),
});

/** A mailer that takes every message and keeps it in `sent`. */
const capturing = () => {
  const sent: Array<MailMessage> = [];
  mailer = {
    send: (message) =>
      Effect.sync(() => {
        sent.push(message);
        return { outcome: "sent", sentTo: [...message.to], withheld: [], detail: "" } as const;
      }),
  };
  return sent;
};

const reset = Effect.ensuring(
  Effect.sync(() => {
    mailer = loggingMailer;
  }),
);

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

const testDate = (): IsoDate => {
  const year = 2040 + Math.floor(Math.random() * 50);
  const month = String(1 + Math.floor(Math.random() * 12)).padStart(2, "0");
  const day = String(1 + Math.floor(Math.random() * 28)).padStart(2, "0");
  return `${year}-${month}-${day}` as IsoDate;
};

const RECEIPT = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const COPY = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7]);

/**
 * A ZZ customer (switched on or not) with `count` despatches on our truck, on one trip, each
 * going to a delivery address whose contact email is `siteEmail` ("" for none).
 */
const scene = (options: { on: boolean; siteEmail: string; count?: number }) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const customers = yield* RpcTest.makeClient(CustomerRpcs);
    const despatches = yield* RpcTest.makeClient(DespatchRpcs);
    const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
    const trips = yield* RpcTest.makeClient(TripRpcs);
    const date = testDate();
    const customerCode = yield* fixtures.customer(zz("C"));
    yield* sql`
      UPDATE customers SET address_lines = ${["1 ZZ Road"]}, city = 'Testville',
                           latitude = 49.1, longitude = -122.2
      WHERE code = ${customerCode}
    `;
    if (options.on) {
      const updated = yield* customers.updateCustomer({
        code: customerCode as CustomerCode,
        emailProofOfDelivery: true,
      });
      expect(updated.emailProofOfDelivery).toBe(true);
    }
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const [site] = yield* sql`
      INSERT INTO delivery_addresses (customer_code, number, name, contact_name, contact_email)
      VALUES (${customerCode}, 1, 'ZZ Dock', 'ZZ Dana', ${options.siteEmail})
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));

    const despatchNos: Array<number> = [];
    for (let i = 0; i < (options.count ?? 1); i++) {
      const orderNo = yield* (yield* Sequences).next("sales_order");
      yield* sql`
        INSERT INTO sales_orders (order_no, customer_code, customer_po, delivery_address_id,
                                  created_by)
        VALUES (${orderNo}, ${customerCode}, 'PO-ZZ1', ${site!.id}, ${yield* orderEntry})
      `;
      const [line] = yield* sql`
        INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                       price_unit_code, cost_price, due_on)
        VALUES (${orderNo}, 1, ${partId}, 'sales_and_works', 10, 1.23, 'EAC', 0.5, '2026-12-01')
        RETURNING id
      `.pipe(Effect.flatMap(decodeIds));
      const palletId = yield* (yield* StockLedger).receive({
        type: "production_receipt",
        partId,
        quantity: 10,
        unitCost: 0.4,
        reference: "test stock",
        worksOrderNo: null,
      });
      const made = yield* despatches.createDespatch({
        customerCode,
        deliveryAddressId: site!.id,
        despatchDate: date,
        deliveryMethod: "own_truck",
        lines: [
          { salesOrderLineId: line!.id, quantity: 10, pallets: [{ palletId, quantity: 10 }] },
        ],
      });
      despatchNos.push(made.despatchNo);
    }

    const driver = yield* setup.saveDriver({ code: zz("D"), name: "ZZ Driver" });
    const truck = yield* setup.saveTruck({
      code: zz("T"),
      name: "ZZ Truck",
      floorSpots: 10,
      maxWeightLb: 5000,
      usualDriverCode: driver.code,
    });
    const trip = yield* trips.createTrip({ tripDate: date, truckCode: truck.code, despatchNos });
    return { customerCode, specVersionId, siteId: site!.id, despatchNos, tripNo: trip.tripNo };
  }).pipe(Effect.orDie);

/** A delivery recorded in driver mode (despatch staff covering for the driver). */
const deliver = (
  tripNo: number,
  despatchNo: number,
  options: {
    outcome?: "delivered" | "short" | "damaged" | "refused";
    copy?: boolean;
    key?: string;
  } = {},
) =>
  Effect.gen(function* () {
    const drive = yield* RpcTest.makeClient(DriverRpcs);
    const outcome = options.outcome ?? "delivered";
    return yield* drive.recordDelivery({
      tripNo,
      despatchNo,
      outcome,
      receiverName: "ZZ Receiver",
      note: outcome === "delivered" ? "" : "ZZ one pallet short",
      location: { lat: 49.1, lng: -122.2 },
      capturedAt: new Date("2040-01-01T17:00:00Z"),
      receipt: RECEIPT,
      ...(options.copy === false ? {} : { customerCopy: COPY }),
      idempotencyKey: options.key ?? `zz-${despatchNo}-${Math.random()}`,
    });
  });

const emailing = (despatchNo: number) =>
  Effect.gen(function* () {
    const despatches = yield* RpcTest.makeClient(DespatchRpcs);
    return (yield* despatches.getDespatch({ despatchNo })).proofEmailing;
  });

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
  it.effect("emails an all-good delivery to a customer switched on, once", () =>
    Effect.gen(function* () {
      const sent = capturing();
      const s = yield* scene({ on: true, siteEmail: " zz.dock@example.com " });
      const [despatchNo] = s.despatchNos as [number];
      const key = `zz-once-${despatchNo}`;
      yield* deliver(s.tripNo, despatchNo, { key });
      // With an invoice, too, the customer gets their own copy, never the photo.
      const copy = yield* (yield* RpcTest.makeClient(DespatchRpcs)).getProofOfDelivery({
        despatchNo,
        forCustomer: true,
      });
      expect(Array.from(copy.data)).toEqual(Array.from(COPY));

      expect(sent).toHaveLength(1);
      const [message] = sent as [MailMessage];
      expect(message.to).toEqual(["zz.dock@example.com"]);
      // Nobody asked for it: no copy, and replies come to the mailbox the desk reads.
      expect(message.cc).toBeUndefined();
      expect(message.replyTo).toBe(MAIL_FROM);
      expect(message.subject).toBe(`Delivered: your PO PO-ZZ1 (BOL ${despatchNo})`);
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
        {
          name: `proof-of-delivery-BOL-${despatchNo}.jpg`,
          contentType: "image/jpeg",
          content: COPY,
        },
      ]);

      // Sent again from the phone's queue: recorded once, emailed once.
      yield* deliver(s.tripNo, despatchNo, { key });
      // Recorded again (a new key) after it went: not emailed by itself again.
      yield* deliver(s.tripNo, despatchNo);
      expect(sent).toHaveLength(1);

      const record = yield* emailing(despatchNo);
      expect(record).toMatchObject({
        customerOn: true,
        hasCustomerCopy: true,
        recipient: "zz.dock@example.com",
      });
      expect(record.emails).toHaveLength(1);
      expect(record.emails[0]).toMatchObject({
        automatic: true,
        outcome: "sent",
        recipients: ["zz.dock@example.com"],
        subject: message.subject,
      });

      // Who it went to is a contact: the shop floor sees that it went.
      const despatches = yield* RpcTest.makeClient(DespatchRpcs);
      const floor = yield* despatches.getDespatch({ despatchNo }).pipe(asRoles(["shopfloor"]));
      expect(floor.proofEmailing.recipient).toBe("");
      expect(floor.proofEmailing.emails[0]).toMatchObject({ outcome: "sent", recipients: [] });

      // The BOL's button sends it again.
      const again = yield* despatches.emailProofOfDelivery({ despatchNo });
      expect(again.email).toMatchObject({ automatic: false, outcome: "sent" });
      expect(again.despatch.proofEmailing.emails.map((e) => e.automatic)).toEqual([true, false]);
      expect(sent).toHaveLength(2);
      // A person did: they are copied and get the replies.
      expect(sent[1]).toMatchObject({ cc: [testUser.email], replyTo: testUser.email });
    }).pipe(reset),
  );

  it.effect("emails nothing for a customer switched off", () =>
    Effect.gen(function* () {
      const sent = capturing();
      const s = yield* scene({ on: false, siteEmail: "zz.dock@example.com" });
      const [despatchNo] = s.despatchNos as [number];
      yield* deliver(s.tripNo, despatchNo);
      expect(sent).toHaveLength(0);
      expect(yield* emailing(despatchNo)).toMatchObject({
        customerOn: false,
        hasCustomerCopy: true,
        emails: [],
      });
      const despatches = yield* RpcTest.makeClient(DespatchRpcs);
      const refused = yield* despatches.emailProofOfDelivery({ despatchNo }).pipe(Effect.flip);
      expect(refused._tag).toBe("InvalidState");
      expect(sent).toHaveLength(0);
    }).pipe(reset),
  );

  it.effect("sends a short, damaged or refused delivery only from the BOL", () =>
    Effect.gen(function* () {
      const sent = capturing();
      const s = yield* scene({ on: true, siteEmail: "zz.dock@example.com", count: 3 });
      const [short, damaged, refused] = s.despatchNos as [number, number, number];
      yield* deliver(s.tripNo, short, { outcome: "short" });
      yield* deliver(s.tripNo, damaged, { outcome: "damaged" });
      yield* deliver(s.tripNo, refused, { outcome: "refused" });
      expect(sent).toHaveLength(0);
      expect((yield* emailing(short)).emails).toEqual([]);

      // Once the office has spoken to the customer.
      const despatches = yield* RpcTest.makeClient(DespatchRpcs);
      const byHand = yield* despatches.emailProofOfDelivery({ despatchNo: short });
      expect(byHand.email).toMatchObject({
        automatic: false,
        outcome: "sent",
        recipients: ["zz.dock@example.com"],
      });
      expect(sent).toHaveLength(1);
      // The driver's note is not in it.
      expect(sent[0]!.text).not.toContain("ZZ one pallet short");
    }).pipe(reset),
  );

  it.effect("never emails a carrier's scan, or a delivery with no customer's copy", () =>
    Effect.gen(function* () {
      const sent = capturing();
      const s = yield* scene({ on: true, siteEmail: "zz.dock@example.com", count: 2 });
      const [scanned, oldPhone] = s.despatchNos as [number, number];
      const despatches = yield* RpcTest.makeClient(DespatchRpcs);
      yield* despatches.uploadProofOfDelivery({
        despatchNo: scanned,
        fileName: "signed-bol.pdf",
        contentType: "application/pdf",
        data: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
      });
      expect(yield* emailing(scanned)).toMatchObject({ hasCustomerCopy: false, emails: [] });
      const scan = yield* despatches
        .emailProofOfDelivery({ despatchNo: scanned })
        .pipe(Effect.flip);
      expect(scan._tag).toBe("InvalidState");
      // A scan goes with the invoice as it is.
      const signed = yield* despatches.getProofOfDelivery({
        despatchNo: scanned,
        forCustomer: true,
      });
      expect(signed.fileName).toBe("signed-bol.pdf");

      // A delivery queued on a phone before it drew a customer's copy.
      yield* deliver(s.tripNo, oldPhone, { copy: false });
      expect(yield* emailing(oldPhone)).toMatchObject({ hasCustomerCopy: false, emails: [] });
      const old = yield* despatches
        .emailProofOfDelivery({ despatchNo: oldPhone })
        .pipe(Effect.flip);
      expect(old._tag).toBe("InvalidState");
      expect(sent).toHaveLength(0);
      // Staff see the receipt; nothing of it may go to the customer.
      const ours = yield* despatches.getProofOfDelivery({ despatchNo: oldPhone });
      expect(Array.from(ours.data)).toEqual(Array.from(RECEIPT));
      const theirs = yield* despatches
        .getProofOfDelivery({ despatchNo: oldPhone, forCustomer: true })
        .pipe(Effect.flip);
      expect(theirs._tag).toBe("NotFound");
    }).pipe(reset),
  );

  it.effect("records that there was no email address, and falls back to the item's contact", () =>
    Effect.gen(function* () {
      const sent = capturing();
      const s = yield* scene({ on: true, siteEmail: "", count: 2 });
      const [nobody, itemContact] = s.despatchNos as [number, number];
      yield* deliver(s.tripNo, nobody);
      expect(sent).toHaveLength(0);
      const record = yield* emailing(nobody);
      expect(record.recipient).toBeNull();
      expect(record.emails).toHaveLength(1);
      expect(record.emails[0]).toMatchObject({
        automatic: true,
        outcome: "logged",
        recipients: [],
        detail: PROOF_EMAIL_NO_ADDRESS,
      });

      // With an email on the item's contact, it goes there.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        WITH c AS (
          INSERT INTO contacts (customer_code, surname, email)
          VALUES (${s.customerCode}, 'ZZ Buyer', 'zz.buyer@example.com')
          RETURNING id
        )
        UPDATE spec_versions SET contact_id = (SELECT id FROM c) WHERE id = ${s.specVersionId}
      `;
      yield* deliver(s.tripNo, itemContact);
      expect(sent.map((m) => m.to)).toEqual([["zz.buyer@example.com"]]);

      // Whoever placed the order comes before the item's contact.
      yield* sql`
        WITH c AS (
          INSERT INTO contacts (customer_code, surname, email)
          VALUES (${s.customerCode}, 'ZZ Orderer', 'zz.orderer@example.com')
          RETURNING id
        )
        UPDATE sales_orders SET contact_id = (SELECT id FROM c)
        WHERE customer_code = ${s.customerCode}
      `;
      expect((yield* emailing(itemContact)).recipient).toBe("zz.orderer@example.com");
    }).pipe(reset),
  );

  it.effect("keeps the delivery when the email does not go out", () =>
    Effect.gen(function* () {
      mailer = { send: () => Effect.fail(new MailFailed({ message: "ZZ refused" })) };
      const s = yield* scene({ on: true, siteEmail: "zz.dock@example.com" });
      const [despatchNo] = s.despatchNos as [number];
      const trip = yield* deliver(s.tripNo, despatchNo);
      expect(trip.stops[0]!.delivery).toMatchObject({ outcome: "delivered" });
      const failed = (yield* emailing(despatchNo)).emails;
      expect(failed).toHaveLength(1);
      expect(failed[0]).toMatchObject({ outcome: "failed", automatic: true });
      expect(failed[0]!.detail).toContain("ZZ refused");

      // On a site without the mail keys the button says so.
      mailer = loggingMailer;
      const despatches = yield* RpcTest.makeClient(DespatchRpcs);
      const logged = yield* despatches.emailProofOfDelivery({ despatchNo });
      expect(logged.email).toMatchObject({ outcome: "logged", detail: NOT_SET_UP });
    }).pipe(reset),
  );
});
