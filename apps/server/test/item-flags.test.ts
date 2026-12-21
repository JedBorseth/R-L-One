import { expect, layer } from "@effect/vitest";
import { ItemFlagRpcs, SpecRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { ItemFlagHandlers } from "../src/item-flags/handlers.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

/**
 * Item flags (Setup > Item flags; Trello card 70). Flags and what each type gets are
 * company-wide, so every test that changes them runs `rolledBack`: other test files listing
 * specs at the same time never see the change.
 */

const clients = Effect.gen(function* () {
  return {
    flags: yield* RpcTest.makeClient(ItemFlagRpcs),
    specs: yield* RpcTest.makeClient(SpecRpcs),
  };
});

/** A spec costed as `quoteType` (its version's `spec_costings` row). */
const costedSpec = (quoteType: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const customerCode = yield* fixtures.customer(zz("C"));
    const spec = yield* fixtures.spec(customerCode);
    yield* sql`
      INSERT INTO spec_costings (spec_version_id, quote_type, inputs)
      VALUES (${spec.specVersionId}, ${quoteType}, '{}'::jsonb)
    `;
    return { ...spec, customerCode };
  });

layer(testLayer(Layer.mergeAll(ItemFlagHandlers, SpecHandlers)))("item flags", (it) => {
  it.effect("starts with the shop's Trello labels on their quote sheet types", () =>
    Effect.gen(function* () {
      const { flags } = yield* clients;
      const setup = yield* flags.listItemFlags();
      const byName = (name: string) => setup.flags.find((f) => f.name === name);
      expect(byName("Box")?.colour).toBe("yellow");
      expect(byName("Pad")?.colour).toBe("pink");
      expect(byName("Die Cut")?.colour).toBe("green");
      expect(byName("Partition")?.colour).toBe("blue");
      expect(byName("Laminated")?.colour).toBe("purple");
      const typeFlags = (type: string) =>
        setup.types.find((t) => t.itemType === type)?.flagIds ?? [];
      expect(typeFlags("slotted")).toContain(byName("Box")?.id);
      expect(typeFlags("pad")).toContain(byName("Pad")?.id);
      expect(typeFlags("partition")).toContain(byName("Partition")?.id);
    }),
  );

  it.effect("adds, renames and deletes flags; names are unique ignoring case", () =>
    rolledBack(
      Effect.gen(function* () {
        const { flags } = yield* clients;
        const name = zz("F");
        const added = yield* flags.saveItemFlag({ name, colour: "teal" });
        expect(added).toMatchObject({ name, colour: "teal" });
        // Two flags may share a colour, not a name.
        const other = yield* flags.saveItemFlag({ name: zz("F"), colour: "teal" });
        expect(other.colour).toBe("teal");
        const clash = yield* flags
          .saveItemFlag({ name: name.toLowerCase(), colour: "red" })
          .pipe(Effect.flip);
        expect(clash._tag).toBe("AlreadyExists");
        const renamed = yield* flags.saveItemFlag({
          id: added.id,
          name: `${name}X`,
          colour: "red",
        });
        expect(renamed).toMatchObject({ id: added.id, name: `${name}X`, colour: "red" });
        yield* flags.deleteItemFlag({ id: added.id });
        const setup = yield* flags.listItemFlags();
        expect(setup.flags.some((f) => f.id === added.id)).toBe(false);
        const gone = yield* flags.deleteItemFlag({ id: added.id }).pipe(Effect.flip);
        expect(gone._tag).toBe("NotFound");
      }),
    ),
  );

  it.effect("flags an item with its type's flags and its own, on the catalogue too", () =>
    rolledBack(
      Effect.gen(function* () {
        const { flags, specs } = yield* clients;
        const kit = yield* flags.saveItemFlag({ name: zz("K"), colour: "orange" });
        const extra = yield* flags.saveItemFlag({ name: zz("E"), colour: "orange" });
        yield* flags.setItemTypeFlags({ itemType: "kitting", flagIds: [kit.id] });
        const spec = yield* costedSpec("kitting");

        const before = yield* flags.getSpecFlags({ specNo: spec.specNo });
        expect(before).toEqual({ itemType: "kitting", typeFlagIds: [kit.id], extraFlagIds: [] });

        yield* flags.setSpecFlags({ specNo: spec.specNo, flagIds: [extra.id, extra.id] });
        const after = yield* flags.getSpecFlags({ specNo: spec.specNo });
        expect(after.extraFlagIds).toEqual([extra.id]);

        const [row] = yield* specs.listSpecs({ customerCode: spec.customerCode });
        expect(row?.flagIds).toEqual([kit.id, extra.id].sort((a, b) => a - b));

        // Taking the flag off the type takes it off the item; its own flag stays.
        yield* flags.setItemTypeFlags({ itemType: "kitting", flagIds: [] });
        const [again] = yield* specs.listSpecs({ customerCode: spec.customerCode });
        expect(again?.flagIds).toEqual([extra.id]);

        // Deleting a flag takes it off every item.
        yield* flags.deleteItemFlag({ id: extra.id });
        const [last] = yield* specs.listSpecs({ customerCode: spec.customerCode });
        expect(last?.flagIds).toEqual([]);
      }),
    ),
  );

  it.effect("takes an item without a costing or quote as its style's layout", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { flags } = yield* clients;
        const customerCode = yield* fixtures.customer(zz("C"));
        const spec = yield* fixtures.spec(customerCode);
        expect((yield* flags.getSpecFlags({ specNo: spec.specNo })).itemType).toBeNull();
        const flute = zz("").slice(0, 6);
        yield* sql`INSERT INTO flutes (code, description) VALUES (${flute}, 'ZZ flute')`;
        const [style] = yield* sql<{ id: number }>`
          INSERT INTO styles (style_no, flute_code, description, blank_layout)
          VALUES (${zz("S")}, ${flute}, 'ZZ pad style', 'pad')
          RETURNING id
        `;
        yield* sql`UPDATE spec_versions SET style_id = ${style!.id} WHERE id = ${spec.specVersionId}`;
        expect((yield* flags.getSpecFlags({ specNo: spec.specNo })).itemType).toBe("pad");
      }),
    ),
  );

  it.effect("refuses unknown flags, and changes by staff without setup or item rights", () =>
    rolledBack(
      Effect.gen(function* () {
        const { flags } = yield* clients;
        const spec = yield* costedSpec("pad");
        const unknown = yield* flags
          .setItemTypeFlags({ itemType: "pad", flagIds: [2_000_000_000] })
          .pipe(Effect.flip);
        expect(unknown._tag).toBe("NotFound");
        // Anyone signed in reads the flags (every list shows them).
        const setup = yield* flags.listItemFlags().pipe(asRoles(["shopfloor"]));
        expect(setup.flags.length).toBeGreaterThan(0);
        const refused = yield* flags
          .saveItemFlag({ name: zz("F"), colour: "red" })
          .pipe(asRoles(["shopfloor"]), Effect.flip);
        expect(refused._tag).toBe("Forbidden");
        const notOnItem = yield* flags
          .setSpecFlags({ specNo: spec.specNo, flagIds: [] })
          .pipe(asRoles(["shopfloor"]), Effect.flip);
        expect(notOnItem._tag).toBe("Forbidden");
      }),
    ),
  );
});
