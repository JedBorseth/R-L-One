import { expect, layer } from "@effect/vitest";
import { RlOneRpcs, type Role, staffUserWithRoles } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import {
  as,
  asRoles,
  fixtures,
  orderEntry,
  rolledBack,
  testLayer,
  testUser,
  zz,
} from "./support.ts";

/**
 * Deliveries recorded from the office, what is counted at the door, deliveries with a problem
 * and pickups that are ready (docs/transport.md).
 */

const makeClient = RpcTest.makeClient(RlOneRpcs);
type Client = Effect.Success<typeof makeClient>;

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

const staff = (name: string, roles: ReadonlyArray<Role> = ["sales"]) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = `zz-${zz("P").toLowerCase()}`;
    const email = `${id}@rlpackaging.ca`;
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified) VALUES (${id}, ${name}, ${email}, true)
    `;
    for (const role of roles)
      yield* sql`INSERT INTO staff_roles (user_id, role) VALUES (${id}, ${role})`;
    return staffUserWithRoles({ id, email, name }, roles);
  }).pipe(Effect.orDie);

/** A BOL of two lines, 10 and 20, on an order `enteredBy` put in; its invoice is pending. */
const shipped = (
  client: Client,
  deliveryMethod: "own_truck" | "carrier" | "pickup",
  enteredBy?: string,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 13 });
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, created_by)
      VALUES (${orderNo}, ${customerCode}, ${enteredBy ?? (yield* orderEntry)})
    `;
    const lines = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_only', 10, 2, '2026-12-01'),
             (${orderNo}, 2, ${partId}, 'sales_only', 20, 2, '2026-12-01')
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity: 30,
      unitCost: 1,
      reference: "ZZ test stock",
    });
    const bol = yield* client.createDespatch({
      customerCode,
      deliveryMethod,
      lines: [
        { salesOrderLineId: lines[0]!.id, quantity: 10 },
        { salesOrderLineId: lines[1]!.id, quantity: 20 },
      ],
    });
    return { bol, no: bol.despatchNo, customerCode, orderNo, invoiceNo: bol.invoiceNo! };
  }).pipe(Effect.orDie);

const recorded = (no: number) => ({
  despatchNo: no,
  outcome: "delivered" as const,
  receiverName: "ZZ Receiver",
  note: "",
  capturedAt: new Date(),
  idempotencyKey: `zz-office-${no}`,
});

/**
 * What someone's bell says of record `key`, oldest first. Of that record only: other test files
 * running at the same time tell everyone in Sales or Accounts of requests and returns of theirs.
 */
const bell = (client: Client, user: ReturnType<typeof staffUserWithRoles>, key: number) =>
  client.listNotifications({}).pipe(
    as(user),
    Effect.map((page) =>
      page.notifications
        .filter((n) => n.recordKey === String(key))
        .map((n) => `${n.kind}: ${n.excerpt}`)
        .reverse(),
    ),
  );

/** Whether BOL `no` is on the list of deliveries to deal with. */
const listed = (client: Client, customerCode: string) =>
  client
    .pageDespatches({ customerCode: customerCode as never, openProblem: true })
    .pipe(Effect.map((page) => page.rows.map((row) => row.despatchNo)));

