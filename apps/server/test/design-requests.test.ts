import { expect } from "@effect/vitest";
import { type IsoDate, type Role, staffUserWithRoles } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcHandlers } from "../src/handlers.ts";
import { as, fixtures, layer, refusedAs, rpc, sql, testLayer, zz } from "./support.ts";

/** Design requests: what we ask the outside designer to draw, and what they do with it. */

const day = (s: string) => s as IsoDate;

/** Somebody with `roles` and a sign-in row. */
const person = (roles: ReadonlyArray<Role>, name: string) =>
  Effect.gen(function* () {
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

layer(testLayer(RpcHandlers), { timeout: 30_000 })("design requests", (it) => {
  it("go to the designer, come back with a question and a drawing, and are accepted", function* () {
    const customerCode = yield* fixtures.customer(undefined, { name: "ZZ Tray Co" });
    const asker = yield* person(["sales"], "ZZ Asker");
    const designer = yield* person(["designer"], "ZZ Designer");
    const news = (user: typeof asker) =>
      rpc.listNotifications({}).pipe(
        as(user),
        Effect.map((page) =>
          page.notifications
            // Of design requests: other test files' news for everyone in Sales comes here too.
            .filter((n) => n.recordKind === "designRequest" && n.readAt === null)
            .map((n) => [n.kind, n.excerpt]),
        ),
      );

    const { requestNo, ...made } = yield* rpc
      .createDesignRequest({ title: " ZZ tray ", customerCode, dueOn: day("2033-02-01") })
      .pipe(as(asker));
    expect(made).toMatchObject({ status: "new", title: "ZZ tray", customerCode });
    expect(yield* news(designer)).toEqual([["request", "New: ZZ tray, due 02/01/33"]]);
    expect(yield* news(asker)).toEqual([]);

    // The designer reads who it is for, not the account.
    const seen = yield* rpc.getDesignRequest({ requestNo }).pipe(as(designer));
    expect(seen).toMatchObject({ company: "ZZ Tray Co", customerCode: null });

    // A change replaces the news they have not read; saving what was there is no news.
    yield* rpc
      .updateDesignRequest({ requestNo, insideSize: "12 x 9 x 4", title: "ZZ tray" })
      .pipe(as(asker));
    yield* rpc.updateDesignRequest({ requestNo, title: "ZZ tray" }).pipe(as(asker));
    expect(yield* news(designer)).toEqual([["request", "Changed: inside size"]]);

    yield* rpc
      .moveDesignRequest({ requestNo, status: "on_hold" })
      .pipe(as(designer), refusedAs("ValidationFailed"));
    yield* rpc
      .moveDesignRequest({ requestNo, status: "on_hold", note: "ZZ which flute?" })
      .pipe(as(designer));
    expect(yield* news(asker)).toEqual([["request", "On hold: ZZ which flute?"]]);
    const comments = yield* rpc
      .listComments({ kind: "designRequest", key: String(requestNo) })
      .pipe(as(asker));
    expect(comments.map((c) => [c.authorName, c.body])).toEqual([
      ["ZZ Designer", "ZZ which flute?"],
    ]);

    // A plain comment reaches the other side too, though neither watches or was mentioned.
    yield* rpc
      .addComment({ kind: "designRequest", key: String(requestNo), body: "ZZ B", mentions: [] })
      .pipe(as(asker));
    expect((yield* news(designer))[0]).toEqual(["reply", "ZZ B"]);

    // Only we accept a drawing, or open a closed request again.
    const sent = yield* rpc
      .moveDesignRequest({ requestNo, status: "review", cadNo: "ZZ-CAD-1" })
      .pipe(as(designer));
    expect(sent).toMatchObject({
      status: "review",
      cadNo: "ZZ-CAD-1",
      movedByName: "ZZ Designer",
    });
    yield* rpc
      .moveDesignRequest({ requestNo, status: "done" })
      .pipe(as(designer), refusedAs("InvalidState"));
    yield* rpc.moveDesignRequest({ requestNo, status: "done" }).pipe(as(asker));
    yield* rpc
      .moveDesignRequest({ requestNo, status: "in_progress" })
      .pipe(as(designer), refusedAs("InvalidState"));
    yield* rpc
      .updateDesignRequest({ requestNo, title: "ZZ other" })
      .pipe(as(asker), refusedAs("InvalidState"));
  });

  it.rolledBack("list the open ones, rush first and then soonest due", function* () {
    const tag = zz("TRAY");
    const make = (title: string, more: { rush?: boolean; dueOn?: IsoDate } = {}) =>
      rpc.createDesignRequest({ title: `${tag} ${title}`, ...more });
    yield* make("whenever");
    yield* make("later", { dueOn: day("2033-03-01") });
    yield* make("sooner", { dueOn: day("2033-02-01") });
    yield* make("rush", { dueOn: day("2033-04-01"), rush: true });
    const { requestNo } = yield* make("dropped", { rush: true });
    yield* rpc.moveDesignRequest({ requestNo, status: "cancelled" });
    const titles = (status?: "open") =>
      rpc
        .pageDesignRequests({ search: tag, ...(status ? { status } : {}) })
        .pipe(Effect.map((page) => page.rows.map((r) => r.title.slice(tag.length + 1))));
    expect(yield* titles("open")).toEqual(["rush", "sooner", "later", "whenever"]);
    expect(yield* titles()).toEqual(["rush", "sooner", "later", "whenever", "dropped"]);
  });

  it("refuse an item or a customer that is not on file", function* () {
    const refused = yield* Effect.all([
      rpc.createDesignRequest({ title: "ZZ tray", itemNo: "ZZNONE1" }).pipe(Effect.flip),
      rpc.createDesignRequest({ title: "ZZ tray", customerCode: "ZZNONE" }).pipe(Effect.flip),
      rpc.createDesignRequest({ title: "  " }).pipe(Effect.flip),
    ]);
    expect(refused.map((e) => e._tag)).toEqual([
      "ValidationFailed",
      "UnknownReference",
      "ValidationFailed",
    ]);
  });
});
