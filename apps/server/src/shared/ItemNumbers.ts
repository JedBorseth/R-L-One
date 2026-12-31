import {
  type CustomerCode,
  CustomerNotFound,
  ItemPrefixTaken,
  isCustomerItemPrefix,
  itemNumber,
  NO_CUSTOMER_PREFIX,
  suggestItemPrefix,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decodePrefixes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ prefix: Schema.String })),
);
const decodeOwners = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ customerCode: Schema.String })),
);
const decodeCustomers = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      name: Schema.String,
      prefix: Schema.NullOr(Schema.String),
      accountPrefix: Schema.NullOr(Schema.String),
    }),
  ),
);
const decodeNumbers = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ n: Schema.Int })));
const decodeDrafts = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, n: Schema.Int })),
);

/** The letters an account code starts with (`accountPrefix` in the domain, in SQL). */
const ACCOUNT_PREFIX = `nullif(substring(code from '^([A-Z]{2,5})[0-9]*$'), '${NO_CUSTOMER_PREFIX}')`;

/**
 * Hands out item numbers (docs/departures.md, "Item numbers"). Quotes and items
 * share them: a customer's letters (`customers.item_prefix`) and its own count from 1000
 * (`customers.next_item_no`). Letters belong to one customer: no other has them as its own or
 * on its items or quotes. Picking and checking letters holds a transaction-wide advisory lock,
 * so two customers never take the same ones at once; the unique index is the backstop.
 *
 * Call everything that hands out a number inside the transaction that writes it: a rollback
 * then gives the number back.
 */
export class ItemNumbers extends Context.Service<
  ItemNumbers,
  {
    /**
     * Checks letters staff typed for a customer: trimmed and upper-cased, "" or null clears
     * (`null`), otherwise two to five letters, not XXX, not another customer's.
     */
    readonly checkPrefix: (
      input: string | null,
      customerCode: string,
    ) => Effect.Effect<string | null, ValidationFailed | ItemPrefixTaken>;
    /** The letters the customer's next number takes, without keeping anything. */
    readonly previewPrefix: (customerCode: CustomerCode) => Effect.Effect<string, CustomerNotFound>;
    /**
     * The customer's next new number (CPP1001), past any an item or quote already has. A
     * customer with no letters keeps the ones picked: those its account code starts with, else
     * some suggested from its name.
     */
    readonly next: (customerCode: string) => Effect.Effect<string>;
    /**
     * The next free version of an item, counting its quotes' versions too, so a decimal names
     * one design whether it was quoted, made or both. Holds the item until the transaction ends.
     */
    readonly nextVersion: (itemNo: string) => Effect.Effect<number>;
    /**
     * The customer's draft quotes take its new letters and keep their number. Sent, won and
     * lost quotes keep theirs, as do requotes, which carry the number they were first sent on.
     */
    readonly followCustomer: (customerCode: string, prefix: string) => Effect.Effect<void>;
    /**
     * Checks a number staff typed to renumber item `specId` of `customerCode` to, at each of
     * the item's versions: no other item, part or quote has it and no other item had it (told
     * first, as the more particular), then that its letters are no other customer's. Holds the letters until the transaction ends.
     */
    readonly checkRenumber: (input: {
      readonly itemNo: string;
      readonly specId: number;
      readonly customerCode: string;
      readonly versionNos: ReadonlyArray<number>;
    }) => Effect.Effect<void, ValidationFailed | ItemPrefixTaken>;
  }
