import {
  type CustomerCode,
  CustomerNotFound,
  isCustomerQuoteCode,
  NO_CUSTOMER_QUOTE_CODE,
  QuoteCodeTaken,
  suggestQuoteCode,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decodeCodes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String })),
);
const decodeOwners = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ customerCode: Schema.String })),
);
const decodeCustomers = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ name: Schema.String, quoteCode: Schema.NullOr(Schema.String) })),
);

/**
 * Customers' quote codes: the three letters on their quote numbers (docs/quoting.md, "Quote
 * numbers"). A code belongs to one customer: no other customer has it as its code or on its
 * quotes. Picking and checking codes holds a transaction-wide advisory lock, so two
 * customers never take the same letters at once; the unique index on `customers.quote_code`
 * is the backstop.
 */
export class QuoteCodes extends Context.Service<
  QuoteCodes,
  {
    /**
     * Checks letters staff typed for a customer: trimmed and upper-cased, "" or null clears
     * (`null`), otherwise three letters, not XXX, not another customer's.
     */
    readonly check: (
      input: string | null,
      customerCode: string,
    ) => Effect.Effect<string | null, ValidationFailed | QuoteCodeTaken>;
    /**
     * The letters a quote for this customer takes (XXX with none): its quote code, else the
     * letters on its latest quote, else one suggested from its name. A customer without a
     * code keeps the one picked, so its quotes stay on the same letters. Call it in the
     * quote's transaction.
     */
    readonly forQuote: (customerCode: string | null) => Effect.Effect<string>;
    /** What `forQuote` would give the customer's next quote, without keeping anything. */
    readonly preview: (customerCode: CustomerCode) => Effect.Effect<string, CustomerNotFound>;
    /** The customer's draft quotes take its new letters; other quotes keep theirs. */
    readonly followCustomer: (customerCode: string, code: string) => Effect.Effect<void>;
  }
>()("rl-one/shared/QuoteCodes") {
  static readonly layer = Layer.effect(
    QuoteCodes,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const lock = sql`SELECT pg_advisory_xact_lock(hashtext('rl-one:quote-codes'))`.pipe(
        Effect.orDie,
      );

      /** The customer (other than `customerCode`) that uses `code`, if any. */
      const ownerOf = (code: string, customerCode: string) =>
        sql`
          SELECT code AS "customerCode" FROM customers
          WHERE quote_code = ${code} AND code <> ${customerCode}
          UNION ALL
          SELECT customer_code FROM quotes
          WHERE quote_code = ${code} AND customer_code IS NOT NULL AND customer_code <> ${customerCode}
          LIMIT 1
        `.pipe(
          Effect.flatMap(decodeOwners),
          Effect.map((rows) => rows[0]?.customerCode),
          Effect.orDie,
        );

      /** Every code another customer uses. */
      const takenBy = (customerCode: string) =>
        sql`
          SELECT quote_code AS code FROM customers
          WHERE quote_code IS NOT NULL AND code <> ${customerCode}
          UNION
          SELECT quote_code FROM quotes
          WHERE quote_code IS NOT NULL AND customer_code IS NOT NULL AND customer_code <> ${customerCode}
        `.pipe(
          Effect.flatMap(decodeCodes),
          Effect.map((rows) => new Set(rows.map((r) => r.code))),
          Effect.orDie,
        );

      const check = Effect.fn("QuoteCodes.check")(function* (
        input: string | null,
        customerCode: string,
      ) {
        const code = (input ?? "").trim().toUpperCase();
        if (code === "") return null;
        if (code === NO_CUSTOMER_QUOTE_CODE) {
          return yield* new ValidationFailed({
            message: "XXX is kept for quotes with no customer: pick other letters",
          });
        }
        if (!isCustomerQuoteCode(code)) {
          return yield* new ValidationFailed({
            message: "The quote code is three letters, like CPP",
          });
        }
        yield* lock;
        const owner = yield* ownerOf(code, customerCode);
        if (owner !== undefined) {
          return yield* new QuoteCodeTaken({ quoteCode: code, customerCode: owner });
        }
        return code;
      });

      /** The code for the customer's next quote, and whether the customer already has it. */
      const resolve = Effect.fn("QuoteCodes.resolve")(function* (customerCode: string) {
        const [customer] = yield* sql`
          SELECT name, quote_code AS "quoteCode" FROM customers WHERE code = ${customerCode}
        `.pipe(Effect.flatMap(decodeCustomers), Effect.orDie);
        if (!customer) return undefined;
        if (customer.quoteCode !== null) return { code: customer.quoteCode, saved: true };
        const [latest] = yield* sql`
          SELECT quote_code AS code FROM quotes
          WHERE customer_code = ${customerCode} AND quote_code IS NOT NULL
            AND quote_code <> ${NO_CUSTOMER_QUOTE_CODE}
          ORDER BY id DESC LIMIT 1
        `.pipe(Effect.flatMap(decodeCodes), Effect.orDie);
        const taken = yield* takenBy(customerCode);
        if (latest && !taken.has(latest.code)) return { code: latest.code, saved: false };
        const suggested = suggestQuoteCode(customer.name, taken);
        return suggested === null ? undefined : { code: suggested, saved: false };
      });

      const forQuote = Effect.fn("QuoteCodes.forQuote")(function* (customerCode: string | null) {
        if (customerCode === null) return NO_CUSTOMER_QUOTE_CODE;
        yield* lock;
        const found = yield* resolve(customerCode);
        if (!found) return NO_CUSTOMER_QUOTE_CODE;
        if (!found.saved) {
          yield* sql`
            UPDATE customers SET quote_code = ${found.code}
            WHERE code = ${customerCode} AND quote_code IS NULL
          `.pipe(Effect.orDie);
        }
        return found.code;
      });

      const preview = Effect.fn("QuoteCodes.preview")(function* (customerCode: CustomerCode) {
        const found = yield* resolve(customerCode);
        if (found) return found.code;
        const exists = yield* sql`SELECT 1 FROM customers WHERE code = ${customerCode}`.pipe(
          Effect.orDie,
        );
        if (exists.length === 0) return yield* new CustomerNotFound({ code: customerCode });
        return NO_CUSTOMER_QUOTE_CODE;
      });

      const followCustomer = Effect.fn("QuoteCodes.followCustomer")(function* (
        customerCode: string,
        code: string,
      ) {
        yield* sql`
          UPDATE quotes SET quote_code = ${code}
          WHERE customer_code = ${customerCode} AND status = 'draft'
            AND quote_code IS NOT NULL AND quote_code <> ${code}
        `.pipe(Effect.orDie);
      });

      return QuoteCodes.of({ check, forQuote, preview, followCustomer });
    }),
  );
}
