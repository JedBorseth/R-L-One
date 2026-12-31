import { expect, layer } from "@effect/vitest";
import {
  businessDate,
  type CustomerCode,
  type IsoDate,
  RlOneRpcs,
  type Role,
  StaffUser,
  staffUserWithRoles,
} from "@rl-one/domain";
import { KITTING_DEFAULT_RATES } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { QuoteRequestNotices } from "../src/quote-requests/QuoteRequestNotices.ts";
import { DuePrices } from "../src/quoting/DuePrices.ts";
import { as, asRoles, fixtures, rolledBack, testLayer, testUser, zz } from "./support.ts";

/** What follows a quote through its versions, its request and the rates it is priced from. */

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

const inDays = (days: number) => {
  const d = new Date(`${businessDate()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10) as IsoDate;
};

/** A file on quote `quoteNo`; an original quote file when it has a source path. */
const attach = (quoteNo: number, name: string, sourcePath: string | null = null) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    yield* sql`
      INSERT INTO attachments (quote_id, file_name, content_type, size_bytes, content,
                               original_quote, source_path)
      SELECT id, ${name}, 'application/pdf', ${bytes.byteLength}, ${bytes},
             ${sourcePath !== null}, ${sourcePath}
      FROM quotes WHERE quote_no = ${quoteNo}
    `;
  });
const filesOf = (quoteNo: number) =>
  Effect.gen(function* () {
    const files = yield* (yield* rpc).listAttachments({ kind: "quote", key: String(quoteNo) });
    return files.map((f) => f.fileName).sort();
  });

/** A quote for a new customer that has gone to them, with no approval in the way. */
const sentQuote = Effect.gen(function* () {
  const client = yield* rpc;
  yield* client.updateQuotingSettings({
    settings: {
      approval: { required: "off", approvers: [], autoApproveUnder: 0, minMarginPct: 0 },
    },
  });
  const customerCode = (yield* fixtures.customer()) as CustomerCode;
  const { quoteNo } = yield* client.createQuote({ quoteType: "partition", customerCode });
  yield* client.setQuoteStatus({ quoteNo, status: "sent" });
  return { client, customerCode, quoteNo };
});

layer(testLayer(Layer.mergeAll(RpcHandlers, DuePrices.live, QuoteRequestNotices.layer)), {
  timeout: 30_000,
})("quote flow", (it) => {
  it.effect("keeps a quote's files on its next version and on a copy for the same customer", () =>
    Effect.gen(function* () {
      const { client, quoteNo } = yield* sentQuote;
      yield* attach(quoteNo, "zz-art.pdf");
      yield* attach(quoteNo, "zz-docket.pdf", "04 Quotes/Z/ZZ/docket.pdf");
      const files = ["zz-art.pdf", "zz-docket.pdf"];
      const second = yield* client.requoteQuote({
        quoteNo,
        reason: "pricing",
        prices: "today",
      });
      expect(yield* filesOf(second.quoteNo)).toEqual(files);
      const copy = yield* client.duplicateQuote({ quoteNo });
      expect(yield* filesOf(copy.quoteNo)).toEqual(files);
      // Another customer's artwork is not theirs to have.
      const other = (yield* fixtures.customer()) as CustomerCode;
      const theirs = yield* client.duplicateQuote({ quoteNo, customerCode: other });
      expect(yield* filesOf(theirs.quoteNo)).toEqual([]);
    }).pipe(rolledBack),
  );

  it.effect("ends the chase of the older versions when a requote is lost, not of a newer one", () =>
    Effect.gen(function* () {
      const { client, customerCode, quoteNo } = yield* sentQuote;
      const open = Effect.map(client.listCrmTasks({ customerCode, status: "open" }), (all) => [
        ...new Set(all.map((t) => t.quoteNo)),
      ]);
      const [lost] = yield* client.listReferenceCodes({ kind: "lost_reason" });
      const lose = (no: number) =>
        client.setQuoteStatus({
          quoteNo: no,
          status: "lost",
          ...(lost ? { lostReasonCode: lost.code } : {}),
        });
      expect(yield* open).toEqual([quoteNo]);
      // Sent, the new version takes the chase over; losing the old one leaves it be.
      const second = yield* client.requoteQuote({
        quoteNo,
        reason: "pricing",
        prices: "today",
      });
      yield* client.setQuoteStatus({ quoteNo: second.quoteNo, status: "sent" });
      yield* lose(quoteNo);
      expect(yield* open).toEqual([second.quoteNo]);
      // Lost before it was sent, a requote ends the chase of the version it replaced.
      const third = yield* client.requoteQuote({
        quoteNo: second.quoteNo,
        reason: "pricing",
        prices: "today",
      });
      yield* lose(third.quoteNo);
      expect(yield* open).toEqual([]);
    }).pipe(rolledBack),
  );

  it.effect("sends an approved quote back for approval when its pallet price changes", () =>
    Effect.gen(function* () {
      const client = yield* rpc;
      const rep = yield* staff("ZZ Rep", ["sales"]);
      const boss = yield* staff("ZZ Boss", ["estimating"]);
      yield* client.updateQuotingSettings({
        settings: {
          approval: {
            required: "all",
            approvers: [boss.email],
            autoApproveUnder: 0,
            minMarginPct: 0,
          },
        },
      });
      const customerCode = (yield* fixtures.customer()) as CustomerCode;
      const { quoteNo } = yield* client
        .createQuote({ quoteType: "partition", customerCode })
        .pipe(as(rep));
      yield* client.saveQuote({ quoteNo, copy: { palletPrice: 12 } }).pipe(as(rep));
      yield* client.submitQuote({ quoteNo }).pipe(as(rep));
      yield* client.decideQuote({ quoteNo, decision: "approved" }).pipe(as(boss));
      const same = yield* client
        .saveQuote({ quoteNo, copy: { palletPrice: 12, note: "ZZ" } })
        .pipe(as(rep));
      expect(same.approvalStatus).toBe("approved");
      const cheaper = yield* client.saveQuote({ quoteNo, copy: { palletPrice: 5 } }).pipe(as(rep));
      expect(cheaper.approvalStatus).toBe("none");
    }).pipe(rolledBack),
  );

  it.effect("asks for approval of a quote under the minimum margin, however small", () =>
    Effect.gen(function* () {
      const client = yield* rpc;
      const rep = yield* staff("ZZ Rep", ["sales"]);
      const boss = yield* staff("ZZ Boss", ["estimating"]);
      const rules = (minMarginPct: number) =>
        client.updateQuotingSettings({
          settings: {
            approval: {
              required: "all",
              approvers: [boss.email],
              autoApproveUnder: 1_000_000,
              minMarginPct,
            },
          },
        });
      yield* rules(0);
      const customerCode = (yield* fixtures.customer()) as CustomerCode;
      const { quoteNo, breaks } = yield* client
        .createQuote({ quoteType: "partition", customerCode })
        .pipe(as(rep));
      const margins = breaks.map((b) => b.marginPct ?? 0);
      const needs = client.getQuote({ quoteNo }).pipe(Effect.map((q) => q.needsApproval));
      expect(yield* needs).toBe(false);
      yield* rules(Math.min(...margins));
      expect(yield* needs).toBe(false);
      yield* rules(Math.min(...margins) + 1);
      expect(yield* needs).toBe(true);
      // The lists go by the same rule, in SQL.
      const ready = client
        .pageQuotes({ customerCode, readyToSend: true })
        .pipe(Effect.map(({ rows }) => rows.length));
      expect(yield* ready).toBe(0);
      const refused = yield* client
        .sendQuote({ quoteNo, method: "phone", recipients: [] })
        .pipe(as(rep), Effect.flip);
      expect(refused._tag).toBe("InvalidState");

      const sent = yield* client.submitQuote({ quoteNo }).pipe(as(rep));
      expect(sent.approvalStatus).toBe("submitted");
      // A lower minimum takes it out of approval again.
      yield* rules(0);
      expect((yield* client.getQuote({ quoteNo })).approvalStatus).toBe("none");
      expect(yield* ready).toBe(1);
    }).pipe(rolledBack),
  );

  it.effect("finds a quote by its die, its notes and, for who may see it, its contact", () =>
    Effect.gen(function* () {
      const client = yield* rpc;
      const sql = yield* SqlClient.SqlClient;
      const customerCode = (yield* fixtures.customer()) as CustomerCode;
      const word = zz("W");
      const [contact] = yield* sql<{ id: number }>`
        INSERT INTO contacts (customer_code, forename, surname)
        VALUES (${customerCode}, 'Robin', ${`Q${word}`}) RETURNING id
      `;
      // A second one, so neither is picked for the quotes that name nobody.
      yield* sql`INSERT INTO contacts (customer_code, surname) VALUES (${customerCode}, 'Other')`;
      const byContact = yield* client.createQuote({
        quoteType: "slotted",
        customerCode,
        contactId: contact!.id,
      });
      const byDie = yield* client.createQuote({ quoteType: "custom", customerCode });
      yield* client.saveQuote({
        quoteNo: byDie.quoteNo,
        inputs: { ...(byDie.inputs as object), dieRef: `D${word}` },
      });
      const byNote = yield* client.createQuote({ quoteType: "slotted", customerCode });
      yield* client.saveQuote({ quoteNo: byNote.quoteNo, internalNotes: `see N${word} first` });
      const find = (search: string) =>
        client.pageQuotes({ search }).pipe(Effect.map(({ rows }) => rows.map((q) => q.quoteNo)));
      expect(yield* find(`D${word}`)).toEqual([byDie.quoteNo]);
      expect(yield* find(`N${word}`)).toEqual([byNote.quoteNo]);
      expect(yield* find(`robin Q${word}`)).toEqual([byContact.quoteNo]);
      // No role sees quotes without contacts today, so this one is made up.
      const noContacts = new StaffUser({ ...testUser, roles: [], permissions: ["quotes.view"] });
      expect(yield* find(`N${word}`).pipe(as(noContacts))).toEqual([byNote.quoteNo]);
      expect(yield* find(`Q${word}`).pipe(as(noContacts))).toEqual([]);
    }).pipe(rolledBack),
  );

  it.effect("tells the quoting people, and whoever logged a request, what happens to it", () =>
    Effect.gen(function* () {
      const client = yield* rpc;
      const sql = yield* SqlClient.SqlClient;
      const { remindDue } = yield* QuoteRequestNotices;
      yield* client.updateQuotingSettings({
        settings: {
          approval: { required: "off", approvers: [], autoApproveUnder: 0, minMarginPct: 0 },
        },
      });
      // Only the people made here.
      yield* sql`DELETE FROM staff_roles`;
      yield* sql`UPDATE quote_requests SET reminded_due_on = due_on`;
      const rep = yield* staff("ZZ Rep", ["sales"]);
      const first = yield* staff("ZZ First", ["estimating"]);
      const second = yield* staff("ZZ Second", ["estimating"]);
      const boss = yield* staff("ZZ Boss", ["manager"]);
      const bell = (user: StaffUser) =>
        client.listNotifications({}).pipe(
          as(user),
          Effect.map((page) => page.notifications.map((n) => `${n.kind}: ${n.excerpt}`)),
        );
      const customerCode = (yield* fixtures.customer()) as CustomerCode;
      const today = businessDate();
      const { requestNo } = yield* client
        .createQuoteRequest({ title: "ZZ tray", customerCode, dueOn: today })
        .pipe(as(rep));
      for (const who of [first, second]) {
        expect(yield* bell(who)).toEqual([expect.stringContaining("request: Nobody has it yet")]);
      }
      expect(yield* bell(boss)).toEqual([]);
      const queues = client.workQueues({ asOf: inDays(1) }).pipe(as(first));
      const before = yield* queues;
      expect(before.quoteRequestsToPrice).toBeGreaterThan(0);
      expect(before.quoteRequestsLate).toBeGreaterThan(0);
      const late = yield* client.pageQuoteRequests({ customerCode, dueBefore: inDays(1) });
      expect(late.rows.map((r) => r.requestNo)).toEqual([requestNo]);
      expect((yield* client.pageQuoteRequests({ customerCode, dueBefore: today })).rows).toEqual(
        [],
      );

      // The second takes it: the first has nothing left to do.
      yield* client.updateQuoteRequest({ requestNo, assignedTo: second.email }).pipe(as(second));
      expect(yield* bell(first)).toEqual([]);
      expect(yield* bell(second)).toEqual([]);
      expect(yield* remindDue(today)).toEqual({ reminded: 1 });
      expect(yield* remindDue(today)).toEqual({ reminded: 0 });
      expect(yield* bell(second)).toEqual(["due: ZZ tray: due today"]);

      const quote = yield* client
        .createQuote({ quoteType: "partition", requestNo })
        .pipe(as(second));
      yield* client.setQuoteStatus({ quoteNo: quote.quoteNo, status: "sent" }).pipe(as(second));
      const quoted = `request: Quoted: ZZ Second sent quote ${quote.reference}`;
      expect(yield* bell(rep)).toEqual([quoted]);
      expect(yield* bell(second)).toEqual([]);
      yield* client
        .updateQuoteRequest({ requestNo, closed: true, closeNote: "ZZ done" })
        .pipe(as(first));
      expect(yield* bell(rep)).toEqual(["request: Closed by ZZ First: ZZ done"]);
      // Quoted and closed requests are never reminded of.
      yield* sql`UPDATE quote_requests SET reminded_due_on = NULL WHERE id = ${requestNo}`;
      expect(yield* remindDue(inDays(3))).toEqual({ reminded: 0 });

      // A copy of a quote can answer an open request, as a new quote does.
      const refused = yield* client
        .duplicateQuote({ quoteNo: quote.quoteNo, requestNo })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("ValidationFailed");
      yield* client.updateQuoteRequest({ requestNo, closed: false });
      const copy = yield* client.duplicateQuote({ quoteNo: quote.quoteNo, requestNo });
      expect(copy.quoteRequestNo).toBe(requestNo);
      expect((yield* client.duplicateQuote({ quoteNo: quote.quoteNo })).quoteRequestNo).toBeNull();
    }).pipe(rolledBack),
  );

  it.effect("keeps new rates for their day and says which margins they take down", () =>
    Effect.gen(function* () {
      const client = yield* rpc;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM quoting_rates_scheduled`;
      yield* sql`DELETE FROM quoting_rates WHERE rates_key = 'kitting'`;
      const ratesKey = "kitting";
      const customerCode = (yield* fixtures.customer()) as CustomerCode;
      const { quoteNo } = yield* client.createQuote({ quoteType: "kitting", customerCode });
      const saved = Effect.map(client.getQuotingSetup(), (s) => s.rates[ratesKey]);
      const table = { ...KITTING_DEFAULT_RATES, ratePerPerson: 60 };
      const [first, second] = [inDays(10), inDays(20)];

      const impact = (input: object) =>
        client.quotingRatesImpact({ ratesKey, targetMarginPct: null, ...input });
      const mine = (r: { readonly rows: ReadonlyArray<{ readonly key: string }> }) =>
        r.rows.filter((row) => row.key === String(quoteNo));
      expect(yield* impact({})).toMatchObject({ effectiveDate: null, rows: [] });
      // The labour rate is copied onto the quote, and still moves with the table.
      const [row] = mine(yield* impact({ value: table }));
      expect(row).toBeDefined();

      yield* client.setQuotingRates({ ratesKey, value: table, seen: null, effectiveDate: first });
      expect(yield* saved).toBeUndefined();
      const clash = yield* client
        .setQuotingRates({
          ratesKey,
          value: { ...table, ratePerPerson: 61 },
          effectiveDate: first,
        })
        .pipe(Effect.flip);
      expect(clash._tag).toBe("InvalidState");
      const same = yield* client
        .setQuotingRates({ ratesKey, value: KITTING_DEFAULT_RATES, effectiveDate: second })
        .pipe(Effect.flip);
      expect(same._tag).toBe("ValidationFailed");
      const [waiting] = yield* client.listScheduledQuotingRates({});
      expect(waiting).toMatchObject({
        ratesKey,
        effectiveDate: first,
        changes: { ratePerPerson: 60 },
      });
      expect(mine(yield* impact({ scheduledId: waiting!.id }))).toEqual([row]);

      // A margin saved meanwhile stays when the waiting labour rate goes in.
      yield* client.setQuotingRates({
        ratesKey,
        value: { ...KITTING_DEFAULT_RATES, marginPct: 44 },
        seen: null,
      });
      const due = yield* DuePrices;
      yield* due.apply(inDays(9));
      expect(yield* saved).toMatchObject({ ratePerPerson: 30, marginPct: 44 });
      expect((yield* due.apply(first)).rates).toBe(1);
      expect((yield* due.apply(first)).rates).toBe(0);
      expect(yield* saved).toMatchObject({ ratePerPerson: 60, marginPct: 44 });
      const last = yield* impact({});
      expect(last.effectiveDate).toBe(first);
      expect(mine(last)).toEqual([row]);
      const hidden = yield* impact({}).pipe(asRoles(["purchasing"]), Effect.flip);
      expect(hidden._tag).toBe("Forbidden");

      yield* client.setQuotingRates({
        ratesKey,
        value: { ...table, ratePerPerson: 70 },
        effectiveDate: second,
      });
      const [next] = yield* client.listScheduledQuotingRates({});
      yield* client.cancelScheduledQuotingRates({ id: next!.id });
      expect(yield* client.listScheduledQuotingRates({})).toEqual([]);
    }).pipe(rolledBack),
  );

  it.effect("keeps a drawing with a supplier request, copied from its quote", () =>
    Effect.gen(function* () {
      const client = yield* rpc;
      const estimator = asRoles(["estimating"]);
      const supplierCode = yield* fixtures.supplier();
      const { quoteNo } = yield* client.createQuote({ quoteType: "slotted" });
      yield* attach(quoteNo, "zz-drawing.pdf");
      const { requestNo } = yield* client.createSupplierRequest({
        supplierCode,
        description: "ZZ die",
        breaks: [{ quantity: 1 }],
        quoteNo,
      });
      const [file] = yield* client.listAttachments({ kind: "quote", key: String(quoteNo) });
      const record = { kind: "supplierRequest" as const, key: String(requestNo) };
      const copied = yield* client.copyAttachments({ ...record, ids: [file!.id] }).pipe(estimator);
      expect(copied).toMatchObject([{ ...record, fileName: "zz-drawing.pdf" }]);
      const floor = yield* client.listAttachments(record).pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(floor._tag).toBe("Forbidden");
      // History files it under the request, not as a record of its own.
      const sql = yield* SqlClient.SqlClient;
      const kept = yield* sql`
        SELECT root_table, root_id, changes ? 'supplier_request_no' AS says FROM change_history
        WHERE table_name = 'attachments' AND record_id = ${String(copied[0]!.id)}
      `;
      expect(kept).toEqual([
        { root_table: "supplier_requests", root_id: String(requestNo), says: false },
      ]);
    }).pipe(rolledBack),
  );
});