>()("rl-one/shared/ItemNumbers") {
  static readonly make = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const lock = sql`SELECT pg_advisory_xact_lock(hashtext('rl-one:item-prefixes'))`.pipe(
      Effect.orDie,
    );

    /** The customer (other than `customerCode`) that uses `prefix`, if any. */
    const ownerOf = (prefix: string, customerCode: string) =>
      sql`
        SELECT code AS "customerCode" FROM customers
        WHERE item_prefix = ${prefix} AND code <> ${customerCode}
        UNION ALL
        SELECT customer_code FROM specs
        WHERE substring(item_no from '^[A-Z]+') = ${prefix} AND customer_code <> ${customerCode}
        UNION ALL
        SELECT customer_code FROM quotes
        WHERE coalesce(substring(item_no from '^[A-Z]+'), quote_code) = ${prefix}
          AND customer_code IS NOT NULL AND customer_code <> ${customerCode}
        LIMIT 1
      `.pipe(
        Effect.flatMap(decodeOwners),
        Effect.map((rows) => rows[0]?.customerCode),
        Effect.orDie,
      );

    /** All letters another customer uses, or will by default from its account code. */
    const takenBy = (customerCode: string) =>
      sql`
        SELECT coalesce(item_prefix, ${sql.literal(ACCOUNT_PREFIX)}) AS prefix FROM customers
        WHERE code <> ${customerCode}
          AND coalesce(item_prefix, ${sql.literal(ACCOUNT_PREFIX)}) IS NOT NULL
        UNION
        SELECT substring(item_no from '^[A-Z]+') FROM specs
        WHERE item_no ~ '^[A-Z]' AND customer_code <> ${customerCode}
        UNION
        SELECT coalesce(substring(item_no from '^[A-Z]+'), quote_code) FROM quotes
        WHERE coalesce(substring(item_no from '^[A-Z]+'), quote_code) IS NOT NULL
          AND customer_code IS NOT NULL AND customer_code <> ${customerCode}
      `.pipe(
        Effect.flatMap(decodePrefixes),
        Effect.map((rows) => new Set(rows.map((r) => r.prefix))),
        Effect.orDie,
      );

    const customerOf = (customerCode: string) =>
      sql`
        SELECT name, item_prefix AS prefix, ${sql.literal(ACCOUNT_PREFIX)} AS "accountPrefix"
        FROM customers WHERE code = ${customerCode}
      `.pipe(
        Effect.flatMap(decodeCustomers),
        Effect.map((rows) => rows[0]),
        Effect.orDie,
      );

    const checkPrefix = Effect.fn("ItemNumbers.checkPrefix")(function* (
      input: string | null,
      customerCode: string,
    ) {
      const prefix = (input ?? "").trim().toUpperCase();
      if (prefix === "") return null;
      if (prefix === NO_CUSTOMER_PREFIX) {
        return yield* new ValidationFailed({
          message: "XXX is kept for quotes with no customer: pick other letters",
        });
      }
      if (!isCustomerItemPrefix(prefix)) {
        return yield* new ValidationFailed({
          message: "The item letters are two to five letters, like CPP",
        });
      }
      yield* lock;
      // Letters the customer already has stay its own, even with one of its items moved away.
      if ((yield* customerOf(customerCode))?.prefix === prefix) return prefix;
      const owner = yield* ownerOf(prefix, customerCode);
      if (owner !== undefined) {
        return yield* new ItemPrefixTaken({ itemPrefix: prefix, customerCode: owner });
      }
      return prefix;
    });

    /** The customer's letters: saved, else its account code's, else suggested from its name. */
    const resolve = Effect.fn("ItemNumbers.resolve")(function* (customerCode: string) {
      const customer = yield* customerOf(customerCode);
      if (!customer || customer.prefix !== null) return customer?.prefix ?? null;
      if (
        customer.accountPrefix !== null &&
        (yield* ownerOf(customer.accountPrefix, customerCode)) === undefined
      ) {
        return customer.accountPrefix;
      }
      return suggestItemPrefix(customer.name, yield* takenBy(customerCode));
    });

    const previewPrefix = Effect.fn("ItemNumbers.previewPrefix")(function* (
      customerCode: CustomerCode,
    ) {
      const exists = yield* customerOf(customerCode);
      if (!exists) return yield* new CustomerNotFound({ code: customerCode });
      return (yield* resolve(customerCode)) ?? NO_CUSTOMER_PREFIX;
    });

    /** The customer's letters, picked and saved the first time they are needed. */
    const prefixOf = Effect.fn("ItemNumbers.prefixOf")(function* (customerCode: string) {
      const saved = (yield* customerOf(customerCode))?.prefix;
      if (saved) return saved;
      yield* lock;
      const prefix = yield* resolve(customerCode);
      if (prefix === null) {
        return yield* Effect.die(`No item letters left for customer ${customerCode}`);
      }
      yield* sql`
        UPDATE customers SET item_prefix = ${prefix}
        WHERE code = ${customerCode} AND item_prefix IS NULL
      `.pipe(Effect.orDie);
      return prefix;
    });

    // A number an item had before it was renumbered is not given to another.
    const inUse = (itemNo: string) =>
      sql`
        SELECT 1 FROM specs WHERE item_no = ${itemNo}
        UNION ALL SELECT 1 FROM quotes WHERE item_no = ${itemNo} OR reference = ${itemNo}
        UNION ALL SELECT 1 FROM spec_former_item_nos WHERE former_item_no = ${itemNo}
        LIMIT 1
      `.pipe(
        Effect.map((rows) => rows.length > 0),
        Effect.orDie,
      );

    const next = Effect.fn("ItemNumbers.next")(function* (customerCode: string) {
      const prefix = yield* prefixOf(customerCode);
      for (;;) {
        const [row] = yield* sql`
          UPDATE customers SET next_item_no = next_item_no + 1 WHERE code = ${customerCode}
          RETURNING next_item_no - 1 AS n
        `.pipe(Effect.flatMap(decodeNumbers), Effect.orDie);
        const itemNo = `${prefix}${row!.n}`;
        if (!(yield* inUse(itemNo))) return itemNo;
      }
    });

    const nextVersion = Effect.fn("ItemNumbers.nextVersion")(function* (itemNo: string) {
      yield* sql`
        SELECT pg_advisory_xact_lock(hashtext('rl-one:item-version'), hashtext(${itemNo}))
      `.pipe(Effect.orDie);
      const [row] = yield* sql`
        SELECT 1 + greatest(
          (SELECT max(v.version_no) FROM spec_versions v JOIN specs s ON s.id = v.spec_id
           WHERE s.item_no = ${itemNo}),
          (SELECT max(item_version) FROM quotes WHERE item_no = ${itemNo})) AS n
      `.pipe(Effect.flatMap(decodeNumbers), Effect.orDie);
      let version = row!.n;
      // An old item can be numbered like another's version (MSL5.3 beside MSL5).
      while (yield* inUse(itemNumber(itemNo, version))) version += 1;
      return version;
    });

    const followCustomer = Effect.fn("ItemNumbers.followCustomer")(function* (
      customerCode: string,
      prefix: string,
    ) {
      const drafts = yield* sql`
        SELECT id, substring(item_no from '[0-9]+$')::int AS n FROM quotes
        WHERE customer_code = ${customerCode} AND status = 'draft' AND requote_of_id IS NULL
          -- An old quote keeps the number its letter gave it.
          AND spec_id IS NULL AND ai_source_file IS NULL
          -- One that rebuilds an item is that item's next version, whatever its letters.
          AND rebuild_spec_version_id IS NULL AND substring(item_no from '^[A-Z]+') <> ${prefix}
        ORDER BY id FOR UPDATE
      `.pipe(Effect.flatMap(decodeDrafts), Effect.orDie);
      for (const draft of drafts) {
        const same = `${prefix}${draft.n}`;
        const itemNo = (yield* inUse(same)) ? yield* next(customerCode) : same;
        yield* sql`UPDATE quotes SET item_no = ${itemNo} WHERE id = ${draft.id}`.pipe(Effect.orDie);
      }
    });

    const checkRenumber = Effect.fn("ItemNumbers.checkRenumber")(function* (input: {
      readonly itemNo: string;
      readonly specId: number;
      readonly customerCode: string;
      readonly versionNos: ReadonlyArray<number>;
    }) {
      const { itemNo, specId, customerCode } = input;
      if (itemNo.startsWith(NO_CUSTOMER_PREFIX)) {
        return yield* new ValidationFailed({
          message: "XXX is kept for quotes with no customer: pick other letters",
        });
      }
      yield* lock;
      const numbers = input.versionNos.map((v) => itemNumber(itemNo, v));
      const [taken] = yield* sql<{ what: string; number: string }>`
        SELECT 'item' AS what, item_no AS number FROM specs
        WHERE item_no IN ${sql.in(numbers)} AND id <> ${specId}
        UNION ALL
        SELECT 'item', former_item_no FROM spec_former_item_nos
        WHERE former_item_no IN ${sql.in(numbers)} AND spec_id <> ${specId}
        UNION ALL
        SELECT 'part', p.part_no FROM parts p
        WHERE p.part_no IN ${sql.in(numbers)}
          AND NOT EXISTS (SELECT 1 FROM spec_versions v
                          WHERE v.id = p.spec_version_id AND v.spec_id = ${specId})
        UNION ALL
        SELECT 'quote', reference FROM quotes
        WHERE item_no = ${itemNo} OR reference IN ${sql.in(numbers)}
        LIMIT 1
      `.pipe(Effect.orDie);
      if (taken) {
        const had = taken.what === "item" ? "Another item has or had" : `A ${taken.what} has`;
        return yield* new ValidationFailed({
          message: `${had} the number ${taken.number}: pick another`,
        });
      }
      const letters = /^[A-Z]+/.exec(itemNo)?.[0];
      if (letters !== undefined && (yield* customerOf(customerCode))?.prefix !== letters) {
        const owner = yield* ownerOf(letters, customerCode);
        if (owner !== undefined) {
          return yield* new ItemPrefixTaken({ itemPrefix: letters, customerCode: owner });
        }
      }
    });

    return ItemNumbers.of({
      checkPrefix,
      previewPrefix,
      next,
      nextVersion,
      followCustomer,
      checkRenumber,
    });
  });

  static readonly layer = Layer.effect(ItemNumbers, ItemNumbers.make);
}
