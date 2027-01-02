import {
  Contact,
  type CreateContactInput,
  type CustomerCode,
  type UpdateContactInput,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { checkedBy } from "../shared/atOnce.ts";
import { refuseChanged } from "../shared/openedWith.ts";
import { invalidState, notFound } from "../shared/refusals.ts";
import { CustomerRepo } from "./CustomerRepo.ts";
import { columnsOf, firstId, pageOf } from "./sqlHelpers.ts";

const decodeContacts = Schema.decodeUnknownEffect(Schema.Array(Contact));

/** Customer contacts, keyed by surrogate id so a rename is an edit. */
export class ContactRepo extends Context.Service<ContactRepo>()("rl-one/ContactRepo", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const customers = yield* CustomerRepo;

    const select = sql`
        SELECT id, customer_code AS "customerCode", surname, forename, salutation,
               job_title AS "jobTitle", position, phone, mobile, fax, email, notes,
               exclude_from_mailshots AS "excludeFromMailshots",
               gets_invoices AS "getsInvoices", gets_acknowledgements AS "getsAcknowledgements",
               gets_pickup_notices AS "getsPickupNotices",
               gets_price_letters AS "getsPriceLetters", created_at AS "createdAt"
        FROM contacts
      `;

    const find = (id: number) =>
      sql`${select} WHERE id = ${id}`.pipe(
        Effect.flatMap(decodeContacts),
        Effect.map((rows) => rows[0]),
        Effect.orDie,
      );

    const list = Effect.fn("ContactRepo.list")(function* (input: {
      readonly customerCode: CustomerCode;
      readonly limit?: number;
      readonly offset?: number;
    }) {
      const { limit, offset } = pageOf(input);
      return yield* sql`
          ${select} WHERE customer_code = ${input.customerCode}
          ORDER BY surname, forename, id
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(
        Effect.flatMap(decodeContacts),
        Effect.orDie,
        checkedBy(customers.ensureExists(input.customerCode)),
      );
    });

    const create = Effect.fn("ContactRepo.create")(function* (input: CreateContactInput) {
      yield* customers.ensureExists(input.customerCode);
      const id = yield* firstId(
        sql`INSERT INTO contacts ${sql.insert(columnsOf(input))} RETURNING id`,
      ).pipe(Effect.orDie);
      return (yield* find(id))!;
    });

    const update = Effect.fn("ContactRepo.update")(
      function* (input: UpdateContactInput) {
        const key = String(input.id);
        yield* sql`SELECT id FROM contacts WHERE id = ${input.id} FOR UPDATE`;
        const contact = yield* find(input.id);
        if (!contact) return yield* notFound("Contact", key);
        yield* refuseChanged({ entity: "Contact", key }, input, contact);
        const columns = columnsOf(input, ["id", "opened"]);
        if (Object.keys(columns).length === 0) return contact;
        yield* sql`UPDATE contacts SET ${sql.update(columns)} WHERE id = ${input.id}`;
        return (yield* find(input.id))!;
      },
      sql.withTransaction,
      Effect.catchTag("SqlError", Effect.die),
    );

    const remove = Effect.fn("ContactRepo.remove")(function* (id: number) {
      const rows = yield* sql`DELETE FROM contacts WHERE id = ${id} RETURNING id`.pipe(
        // A spec still naming the contact blocks the delete.
        Effect.catchIf(
          (error) => error.reason._tag === "ConstraintError",
          () => invalidState("Contact", id, "The contact is named on an item"),
        ),
        Effect.catchTag("SqlError", Effect.die),
      );
      if (rows.length === 0) return yield* notFound("Contact", id);
    });

    return { list, create, update, remove };
  }),
}) {
  static readonly layer = Layer.effect(ContactRepo, ContactRepo.make);
}
