import {
  Customer,
  type CustomerCode,
  CustomerCodeTaken,
  CustomerNotFound,
} from "@orderline/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decodeCustomers = Schema.decodeUnknownEffect(Schema.Array(Customer));

/**
 * Customer persistence. Written against the generic `SqlClient`, so the same
 * code runs on the Cloudflare worker (Hyperdrive) and in Node tests.
 */
export class CustomerRepo extends Context.Service<
  CustomerRepo,
  {
    readonly list: Effect.Effect<ReadonlyArray<Customer>>;
    readonly get: (code: CustomerCode) => Effect.Effect<Customer, CustomerNotFound>;
    readonly create: (input: {
      readonly code: CustomerCode;
      readonly name: string;
    }) => Effect.Effect<Customer, CustomerCodeTaken>;
  }
>()("orderline/CustomerRepo") {}

export const CustomerRepoLive = Layer.effect(
  CustomerRepo,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    // Database failures are unexpected here: `orDie` turns them into defects so
    // each method's error channel matches the RPC contract.
    const list = sql`
      SELECT code, name, created_at AS "createdAt" FROM customers ORDER BY code
    `.pipe(Effect.flatMap(decodeCustomers), Effect.orDie, Effect.withSpan("CustomerRepo.list"));

    const get = Effect.fn("CustomerRepo.get")(function* (code: CustomerCode) {
      const rows = yield* sql`
        SELECT code, name, created_at AS "createdAt" FROM customers WHERE code = ${code}
      `.pipe(Effect.flatMap(decodeCustomers), Effect.orDie);
      const [customer] = rows;
      if (!customer) return yield* new CustomerNotFound({ code });
      return customer;
    });

    const create = Effect.fn("CustomerRepo.create")(function* (input: {
      readonly code: CustomerCode;
      readonly name: string;
    }) {
      const rows = yield* sql`
        INSERT INTO customers ${sql.insert({ code: input.code, name: input.name })}
        RETURNING code, name, created_at AS "createdAt"
      `.pipe(
        Effect.catchIf(
          (error) => error.reason._tag === "UniqueViolation",
          () => new CustomerCodeTaken({ code: input.code }),
        ),
        Effect.flatMap((rows) => Effect.orDie(decodeCustomers(rows))),
        Effect.catchTag("SqlError", Effect.die),
      );
      return rows[0]!;
    });

    return { list, get, create };
  }),
);
