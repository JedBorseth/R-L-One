import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ItemFlagHandlers } from "../src/item-flags/handlers.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { asRoles, fixtures, layer, refusedAs, rpc, sql, testLayer, zz } from "./support.ts";

/**
 * Item flags (Setup > Item flags; Trello card 70). Flags and what each type gets are
 * company-wide, so every test that changes them runs `rolledBack`: other test files listing
 * specs at the same time never see the change.
 */

/** A spec costed as `quoteType` (its version's `spec_costings` row). */
const costedSpec = (quoteType: string) =>
  Effect.gen(function* () {
    const customerCode = yield* fixtures.customer(zz("C"));
    const spec = yield* fixtures.spec(customerCode);
    yield* sql`
      INSERT INTO spec_costings (spec_version_id, quote_type, inputs)
      VALUES (${spec.specVersionId}, ${quoteType}, '{}'::jsonb)
    `;
    return { ...spec, customerCode };
  });

layer(testLayer(Layer.mergeAll(ItemFlagHandlers, SpecHandlers)))("item flags", (it) => {
  it.rolledBack("adds, renames and deletes flags; names are unique ignoring case", function* () {
    const name = zz("F");
    const added = yield* rpc.saveItemFlag({ name, colour: "teal" });
    expect(added).toMatchObject({ name, colour: "teal" });
    // Two flags may share a colour, not a name.
    const other = yield* rpc.saveItemFlag({ name: zz("F"), colour: "teal" });
    expect(other.colour).toBe("teal");
    yield* rpc
      .saveItemFlag({ name: name.toLowerCase(), colour: "red" })
      .pipe(refusedAs("AlreadyExists"));
    const renamed = yield* rpc.saveItemFlag({
      id: added.id,
      name: `${name}X`,
      colour: "red",
    });
    expect(renamed).toMatchObject({ id: added.id, name: `${name}X`, colour: "red" });
    yield* rpc.deleteItemFlag({ id: added.id });
    const setup = yield* rpc.listItemFlags();
    expect(setup.flags.some((f) => f.id === added.id)).toBe(false);
    yield* rpc.deleteItemFlag({ id: added.id }).pipe(refusedAs("NotFound"));
  });

  it.rolledBack(
    "flags an item with its type's flags and its own, on the catalogue too",
    function* () {
      const kit = yield* rpc.saveItemFlag({ name: zz("K"), colour: "orange" });
      const extra = yield* rpc.saveItemFlag({ name: zz("E"), colour: "orange" });
      yield* rpc.setItemTypeFlags({ itemType: "kitting", flagIds: [kit.id] });
      const spec = yield* costedSpec("kitting");

      const before = yield* rpc.getSpecFlags({ specNo: spec.specNo });
      expect(before).toEqual({ itemType: "kitting", typeFlagIds: [kit.id], extraFlagIds: [] });

      yield* rpc.setSpecFlags({ specNo: spec.specNo, flagIds: [extra.id, extra.id] });
      const after = yield* rpc.getSpecFlags({ specNo: spec.specNo });
      expect(after.extraFlagIds).toEqual([extra.id]);

      const [row] = yield* rpc.listSpecs({ customerCode: spec.customerCode });
      expect(row?.flagIds).toEqual([kit.id, extra.id].sort((a, b) => a - b));

      // Taking the flag off the type takes it off the item; its own flag stays.
      yield* rpc.setItemTypeFlags({ itemType: "kitting", flagIds: [] });
      const [again] = yield* rpc.listSpecs({ customerCode: spec.customerCode });
      expect(again?.flagIds).toEqual([extra.id]);

      // Deleting a flag takes it off every item.
      yield* rpc.deleteItemFlag({ id: extra.id });
      const [last] = yield* rpc.listSpecs({ customerCode: spec.customerCode });
      expect(last?.flagIds).toEqual([]);
    },
  );

  it.rolledBack("takes an item without a costing or quote as its style's layout", function* () {
    const customerCode = yield* fixtures.customer(zz("C"));
    const spec = yield* fixtures.spec(customerCode);
    expect((yield* rpc.getSpecFlags({ specNo: spec.specNo })).itemType).toBeNull();
    const flute = zz("").slice(0, 6);
    yield* sql`INSERT INTO flutes (code, description) VALUES (${flute}, 'ZZ flute')`;
    const [style] = yield* sql<{ id: number }>`
          INSERT INTO styles (style_no, flute_code, description, blank_layout)
          VALUES (${zz("S")}, ${flute}, 'ZZ pad style', 'pad')
          RETURNING id
        `;
    yield* sql`UPDATE spec_versions SET style_id = ${style!.id} WHERE id = ${spec.specVersionId}`;
    expect((yield* rpc.getSpecFlags({ specNo: spec.specNo })).itemType).toBe("pad");
  });

  it.rolledBack("reads the same flags in SQL whichever way an item gets its type", function* () {
    const newFlag = () =>
      rpc.saveItemFlag({ name: zz("F"), colour: "grey" }).pipe(Effect.map((f) => f.id));
    const slotted = [yield* newFlag(), yield* newFlag()];
    const pad = yield* newFlag();
    const tray = yield* newFlag();
    const own = yield* newFlag();
    yield* rpc.setItemTypeFlags({ itemType: "slotted", flagIds: slotted });
    // The pad flag is also given to an item by hand below: it must come out once.
    yield* rpc.setItemTypeFlags({ itemType: "pad", flagIds: [pad] });
    yield* rpc.setItemTypeFlags({ itemType: "tray", flagIds: [tray] });

    const flagIds = (specId: number | null, itemType: string | null = null) =>
      sql<{ flagIds: ReadonlyArray<number> }>`
            SELECT item_flag_ids(${specId}::integer, ${itemType}::text) AS "flagIds"
          `.pipe(Effect.map((rows) => rows[0]?.flagIds));
    const giveOwn = (specId: number, flagId: number) =>
      sql`INSERT INTO spec_flags (spec_id, flag_id) VALUES (${specId}, ${flagId})`;
    const quote = (specId: number, quoteType: string) =>
      sql`
            INSERT INTO quotes (quote_no, quote_type, spec_id)
            SELECT max(quote_no) + 1, ${quoteType}, ${specId}
              FROM (SELECT quote_no FROM quotes UNION ALL SELECT 0) q
          `;
    const customerCode = yield* fixtures.customer(zz("C"));

    // Costed: the costing beats a quote, and the item's own flags join its type's in order.
    const costed = yield* costedSpec("slotted");
    yield* quote(costed.specId, "tray");
    expect(yield* flagIds(costed.specId)).toEqual(slotted);
    yield* giveOwn(costed.specId, own);
    expect(yield* flagIds(costed.specId)).toEqual([...slotted, own]);

    // Quoted, not costed: its latest quote says.
    const quoted = yield* fixtures.spec(customerCode);
    yield* quote(quoted.specId, "tray");
    yield* quote(quoted.specId, "pad");
    expect(yield* flagIds(quoted.specId)).toEqual([pad]);
    yield* giveOwn(quoted.specId, pad);
    expect(yield* flagIds(quoted.specId)).toEqual([pad]);

    // Neither: its style's layout says, unless the style's sizes are typed in by hand.
    const styled = yield* fixtures.spec(customerCode);
    const flute = zz("").slice(0, 6);
    yield* sql`INSERT INTO flutes (code, description) VALUES (${flute}, 'ZZ flute')`;
    const [style] = yield* sql<{ id: number }>`
          INSERT INTO styles (style_no, flute_code, description, blank_layout)
          VALUES (${zz("S")}, ${flute}, 'ZZ tray style', 'tray')
          RETURNING id
        `;
    yield* sql`UPDATE spec_versions SET style_id = ${style!.id} WHERE id = ${styled.specVersionId}`;
    expect(yield* flagIds(styled.specId)).toEqual([tray]);
    yield* sql`UPDATE styles SET dims_mode = 'manual' WHERE id = ${style!.id}`;
    expect(yield* flagIds(styled.specId)).toEqual([]);

    // Nothing says what these are: an item with no versions, a deleted one, one that
    // never was, and none at all. They get their own flags at most, never a null.
    const [versionless] = yield* sql<{ id: number }>`
          INSERT INTO specs (item_no, customer_code) VALUES (${zz("V")}, ${customerCode})
          RETURNING id
        `;
    expect(yield* flagIds(versionless!.id)).toEqual([]);
    yield* giveOwn(versionless!.id, own);
    expect(yield* flagIds(versionless!.id)).toEqual([own]);
    const [deleted] = yield* sql<{ id: number }>`
          INSERT INTO specs (item_no, customer_code) VALUES (${zz("D")}, ${customerCode})
          RETURNING id
        `;
    yield* giveOwn(deleted!.id, own);
    yield* sql`DELETE FROM specs WHERE id = ${deleted!.id}`;
    const missing = 2_000_000_000;
    for (const specId of [deleted!.id, missing, null]) {
      expect(yield* flagIds(specId)).toEqual([]);
      expect(yield* flagIds(specId, "slotted")).toEqual(slotted);
    }

    // A type passed in (the quotes list) beats the item's; one with no flags gives none.
    expect(yield* flagIds(costed.specId, "pad")).toEqual([pad, own]);
    expect(yield* flagIds(quoted.specId, "tray")).toEqual([pad, tray]);
    expect(yield* flagIds(versionless!.id, "tray")).toEqual([tray, own]);
    expect(yield* flagIds(costed.specId, "zz_no_such_type")).toEqual([own]);
  });

  it.rolledBack(
    "refuses unknown flags, and changes by staff without setup or item rights",
    function* () {
      const spec = yield* costedSpec("pad");
      yield* rpc
        .setItemTypeFlags({ itemType: "pad", flagIds: [2_000_000_000] })
        .pipe(refusedAs("NotFound"));
      // Anyone signed in reads the flags (every list shows them).
      const setup = yield* rpc.listItemFlags().pipe(asRoles(["shopfloor"]));
      expect(setup.flags.length).toBeGreaterThan(0);
      yield* rpc
        .saveItemFlag({ name: zz("F"), colour: "red" })
        .pipe(asRoles(["shopfloor"]), refusedAs("Forbidden"));
      yield* rpc
        .setSpecFlags({ specNo: spec.specNo, flagIds: [] })
        .pipe(asRoles(["shopfloor"]), refusedAs("Forbidden"));
    },
  );
});
