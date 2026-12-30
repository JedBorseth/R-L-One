import { expect, layer } from "@effect/vitest";
import {
  type CustomerCode,
  RlOneRpcs,
  type Role,
  type StaffUser,
  staffUserWithRoles,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { IMPORT_USER } from "../src/quote-import/importUser.ts";
import { ApprovalNotices } from "../src/quoting/ApprovalNotices.ts";
import { as, fixtures, rolledBack, testLayer, zz } from "./support.ts";

/** A member of staff with `roles` and a sign-in row. */
const staff = (name: string, roles: ReadonlyArray<Role>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = `zz-${zz("Q").toLowerCase()}`;
    const email = `${id}@rlpackaging.ca`;
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified) VALUES (${id}, ${name}, ${email}, true)
    `;
    for (const role of roles) {
      yield* sql`INSERT INTO staff_roles (user_id, role) VALUES (${id}, ${role})`;
    }
    return staffUserWithRoles({ id, email, name }, roles);
  }).pipe(Effect.orDie);

/**
 * Two approvers, a named one whose role can't approve, a manager nobody named and two reps, with
 * a quote of the first rep's. The approval settings are the whole company's, so each test runs in
 * `rolledBack`.
 */
const setUp = Effect.gen(function* () {
  const client = yield* RpcTest.makeClient(RlOneRpcs);
  const people = {
    mike: yield* staff("ZZ Mike", ["estimating"]),
    dana: yield* staff("ZZ Dana", ["manager"]),
    unable: yield* staff("ZZ Unable", ["sales"]),
    manager: yield* staff("ZZ Manager", ["manager"]),
    rep: yield* staff("ZZ Rep", ["sales"]),
    other: yield* staff("ZZ Other", ["sales"]),
  };
  const name = (approvers: ReadonlyArray<StaffUser>) =>
    client.updateQuotingSettings({
      settings: {
        approval: {
          required: "all",
          approvers: approvers.map((a) => a.email),
          autoApproveUnder: 0,
          minMarginPct: 0,
        },
      },
    });
  yield* name([people.mike, people.dana, people.unable]);
  const customerCode = (yield* fixtures.customer(zz("QA"), {
    name: "ZZ Approval Co",
  })) as CustomerCode;
  const make = client.createQuote({ quoteType: "partition", customerCode }).pipe(as(people.rep));
  /** What someone's bell says of approvals, newest first. */
  const bell = (user: StaffUser) =>
    client.listNotifications({}).pipe(
      as(user),
      Effect.map((page) => page.notifications.filter((n) => n.kind === "approval")),
    );
  const said = (user: StaffUser) => Effect.map(bell(user), (all) => all.map((n) => n.excerpt));
  return { client, name, make, bell, said, customerCode, ...people };
});

layer(testLayer(RpcHandlers), { timeout: 30_000 })("quote approvals", (it) => {
  it.effect("tells the approvers of a quote submitted, and its author of each answer", () =>
    Effect.gen(function* () {
      const t = yield* setUp;
      const { quoteNo, reference } = yield* t.make;
      yield* t.client.submitQuote({ quoteNo, note: "ZZ rush" }).pipe(as(t.rep));
      expect(yield* t.bell(t.mike)).toMatchObject([
        {
          recordKind: "quote",
          recordLabel: `Quote ${reference} · ZZ Approval Co`,
          path: `/quotes/${quoteNo}`,
          excerpt: "ZZ Rep submitted it for your approval: ZZ rush",
        },
      ]);
      expect(yield* t.said(t.dana)).toHaveLength(1);
      for (const person of [t.unable, t.manager, t.rep]) expect(yield* t.said(person)).toEqual([]);

      // One answers: the other has nothing left to do, and the author hears each answer.
      yield* t.client
        .decideQuote({ quoteNo, decision: "changes", note: "ZZ more margin" })
        .pipe(as(t.mike));
      expect(yield* t.said(t.dana)).toEqual([]);
      expect(yield* t.said(t.rep)).toEqual(["Sent back for changes by ZZ Mike: ZZ more margin"]);

      // Submitted by a colleague, who may take it back and hears the answer too.
      yield* t.client.submitQuote({ quoteNo }).pipe(as(t.other));
      const withdrawn = yield* t.client.withdrawQuote({ quoteNo }).pipe(as(t.other));
      expect(withdrawn.approvalStatus).toBe("none");
      expect(yield* t.said(t.mike)).toEqual([]);
      yield* t.client.submitQuote({ quoteNo }).pipe(as(t.other));
      yield* t.client
        .decideQuote({ quoteNo, decision: "rejected", note: "ZZ no" })
        .pipe(as(t.dana));
      for (const person of [t.rep, t.other]) {
        expect(yield* t.said(person)).toEqual(["Rejected by ZZ Dana: ZZ no"]);
      }
      yield* t.client.decideQuote({ quoteNo, decision: "approved" }).pipe(as(t.mike));
      expect(yield* t.said(t.rep)).toEqual(["Approved by ZZ Mike"]);
    }).pipe(rolledBack),
  );

  it.effect("reminds each approver once a day of the quotes still waiting", () =>
    Effect.gen(function* () {
      const t = yield* setUp;
      const sql = yield* SqlClient.SqlClient;
      const { remindWaiting } = yield* ApprovalNotices.pipe(Effect.provide(ApprovalNotices.layer));
      const quotes = [yield* t.make, yield* t.make, yield* t.make];
      const [first, second, today] = quotes.map((q) => q.reference);
      for (const { quoteNo } of quotes) yield* t.client.submitQuote({ quoteNo }).pipe(as(t.rep));
      // Older than anything another run left waiting in this database, so these are named first.
      for (const [i, { quoteNo }] of quotes.slice(0, 2).entries()) {
        yield* sql`
          UPDATE quote_events SET created_at = ${`2001-01-0${i + 1} 12:00-08`}::timestamptz
          WHERE action = 'submitted' AND quote_id = (SELECT id FROM quotes WHERE quote_no = ${quoteNo})
        `;
      }
      const reminders = (user: StaffUser) =>
        Effect.map(t.bell(user), (all) => all.filter((n) => n.actorName === null));

      yield* remindWaiting;
      const [reminder, ...rest] = yield* reminders(t.mike);
      expect(rest).toEqual([]);
      expect(reminder).toMatchObject({ path: "/quotes?tab=approval" });
      expect(reminder!.excerpt).toContain(`Waiting for your approval: ${first}, ${second}`);
      expect(reminder!.excerpt).not.toContain(today);
      expect(yield* reminders(t.unable)).toEqual([]);

      // A second run the same day says nothing more; the next day's takes its place.
      yield* remindWaiting;
      expect((yield* reminders(t.mike)).map((n) => n.id)).toEqual([reminder!.id]);
      yield* sql`
        UPDATE notifications SET created_at = created_at - interval '1 day' WHERE id = ${reminder!.id}
      `;
      yield* remindWaiting;
      const next = yield* reminders(t.mike);
      expect(next).toHaveLength(1);
      expect(next[0]!.id).not.toBe(reminder!.id);
    }).pipe(rolledBack),
  );

  it.effect("lets anyone allowed to approve decide while nobody named can", () =>
    Effect.gen(function* () {
      const t = yield* setUp;
      const { quoteNo } = yield* t.make;
      const canApprove = (user: StaffUser) =>
        t.client.getQuote({ quoteNo }).pipe(
          as(user),
          Effect.map((q) => q.canApprove),
        );
      expect(yield* canApprove(t.manager)).toBe(false);

      yield* t.name([t.unable]);
      yield* t.client.submitQuote({ quoteNo }).pipe(as(t.rep));
      expect(yield* t.said(t.manager)).toHaveLength(1);
      expect(yield* canApprove(t.manager)).toBe(true);
      expect(yield* canApprove(t.unable)).toBe(false);
      const queue = yield* t.client.pageQuotes({ awaitingMyApproval: true }).pipe(as(t.manager));
      expect(queue.rows.map((q) => q.quoteNo)).toContain(quoteNo);
      const approved = yield* t.client
        .decideQuote({ quoteNo, decision: "approved" })
        .pipe(as(t.manager));
      expect(approved.approvalStatus).toBe("approved");
    }).pipe(rolledBack),
  );

  it.effect("frees a submitted quote when the settings no longer ask for approval", () =>
    Effect.gen(function* () {
      const t = yield* setUp;
      const { quoteNo } = yield* t.make;
      yield* t.client.submitQuote({ quoteNo }).pipe(as(t.rep));
      // Another approver in their place: it still waits.
      yield* t.name([t.manager]);
      expect((yield* t.client.getQuote({ quoteNo })).approvalStatus).toBe("submitted");

      yield* t.name([]);
      const freed = yield* t.client.getQuote({ quoteNo });
      expect(freed).toMatchObject({ approvalStatus: "none", needsApproval: false });
      expect(freed.events.at(-1)).toMatchObject({
        action: "withdrawn",
        note: "It no longer needs approval",
      });
      expect(yield* t.said(t.rep)).toEqual(["It no longer needs approval"]);
      expect(yield* t.said(t.mike)).toEqual([]);
    }).pipe(rolledBack),
  );

  it.effect("holds an approver's own quote once they submit it", () =>
    Effect.gen(function* () {
      const t = yield* setUp;
      const { quoteNo } = yield* t.client
        .createQuote({ quoteType: "partition", customerCode: t.customerCode })
        .pipe(as(t.mike));
      const q = { quoteNo };
      const submit = t.client.submitQuote(q).pipe(as(t.mike));
      /** Whether it is on `user`'s Needs my approval (other tests' quotes may be too). */
      const waitingFor = (user: StaffUser) =>
        t.client.pageQuotes({ awaitingMyApproval: true }).pipe(
          as(user),
          Effect.map((page) => page.rows.some((row) => row.quoteNo === quoteNo)),
        );
      const send = t.client.setQuoteStatus({ ...q, status: "sent" }).pipe(as(t.mike));
      expect(yield* t.client.getQuote(q)).toMatchObject({ needsApproval: false });

      // It waits for either approver, its author included, and can't go to the customer.
      expect(yield* submit).toMatchObject({
        approvalStatus: "submitted",
        needsApproval: true,
        canApprove: true,
      });
      expect(yield* waitingFor(t.mike)).toBe(true);
      expect(yield* waitingFor(t.dana)).toBe(true);
      expect((yield* Effect.flip(send))._tag).toBe("InvalidState");
      // An approver's edit, or the settings saved again, doesn't let it go.
      yield* t.client.saveQuote({ ...q, title: "ZZ tidied" }).pipe(as(t.mike));
      yield* t.name([t.mike, t.dana]);
      expect(yield* waitingFor(t.mike)).toBe(true);

      // Sent back, it is still held, and can be submitted again.
      const back = yield* t.client
        .decideQuote({ ...q, decision: "changes", note: "ZZ check the board" })
        .pipe(as(t.dana));
      expect(back).toMatchObject({ approvalStatus: "changes", needsApproval: true });
      expect((yield* Effect.flip(send))._tag).toBe("InvalidState");
      yield* submit;

      // Withdrawn, it needs no approval, as before.
      expect(yield* t.client.withdrawQuote(q).pipe(as(t.mike))).toMatchObject({
        approvalStatus: "none",
        needsApproval: false,
      });
      yield* submit;
      // Approved, it can be taken back and is held again.
      const decide = t.client.decideQuote({ ...q, decision: "approved" }).pipe(as(t.mike));
      expect(yield* decide).toMatchObject({ canTakeBackApproval: true });
      expect(yield* t.client.takeBackQuoteApproval({ quoteNo }).pipe(as(t.dana))).toMatchObject({
        approvalStatus: "submitted",
        needsApproval: true,
      });
      expect((yield* Effect.flip(send))._tag).toBe("InvalidState");
      yield* decide;
      expect((yield* send).status).toBe("sent");
    }).pipe(rolledBack),
  );

  it.effect("gives an imported quote to whoever first works on it", () =>
    Effect.gen(function* () {
      const t = yield* setUp;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO auth_user (id, name, email, email_verified)
        VALUES (${IMPORT_USER.id}, ${IMPORT_USER.name}, ${IMPORT_USER.email}, false)
        ON CONFLICT DO NOTHING
      `;
      const imported = Effect.gen(function* () {
        const { quoteNo } = yield* t.client.createQuote({
          quoteType: "partition",
          customerCode: t.customerCode,
          aiConversion: { sourceFile: "ZZ Quotes/ZZ1.pdf", confidence: "high" },
        });
        yield* sql`UPDATE quotes SET created_by = ${IMPORT_USER.id} WHERE quote_no = ${quoteNo}`;
        return quoteNo;
      });
      const mine = (user: StaffUser) =>
        t.client.pageQuotes({ mine: true }).pipe(
          as(user),
          Effect.map((page) => page.rows.map((q) => q.quoteNo)),
        );

      // The rep checks it: theirs from then on, whoever saves it next.
      const checked = yield* imported;
      yield* t.client.markQuoteAiReviewed({ quoteNo: checked }).pipe(as(t.rep));
      yield* t.client.saveQuote({ quoteNo: checked, title: "ZZ tidied" }).pipe(as(t.other));
      expect(yield* mine(t.rep)).toEqual([checked]);
      expect(yield* mine(t.other)).toEqual([]);
      expect(yield* t.client.getQuote({ quoteNo: checked })).toMatchObject({
        createdBy: t.rep.id,
        pricedBy: t.rep.id,
        needsApproval: true,
      });

      // An approver's needs no approval, as any quote they wrote.
      const approvers = yield* imported;
      const saved = yield* t.client
        .saveQuote({ quoteNo: approvers, title: "ZZ checked prices" })
        .pipe(as(t.mike));
      expect(saved).toMatchObject({ createdBy: t.mike.id, needsApproval: false });
    }).pipe(rolledBack),
  );
});
