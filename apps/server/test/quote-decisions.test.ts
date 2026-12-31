import { expect, layer } from "@effect/vitest";
import {
  type CustomerCode,
  RlOneRpcs,
  type Role,
  type SaveQuoteSetInput,
  staffUserWithRoles,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { SupplierRequestNotices } from "../src/purchasing/SupplierRequestNotices.ts";
import { as, asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

/** Quotes won before there is an item, approved price by price, in parts, and their terms. */

const rpc = RpcTest.makeClient(RlOneRpcs);

const staff = (name: string, roles: ReadonlyArray<Role>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = `zz-${zz("U").toLowerCase()}`;
    const email = `${id}@rlpackaging.ca`;
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified) VALUES (${id}, ${name}, ${email}, true)
    `;
    for (const role of roles) {
      yield* sql`INSERT INTO staff_roles (user_id, role) VALUES (${id}, ${role})`;
    }
    return staffUserWithRoles({ id, email, name }, roles);
  }).pipe(Effect.orDie);

const approval = (required: "all" | "off", approvers: ReadonlyArray<string> = []) => ({
  approval: { required, approvers, autoApproveUnder: 0, minMarginPct: 0 },
});

/** A partition quote for `customerCode` priced as given: `{ 500: 2 }` is $2 each for 500. */
const priced = (customerCode: string, prices: Readonly<Record<number, number>>) =>
  Effect.gen(function* () {
    const client = yield* rpc;
    const made = yield* client.createQuote({
      quoteType: "partition",
      customerCode: customerCode as CustomerCode,
    });
    return yield* client.saveQuote({
      quoteNo: made.quoteNo,
      inputs: {
        ...(made.inputs as object),
        columns: { mode: "qty", values: Object.keys(prices).map(Number) },
      },
      priceOverrides: Object.fromEntries(Object.entries(prices).map(([q, p]) => [q, p])),
    });
  });

layer(testLayer(Layer.mergeAll(RpcHandlers, SupplierRequestNotices.layer)), { timeout: 30_000 })(
  "quote decisions",
  (it) => {
    it.effect("holds a won quote until it is converted, and gives its item the samples", () =>
      Effect.gen(function* () {
        const client = yield* rpc;
        yield* client.updateQuotingSettings({ settings: approval("off") });
        const customerCode = (yield* fixtures.customer()) as CustomerCode;
        const { quoteNo } = yield* priced(customerCode, { 500: 2 });
        yield* client.saveQuote({
          quoteNo,
          ordering: { minQty: 250, reorderFrequency: "Monthly", leadTimeDays: 10 },
        });
        const sample = yield* client.createSpecSample({ quoteNo, quantity: 3 });
        expect(sample).toMatchObject({ specNo: null, quoteNo });
        const waiting = client
          .pageQuotes({ customerCode, awaitingConversion: true })
          .pipe(Effect.map(({ rows }) => rows.map((r) => r.quoteNo)));
        yield* client.setQuoteStatus({ quoteNo, status: "sent" });
        expect(yield* waiting).toEqual([]);
        yield* client.setQuoteStatus({ quoteNo, status: "won" });
        expect(yield* waiting).toEqual([quoteNo]);

        const { specNo } = yield* client.convertQuote({ quoteNo });
        expect(yield* waiting).toEqual([]);
        const linked = yield* client.listSpecSamples({ specNo });
        expect(linked.map((s) => [s.id, s.quoteNo, s.versionNo])).toEqual([
          [sample.id, quoteNo, 1],
        ]);
        const spec = yield* client.getSpec({ specNo });
        expect(spec.ordering).toEqual({
          minQty: 250,
          reorderFrequency: "Monthly",
          leadTimeDays: 10,
        });
      }).pipe(rolledBack),
    );

    it.effect("approves a quote price by price, and lets an approver take it back", () =>
      Effect.gen(function* () {
        const client = yield* rpc;
        const rep = yield* staff("ZZ Rep", ["sales"]);
        const boss = yield* staff("ZZ Boss", ["estimating"]);
        yield* client.updateQuotingSettings({ settings: approval("all", [boss.email]) });
        const { quoteNo } = yield* priced(yield* fixtures.customer(), { 500: 2, 1000: 1.8 });
        yield* client.submitQuote({ quoteNo }).pipe(as(rep));
        const decided = yield* client
          .decideQuote({
            quoteNo,
            decision: "approved",
            prices: [
              { quantity: 500, approved: true, minUnitPrice: 1.9 },
              { quantity: 1000, approved: false },
            ],
          })
          .pipe(as(boss));
        expect(decided.approvalStatus).toBe("approved");
        // The refused quantity comes off the customer's quote, and can't be put back on it.
        expect(decided.copy.hiddenQuantities).toEqual([1000]);
        yield* client.saveQuote({ quoteNo, copy: { hiddenQuantities: [] } }).pipe(as(rep));
        const refused = yield* client
          .sendQuote({ quoteNo, method: "phone", recipients: [] })
          .pipe(as(rep), Effect.flip);
        expect(refused.message).toContain("1,000");

        const at = (p500: number) =>
          client.saveQuote({ quoteNo, priceOverrides: { "500": p500, "1000": 1.8 } }).pipe(as(rep));
        yield* client.saveQuote({ quoteNo, copy: { hiddenQuantities: [1000] } }).pipe(as(rep));
        expect((yield* at(1.9)).approvalStatus).toBe("approved");
        const back = yield* client.takeBackQuoteApproval({ quoteNo }).pipe(as(boss));
        expect(back.needsApproval).toBe(true);
        expect(back.priceApprovals).toEqual([]);
        yield* client
          .decideQuote({
            quoteNo,
            decision: "approved",
            prices: [
              { quantity: 500, approved: true, minUnitPrice: 1.9 },
              { quantity: 1000, approved: false },
            ],
          })
          .pipe(as(boss));
        expect((yield* at(1.89)).needsApproval).toBe(true);
      }).pipe(rolledBack),
    );

    it.effect("sends the parts of a multi-part quote together, or none of them", () =>
      Effect.gen(function* () {
        const client = yield* rpc;
        const sql = yield* SqlClient.SqlClient;
        yield* client.updateQuotingSettings({ settings: approval("off") });
        const customerCode = yield* fixtures.customer();
        const box = yield* priced(customerCode, { 500: 2 });
        const lid = yield* priced(customerCode, { 500: 0.5 });
        const theirs = yield* priced(yield* fixtures.customer(), { 500: 1 });
        const part = (quoteNo: number, perSet = 1, includedIn: number | null = null) => ({
          quoteNo,
          perSet,
          includedIn,
        });
        const save = (parts: SaveQuoteSetInput["parts"], id?: number) =>
          client.saveQuoteSet({
            ...(id === undefined ? {} : { id }),
            name: "ZZ kit",
            priceBy: "part",
            parts,
          });
        expect(
          (yield* save([part(box.quoteNo), part(theirs.quoteNo)]).pipe(Effect.flip)).message,
        ).toContain("another customer");
        const { id } = yield* save([part(box.quoteNo), part(lid.quoteNo, 2, 1)]);
        // Two lids for each of 500 boxes: 1,000, which the lid has no price for.
        const send = client.sendQuote({ quoteNo: box.quoteNo, method: "phone", recipients: [] });
        expect((yield* send.pipe(Effect.flip)).message).toContain("part B");
        const statuses = Effect.forEach([box.quoteNo, lid.quoteNo], (quoteNo) =>
          Effect.map(client.getQuote({ quoteNo }), (q) => q.status),
        );
        expect(yield* statuses).toEqual(["draft", "draft"]);

        yield* save([part(box.quoteNo), part(lid.quoteNo, 1, 1)], id);
        yield* send;
        expect(yield* statuses).toEqual(["sent", "sent"]);
        // As the customer has it; a requote takes the part's place.
        expect(
          (yield* save([part(lid.quoteNo), part(box.quoteNo)], id).pipe(Effect.flip))._tag,
        ).toBe("InvalidState");
        const next = yield* client.requoteQuote({
          quoteNo: lid.quoteNo,
          reason: "pricing",
          prices: "today",
        });
        const { set } = yield* client.getQuote({ quoteNo: box.quoteNo });
        expect(set?.parts.map((p) => [p.seq, p.quoteNo, p.includedIn])).toEqual([
          [1, box.quoteNo, null],
          [2, next.quoteNo, 1],
        ]);
        const hidden = yield* client
          .getQuote({ quoteNo: box.quoteNo })
          .pipe(asRoles(["production"]));
        expect(hidden.set?.parts.flatMap((p) => p.prices.map((b) => b.unitPrice))).toEqual(
          (hidden.set?.parts ?? []).flatMap((p) => p.prices.map(() => null)),
        );

        // Deleting the last part leaves no set behind.
        const alone = yield* save([part(theirs.quoteNo)]);
        yield* client.deleteQuote({ quoteNo: theirs.quoteNo });
        expect(yield* sql`SELECT 1 FROM quote_sets WHERE id = ${alone.id}`).toEqual([]);
      }).pipe(rolledBack),
    );

    it.effect("keeps the terms a quote was sent with, its own or Setup's of the day", () =>
      Effect.gen(function* () {
        const client = yield* rpc;
        const setup = (terms: string) =>
          client.updateQuotingSettings({ settings: { ...approval("off"), terms } });
        yield* setup("ZZ first terms");
        const customerCode = yield* fixtures.customer();
        const quotes = [
          yield* priced(customerCode, { 500: 2 }),
          yield* priced(customerCode, { 500: 2 }),
        ];
        const [plain, own] = quotes.map((q) => q.quoteNo) as [number, number];
        yield* client.saveQuote({ quoteNo: own, ownTerms: "ZZ net 10" });
        const sent = (quoteNo: number) =>
          client.setQuoteStatus({ quoteNo, status: "sent" }).pipe(Effect.map((q) => q.sentTerms));
        const first = yield* sent(plain);
        expect(first).toMatchObject({ terms: "ZZ first terms", changed: false });
        yield* setup("ZZ second terms");
        expect(yield* sent(own)).toMatchObject({
          terms: "ZZ net 10",
          changed: true,
          version: first!.version + 1,
        });
        // Sent, neither moves with Setup; the terms are fixed with the rest of it.
        expect((yield* client.getQuote({ quoteNo: plain })).sentTerms).toEqual(first);
        const late = yield* client.saveQuote({ quoteNo: own, ownTerms: null }).pipe(Effect.flip);
        expect(late._tag).toBe("InvalidState");
        // A draft again, it goes out with the terms of the day it is next sent.
        yield* client.setQuoteStatus({ quoteNo: plain, status: "draft" });
        expect(yield* sent(plain)).toMatchObject({ terms: "ZZ second terms" });
      }).pipe(rolledBack),
    );

    it.effect("starts a quote from what was asked for and the customer type's margin", () =>
      Effect.gen(function* () {
        const client = yield* rpc;
        const sql = yield* SqlClient.SqlClient;
        const type = zz("K");
        yield* client.upsertReferenceCode({
          kind: "classification",
          code: type as never,
          description: "ZZ distributor",
          attributes: { marginFromPct: 20, marginToPct: 40 },
        });
        const margin = (quoteType: "slotted" | null, marginPct: number) => ({
          classificationCode: type as never,
          quoteType,
          marginPct,
        });
        yield* client.updateQuotingSettings({
          settings: { startingMargins: [margin(null, 31), margin("slotted", 27)] },
        });
        const customerCode = (yield* fixtures.customer()) as CustomerCode;
        const marginOf = (quoteType: "slotted" | "tray", code = customerCode) =>
          client
            .createQuote({ quoteType, customerCode: code })
            .pipe(Effect.map((q) => (q.inputs as { gpPct?: number }).gpPct));
        const usual = yield* marginOf("slotted");
        yield* sql`
          UPDATE customers SET classification_code = ${type} WHERE code = ${customerCode}
        `;
        expect(usual).not.toBe(27);
        expect([yield* marginOf("slotted"), yield* marginOf("tray")]).toEqual([27, 31]);

        const { requestNo, intake } = yield* client.createQuoteRequest({
          title: "ZZ shipper",
          customerCode,
          intake: {
            length: 12,
            width: 10,
            depth: 8,
            firstQuantity: 750,
            futureQuantity: 3000,
            print: "ZZ 1 colour",
            budget: "  ",
            use: "ZZ jars",
          },
        });
        expect(intake).not.toHaveProperty("budget");
        const quote = yield* client.createQuote({ quoteType: "slotted", customerCode, requestNo });
        expect(quote.inputs).toMatchObject({
          L: 12,
          W: 10,
          D: 8,
          gpPct: 27,
          columns: { mode: "qty", values: [750, 3000] },
        });
        // Said to us, not to the customer: whoever prices it sees it beside the print they pick.
        expect(quote.copy.printed).toBe("");
        expect(quote.asked).toMatchObject({ print: "ZZ 1 colour" });
        expect(quote.internalNotes).toContain("Used for: ZZ jars");
      }).pipe(rolledBack),
    );

    it.effect("says when a supplier's reply is due and when it has come in", () =>
      Effect.gen(function* () {
        const client = yield* rpc;
        const notices = yield* SupplierRequestNotices;
        const buyer = yield* staff("ZZ Buyer", ["purchasing"]);
        const estimator = yield* staff("ZZ Estimator", ["estimating"]);
        const { quoteNo } = yield* client
          .createQuote({ quoteType: "partition" })
          .pipe(as(estimator));
        const { requestNo, breaks } = yield* client
          .createSupplierRequest({
            supplierCode: yield* fixtures.supplier(),
            description: "ZZ wax",
            breaks: [{ quantity: 500 }],
            replyBy: "2033-03-01" as never,
            quoteNo,
          })
          .pipe(as(buyer));
        const heard = (person: typeof buyer) =>
          client.listNotifications({}).pipe(
            as(person),
            Effect.map((page) =>
              page.notifications
                .filter((n) => n.recordKind === "supplierRequest")
                .map((n) => [n.kind, n.recordKey]),
            ),
          );
        // Not asked yet, so nothing is due.
        yield* notices.remindDue("2033-03-01");
        expect(yield* heard(buyer)).toEqual([]);
        yield* client.recordSupplierRequestSent({ requestNo, method: "phone" }).pipe(as(buyer));
        yield* notices.remindDue("2033-02-28");
        expect(yield* heard(buyer)).toEqual([]);
        yield* notices.remindDue("2033-03-01");
        yield* notices.remindDue("2033-03-02");
        for (const person of [buyer, estimator]) {
          expect(yield* heard(person)).toEqual([["due", String(requestNo)]]);
        }
        const reply = client.recordSupplierRequestReply({
          requestNo,
          prices: [{ seq: breaks[0]!.seq, price: 0.2 }],
        });
        yield* reply.pipe(as(buyer));
        yield* reply.pipe(as(buyer));
        expect(yield* heard(buyer)).toEqual([]);
        expect(yield* heard(estimator)).toEqual([["request", String(requestNo)]]);
      }).pipe(rolledBack),
    );
  },
);