layer(testLayer(RpcHandlers), { timeout: 60_000 })("deliveries from the office", (it) => {
  it.effect("records a pickup with its signature, once, and refuses what a trip records", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { no } = yield* shipped(client, "pickup");
      const receipt = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);
      const record = { ...recorded(no), receipt };

      const later = yield* client
        .recordDeliveryWithoutTrip({ ...record, capturedAt: new Date(Date.now() + 3_600_000) })
        .pipe(Effect.flip);
      expect(later._tag).toBe("ValidationFailed");
      const unsigned = yield* client
        .recordDeliveryWithoutTrip({ ...record, receiverName: " " })
        .pipe(Effect.flip);
      expect(unsigned._tag).toBe("ValidationFailed");
      const seller = yield* client
        .recordDeliveryWithoutTrip(record)
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(seller._tag).toBe("Forbidden");

      yield* client.recordDeliveryWithoutTrip(record);
      yield* client.recordDeliveryWithoutTrip(record);
      const bol = yield* client.getDespatch({ despatchNo: no });
      expect(bol).toMatchObject({
        delivery: { outcome: "delivered", receiverName: "ZZ Receiver", tripNo: null },
        pastDeliveries: [],
        deliveryProblem: null,
        // Only a delivery our driver confirmed is ever emailed.
        proofEmailing: { hasCustomerCopy: false, emails: [] },
      });
      expect([...(yield* client.getProofOfDelivery({ despatchNo: no })).data]).toEqual([
        ...receipt,
      ]);
      const twice = yield* client
        .recordDeliveryWithoutTrip({ ...record, idempotencyKey: `zz-again-${no}` })
        .pipe(Effect.flip);
      expect(twice._tag).toBe("InvalidState");

      const ours = yield* shipped(client, "own_truck");
      const byTruck = yield* client.recordDeliveryWithoutTrip(recorded(ours.no)).pipe(Effect.flip);
      expect(byTruck._tag).toBe("InvalidState");
    }),
  );

  it.effect("counts what arrived of each line, and only on a short delivery", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { no, bol } = yield* shipped(client, "carrier");
      const other = yield* shipped(client, "carrier");
      const [ten, twenty] = bol.lines;
      const short = { ...recorded(no), outcome: "short" as const, note: "ZZ two short" };
      const refused = (payload: Parameters<Client["recordDeliveryWithoutTrip"]>[0]) =>
        client.recordDeliveryWithoutTrip(payload).pipe(
          Effect.flip,
          Effect.map((e) => e._tag),
        );
      const line = (despatchLineId: number, delivered: number) => ({ despatchLineId, delivered });
      expect(
        yield* refused({ ...recorded(no), shortLines: [line(ten!.id, 8)] }),
        "all good, yet a line is short",
      ).toBe("ValidationFailed");
      expect(yield* refused({ ...short, shortLines: [line(ten!.id, 10)] })).toBe(
        "ValidationFailed",
      );
      expect(yield* refused({ ...short, shortLines: [line(other.bol.lines[0]!.id, 1)] })).toBe(
        "ValidationFailed",
      );

      yield* client.recordDeliveryWithoutTrip({
        ...short,
        shortLines: [line(twenty!.id, 0), line(ten!.id, 8)],
      });
      const lines = [line(ten!.id, 8), line(twenty!.id, 0)];
      const get = client.getDespatch({ despatchNo: no });
      expect((yield* get).delivery!.shortLines).toEqual(lines);

      // A wording fixed keeps the counts; an outcome that is no longer short drops them.
      const change = { despatchNo: no, receiverName: "ZZ Receiver" };
      yield* client.changeDelivery({ ...change, outcome: "short", note: "ZZ counted" });
      expect((yield* get).delivery).toMatchObject({ note: "ZZ counted", shortLines: lines });
      yield* client.changeDelivery({ ...change, outcome: "damaged", note: "ZZ wet" });
      const damaged = yield* get;
      expect(damaged.delivery!.shortLines).toEqual([]);
      expect(damaged.pastDeliveries.map((p) => p.shortLines)).toEqual([lines, lines]);
    }),
  );

  it.effect("puts empty pallets collected into stock, and follows a change to the count", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { no } = yield* shipped(client, "carrier");
      const { code } = yield* client.upsertPalletSize({
        code: zz("E"),
        description: zz("E"),
        stocked: true,
      });
      const loose = yield* fixtures.referenceCode("pallet_type", zz("L"), {});
      const onHand = client
        .listPalletSizes({})
        .pipe(Effect.map((sizes) => sizes.find((s) => s.code === code)!.onHand));

      const unknown = yield* client
        .recordDeliveryWithoutTrip({
          ...recorded(no),
          emptyPallets: [{ code: "ZZ no such size", quantity: 1 }],
        })
        .pipe(Effect.flip);
      expect(unknown._tag).toBe("ValidationFailed");
      yield* client.recordDeliveryWithoutTrip({
        ...recorded(no),
        // A size RL doesn't stock is written down and moves nothing.
        emptyPallets: [
          { code, quantity: 6 },
          { code: loose, quantity: 2 },
        ],
      });
      expect(yield* onHand).toBe(6);
      const [movement] = yield* client.emptyPalletHistory({ code });
      expect(movement).toMatchObject({ reference: `Collected on BOL ${no}` });

      const change = { despatchNo: no, receiverName: "ZZ Receiver", note: "ZZ" };
      // Said nothing about pallets: they stay.
      yield* client.changeDelivery({ ...change, outcome: "damaged" });
      expect(yield* onHand).toBe(6);
      yield* client.changeDelivery({
        ...change,
        outcome: "damaged",
        emptyPallets: [{ code, quantity: 4 }],
      });
      expect(yield* onHand).toBe(4);
      // It never arrived, so nobody handed any back.
      yield* client.changeDelivery({ ...change, outcome: "not_delivered" });
      expect(yield* onHand).toBe(0);
    }),
  );

  it.effect(
    "keeps a delivery with a problem open, on its invoice too, until it is dealt with",
    () =>
      Effect.gen(function* () {
        const client = yield* makeClient;
        const today = new Date().toISOString().slice(0, 10) as never;
        const made = yield* shipped(client, "carrier");
        const { no, customerCode, invoiceNo } = made;
        const invoice = client.getInvoice({ invoiceNo });
        expect((yield* invoice).deliveryProblem).toBeNull();
        const early = yield* client
          .resolveDeliveryProblem({ despatchNo: no, note: "ZZ" })
          .pipe(Effect.flip);
        expect(early._tag).toBe("InvalidState");

        yield* client.recordDeliveryWithoutTrip({
          ...recorded(no),
          outcome: "damaged",
          note: "ZZ corner crushed",
        });
        const problem = { despatchNo: no, outcome: "damaged", note: "ZZ corner crushed" };
        expect(yield* listed(client, customerCode)).toEqual([no]);
        expect((yield* invoice).deliveryProblem).toEqual(problem);
        expect(
          (yield* client.workQueues({ asOf: today })).deliveriesWithProblem,
        ).toBeGreaterThanOrEqual(1);
        // It warns; it does not stop the invoice, and an issued one still says so.
        const [issued] = yield* client.issueInvoices({ invoiceNos: [invoiceNo] });
        expect(issued).toMatchObject({ status: "issued", deliveryProblem: problem });

        const refused = yield* client
          .resolveDeliveryProblem({ despatchNo: no, note: "ZZ" })
          .pipe(asRoles(["estimating"]), Effect.flip);
        expect(refused._tag).toBe("Forbidden");
        const closed = yield* client.resolveDeliveryProblem({
          despatchNo: no,
          note: "ZZ customer keeps them",
        });
        expect(closed.deliveryProblem).toMatchObject({
          handled: "no_action",
          resolution: { note: "ZZ customer keeps them", by: testUser.name },
        });
        expect(yield* listed(client, customerCode)).toEqual([]);
        expect((yield* invoice).deliveryProblem).toBeNull();

        // Another outcome is another problem: what was decided about the old one is void.
        yield* client.changeDelivery({
          despatchNo: no,
          outcome: "refused",
          receiverName: "ZZ Receiver",
          note: "ZZ sent back",
        });
        expect(yield* listed(client, customerCode)).toEqual([no]);

        const { returnNo } = yield* client.recordCustomerReturn({
          despatchNo: no,
          reason: "damaged",
          lines: [{ despatchLineId: made.bol.lines[0]!.id, quantity: 5, disposition: "scrap" }],
        });
        // The goods are back but the customer still pays for them: it stays open, and only
        // crediting the return, or saying it needs no credit, closes it.
        const problemNow = client
          .getDespatch({ despatchNo: no })
          .pipe(Effect.map((d) => d.deliveryProblem));
        expect(yield* listed(client, customerCode)).toEqual([no]);
        expect(yield* problemNow).toMatchObject({ handled: null, returnsToCredit: [returnNo] });
        expect((yield* invoice).returnsToCredit).toEqual([
          { returnNo, despatchNo: no, billedAgain: false },
        ]);
        const tooSoon = yield* client
          .resolveDeliveryProblem({ despatchNo: no, note: "ZZ" })
          .pipe(Effect.flip);
        expect(tooSoon._tag).toBe("InvalidState");
        const settle = (reason: string | null) =>
          client.setCustomerReturnNoCredit({ returnNo, reason });
        expect((yield* settle(" ").pipe(Effect.flip))._tag).toBe("ValidationFailed");
        expect((yield* settle("ZZ").pipe(asRoles(["purchasing"]), Effect.flip))._tag).toBe(
          "Forbidden",
        );
        expect((yield* settle("ZZ pays for them")).noCredit).toMatchObject({
          reason: "ZZ pays for them",
          by: testUser.name,
        });
        expect(yield* listed(client, customerCode)).toEqual([]);
        expect((yield* problemNow)?.handled).toBe("return");
        expect((yield* invoice).returnsToCredit).toEqual([]);
        yield* settle(null);
        expect(yield* listed(client, customerCode)).toEqual([no]);

        // The return was a mistake, so nothing is left to credit and the problem waits.
        yield* client.cancelCustomerReturn({ returnNo, reason: "ZZ wrong BOL" });
        expect(yield* listed(client, customerCode)).toEqual([no]);
        expect((yield* problemNow)?.returnsToCredit).toEqual([]);
      }),
  );

  it.effect("warns on the second invoice when returned goods ship again before a credit", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const accounts = yield* staff("ZZ Accounts", ["accounts"]);
      const { bol, no, customerCode, invoiceNo } = yield* shipped(client, "carrier");
      yield* client.issueInvoices({ invoiceNos: [invoiceNo] });
      const line = bol.lines[0]!;
      const { returnNo } = yield* client.recordCustomerReturn({
        despatchNo: no,
        reason: "wrong_item",
        notes: "ZZ call 604-555-0199",
        reopenLines: true,
        lines: [{ despatchLineId: line.id, quantity: 10, disposition: "restock" }],
      });
      expect(yield* bell(client, accounts, returnNo)).toEqual([
        `problem: Goods returned, not credited yet: 10 of ${line.partNo} (ZZ call [contact hidden])`,
      ]);
      const again = yield* client.createDespatch({
        customerCode,
        deliveryMethod: "carrier",
        lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 10 }],
      });
      const warned = (no: number) =>
        client.getInvoice({ invoiceNo: no }).pipe(Effect.map((i) => i.returnsToCredit));
      expect(yield* warned(again.invoiceNo!)).toEqual([
        { returnNo, despatchNo: no, billedAgain: true },
      ]);
      const waiting = client
        .listCustomerReturns({ customerCode, credited: false })
        .pipe(Effect.map((rows) => rows.map((r) => r.returnNo)));
      expect(yield* waiting).toEqual([returnNo]);
      yield* client.creditCustomerReturn({ returnNo });
      expect(yield* warned(again.invoiceNo!)).toEqual([]);
      expect(yield* warned(invoiceNo)).toEqual([]);
      expect(yield* waiting).toEqual([]);
    }),
  );

  it.effect("counts a credit raised since the delivery, not one from before it", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { no, customerCode, invoiceNo } = yield* shipped(client, "carrier");
      yield* client.issueInvoices({ invoiceNos: [invoiceNo] });
      const invoice = yield* client.getInvoice({ invoiceNo });
      const credit = client.createCreditNote({
        invoiceNo,
        narrative: "ZZ",
        goodsBack: "not_returned",
        lines: [{ invoiceLineId: invoice.lines[0]!.id, quantity: 1 }],
      });
      // A pricing credit from before the goods arrived.
      yield* credit;
      yield* client.recordDeliveryWithoutTrip({
        ...recorded(no),
        outcome: "short",
        note: "ZZ one short",
      });
      expect(yield* listed(client, customerCode)).toEqual([no]);
      yield* credit;
      expect(yield* listed(client, customerCode)).toEqual([]);
    }),
  );

  it.effect("a carrier's load that came back is a problem; one of our own waits for a trip", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const { no, customerCode } = yield* shipped(client, "carrier");
      yield* client.recordDeliveryWithoutTrip({
        ...recorded(no),
        outcome: "not_delivered",
        receiverName: "",
        note: "ZZ customer closed",
      });
      expect(yield* listed(client, customerCode)).toEqual([no]);
      yield* client.setDespatchDelivery({ despatchNo: no, deliveryMethod: "own_truck" });
      expect(yield* listed(client, customerCode)).toEqual([]);
      yield* client.setDespatchDelivery({ despatchNo: no, deliveryMethod: "carrier" });
      // Tried again, and it arrived.
      yield* client.recordDeliveryWithoutTrip({
        ...recorded(no),
        idempotencyKey: `zz-second-${no}`,
      });
      expect(yield* listed(client, customerCode)).toEqual([]);
    }),
  );

  it.effect("tells the rep and whoever entered the order of a problem, each once", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* makeClient;
      const rep = yield* staff("ZZ Rep");
      const desk = yield* staff("ZZ Desk");
      const watcher = yield* staff("ZZ Watcher");
      const bystander = yield* staff("ZZ Bystander");
      const { no, customerCode, orderNo } = yield* shipped(client, "carrier", desk.id);
      const repCode = yield* fixtures.referenceCode("rep", zz("R"), {});
      yield* sql`UPDATE customers SET rep_code = ${repCode} WHERE code = ${customerCode}`;
      yield* client.setStaffPreferences({
        userId: rep.id,
        defaultLocationCode: null,
        printImmediately: false,
        accessHours: null,
        repCode,
      });
      yield* client
        .setRecordWatch({ kind: "salesOrder", key: String(orderNo), watching: true })
        .pipe(as(watcher));

      yield* client.recordDeliveryWithoutTrip({
        ...recorded(no),
        outcome: "short",
        note: "ZZ call 604-555-0199",
      });
      // Lock screens show it, so a phone number in the note is left out.
      const told = ["problem: Short: ZZ call [contact hidden]"];
      expect(yield* bell(client, rep, no)).toEqual(told);
      expect(yield* bell(client, desk, no)).toEqual(told);
      expect(yield* bell(client, watcher, orderNo)).toEqual([`change: Delivered short: BOL ${no}`]);
      expect(yield* bell(client, bystander, no)).toEqual([]);

      // With nobody to tell, the whole order desk is: rolled back, so that the tests running
      // beside this one don't hear of it.
      const heard = yield* rolledBack(
        Effect.gen(function* () {
          const nobodys = yield* shipped(client, "carrier");
          yield* sql`UPDATE sales_orders SET created_by = NULL WHERE order_no = ${nobodys.orderNo}`;
          yield* client.recordDeliveryWithoutTrip({
            ...recorded(nobodys.no),
            outcome: "refused",
            note: "ZZ wrong boxes",
          });
          return yield* bell(client, bystander, nobodys.no);
        }),
      );
      expect(heard).toEqual(["problem: Refused: ZZ wrong boxes"]);
    }),
  );

  it.effect("says a pickup is ready, once, and only a pickup still waiting", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const desk = yield* staff("ZZ Desk");
      const { no } = yield* shipped(client, "pickup", desk.id);
      const ready = { despatchNo: no, ready: true };
      const marked = yield* client.setReadyForPickup(ready);
      expect(marked).toMatchObject({ readyForPickupBy: testUser.name });
      expect(marked.readyForPickupAt).not.toBeNull();
      yield* client.setReadyForPickup(ready);
      expect(yield* bell(client, desk, no)).toEqual([
        "change: Ready for pickup: tell the customer",
      ]);

      expect(
        (yield* client.setReadyForPickup({ despatchNo: no, ready: false })).readyForPickupAt,
      ).toBeNull();
      yield* client.recordDeliveryWithoutTrip(recorded(no));
      expect((yield* client.setReadyForPickup(ready).pipe(Effect.flip))._tag).toBe("InvalidState");
      const carried = yield* shipped(client, "carrier");
      expect(
        (yield* client.setReadyForPickup({ despatchNo: carried.no, ready: true }).pipe(Effect.flip))
          ._tag,
      ).toBe("InvalidState");
    }),
  );
});
