import { expect } from "@effect/vitest";
import { EDITING_LAPSES_MS, staffUserWithRoles } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { PageEditingHandlers } from "../src/page-editing/handlers.ts";
import { as, layer, rolledBack, rpc, sql, testLayer, zz } from "./support.ts";

/** A signed-in member of staff called `name`. */
const staff = (name: string) =>
  Effect.gen(function* () {
    const id = `zz-${zz("E").toLowerCase()}`;
    const email = `${id}@rlpackaging.ca`;
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified) VALUES (${id}, ${name}, ${email}, true)`;
    return staffUserWithRoles({ id, email, name }, ["readonly"]);
  });

/** What this transaction has put in the change feed. */
const feed = Effect.gen(function* () {
  return yield* sql<{ editing: boolean }>`
    SELECT editing FROM live_changes WHERE txid = pg_current_xact_id()::text::bigint`;
});

layer(testLayer(PageEditingHandlers))("who is editing a page", (it) => {
  it("names everyone else editing it, once each, until they stop", function* () {
    const page = `/orders/${zz("P")}`;
    const [ann, bob] = [yield* staff("ZZ Ann"), yield* staff("ZZ Bob")];
    const edits = (tab: string, editing: boolean) =>
      rpc.setPageEditing({ page, tab, editing }).pipe(as(ann));
    const names = (on = page) =>
      rpc.listPageEditors({ page: on }).pipe(
        as(bob),
        Effect.map((editors) => editors.map((e) => e.name)),
      );

    yield* edits("one", true);
    yield* edits("two", true);
    expect(yield* names()).toEqual(["ZZ Ann"]);
    expect(yield* names(`${page}0`)).toEqual([]);
    expect(yield* rpc.listPageEditors({ page }).pipe(as(ann))).toEqual([]);

    // Nobody stops somebody else's tab.
    yield* rpc.setPageEditing({ page, tab: "one", editing: false }).pipe(as(bob));
    yield* edits("two", false);
    expect(yield* names()).toEqual(["ZZ Ann"]);
    yield* edits("one", false);
    expect(yield* names()).toEqual([]);
  });

  it("forgets a tab that went without a word, unless it is heard from again", function* () {
    const page = `/quotes/${zz("P")}`;
    const [ann, bob] = [yield* staff("ZZ Ann"), yield* staff("ZZ Bob")];
    const names = rpc.listPageEditors({ page }).pipe(
      as(bob),
      Effect.map((editors) => editors.map((e) => e.name)),
    );
    const start = rpc.setPageEditing({ page, tab: "one", editing: true }).pipe(as(ann));
    yield* start;
    yield* sql`
        UPDATE page_editors SET seen_at = now() - ${EDITING_LAPSES_MS / 1000 + 1} * interval '1 second'
        WHERE page = ${page}`;
    expect(yield* names).toEqual([]);
    yield* start;
    expect(yield* names).toEqual(["ZZ Ann"]);
  });

  it("puts starting in the feed as editing only, and still editing not at all", function* () {
    const sql = yield* SqlClient.SqlClient;
    const ann = yield* staff("ZZ Ann");
    const page = `/specs/${zz("P")}`;
    // Each in a transaction of its own that is undone, or on a row already there.
    yield* rolledBack(
      Effect.gen(function* () {
        yield* rpc.setPageEditing({ page, tab: "one", editing: true }).pipe(as(ann));
        expect(yield* feed).toEqual([{ editing: true }]);
      }),
    );
    yield* sql`INSERT INTO page_editors ${sql.insert({ page, tab: "one", user_id: ann.id })}`;
    yield* rolledBack(
      Effect.gen(function* () {
        yield* sql`
            INSERT INTO page_editors ${sql.insert({ page, tab: "one", user_id: ann.id })}
            ON CONFLICT (page, tab) DO UPDATE SET seen_at = now()`;
        expect(yield* feed).toEqual([]);
      }),
    );
    yield* sql`DELETE FROM page_editors WHERE page = ${page}`;
  });
});
