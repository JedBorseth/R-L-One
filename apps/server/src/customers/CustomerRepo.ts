import {
  type CreateCustomerInput,
  type CurrentUser,
  Customer,
  type CustomerCode,
  CustomerCodeTaken,
  CustomerNotFound,
  CustomerSummary,
  InvalidState,
  type ListCustomersInput,
  type QuoteCodeTaken,
  type RenameCustomerInput,
  type UnknownReference,
  type UpdateCustomerInput,
  type ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { QuoteCodes, References } from "../shared/index.ts";
import { columnsOf, containsPattern, pageOf } from "./sqlHelpers.ts";

const decodeCustomers = Schema.decodeUnknownEffect(Schema.Array(Customer));
const decodeSummaries = Schema.decodeUnknownEffect(Schema.Array(CustomerSummary));
const decodeCodes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String, accountType: Schema.String })),
);

type AccountFields = Omit<UpdateCustomerInput, "code" | "name">;

/**
 * Customer and prospect accounts. Written against the generic `SqlClient`, so the same
 * code runs on the Cloudflare worker (Hyperdrive) and in Node tests.
 */
export class CustomerRepo extends Context.Service<
  CustomerRepo,
  {
    readonly list: (input: ListCustomersInput) => Effect.Effect<ReadonlyArray<CustomerSummary>>;
    readonly get: (code: CustomerCode) => Effect.Effect<Customer, CustomerNotFound>;
    readonly create: (
      input: CreateCustomerInput,
    ) => Effect.Effect<
      Customer,
      CustomerCodeTaken | UnknownReference | ValidationFailed | QuoteCodeTaken,
      CurrentUser
    >;
    readonly update: (
      input: UpdateCustomerInput,
    ) => Effect.Effect<
      Customer,
      CustomerNotFound | UnknownReference | ValidationFailed | QuoteCodeTaken
    >;
    /** Change the code; foreign keys cascade it to every record that uses it. */
    readonly rename: (
      input: RenameCustomerInput,
    ) => Effect.Effect<Customer, CustomerNotFound | CustomerCodeTaken>;
    readonly convertProspect: (
      code: CustomerCode,
    ) => Effect.Effect<Customer, CustomerNotFound | InvalidState>;
    /**
     * Fails unless the account exists. With `lock`, holds the account row until the
     * transaction ends (to number its delivery addresses safely).
     */
    readonly ensureExists: (
      code: CustomerCode,
      lock?: boolean,
    ) => Effect.Effect<void, CustomerNotFound>;
  }
>()("rl-one/CustomerRepo") {
  static readonly layer = Layer.effect(
    CustomerRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;
      const quoteCodes = yield* QuoteCodes;

      const select = sql`
        SELECT code, name, account_type AS "accountType", address_lines AS "addressLines",
               city, region, country, postcode, phone, fax, email, rep_code AS "repCode",
               sales_coordinator_code AS "salesCoordinatorCode", area_code AS "areaCode",
               classification_code AS "classificationCode", market_code AS "marketCode",
               sector_code AS "sectorCode", enquiry_source_code AS "enquirySourceCode",
               delivery_code AS "deliveryCode", zone_code AS "zoneCode", tax_code AS "taxCode",
               currency_code AS "currencyCode", delivery_instructions AS "deliveryInstructions",
               delivery_restrictions AS "deliveryRestrictions",
               credit_limit::float8 AS "creditLimit", credit_status AS "creditStatus",
               tax_number AS "taxNumber", email_invoices AS "emailInvoices",
               payment_terms AS "paymentTerms", alt_code AS "altCode",
               quote_code AS "quoteCode", notes, inactive,
               json_build_object(
                 'lastContactOn', (SELECT max(a.occurred_on)::text FROM customer_activities a
                                   WHERE a.customer_code = customers.code),
                 'lastQuoteOn', (SELECT max(v.created_at)::date::text
                                 FROM specs s JOIN spec_versions v ON v.spec_id = s.id
                                 WHERE s.customer_code = customers.code),
                 'lastOrderOn', (SELECT max(o.order_date)::text FROM sales_orders o
                                 WHERE o.customer_code = customers.code),
                 'noFurtherContact', no_further_contact,
                 'lapsedReasonCode', lapsed_reason_code
               ) AS sales,
               created_at AS "createdAt", updated_at AS "updatedAt"
        FROM customers
      `;

      const find = (code: string) =>
        sql`${select} WHERE code = ${code}`.pipe(
          Effect.flatMap(decodeCustomers),
          Effect.map((rows) => rows[0]),
          Effect.orDie,
        );

      /** Every code a create or update names must be an active reference code. */
      const checkCodes = Effect.fn("CustomerRepo.checkCodes")(function* (fields: AccountFields) {
        yield* references.check("repCode", "rep", fields.repCode);
        yield* references.check(
          "salesCoordinatorCode",
          "sales_coordinator",
          fields.salesCoordinatorCode,
        );
        yield* references.check("areaCode", "area", fields.areaCode);
        yield* references.check("classificationCode", "classification", fields.classificationCode);
        yield* references.check("marketCode", "market", fields.marketCode);
        yield* references.check("sectorCode", "sector", fields.sectorCode);
        yield* references.check("enquirySourceCode", "enquiry_source", fields.enquirySourceCode);
        yield* references.check("deliveryCode", "delivery_code", fields.deliveryCode);
        yield* references.check("zoneCode", "zone", fields.zoneCode);
        yield* references.check("taxCode", "tax_code", fields.taxCode);
        yield* references.check("currencyCode", "currency", fields.currencyCode);
        yield* references.check("lapsedReasonCode", "lapsed_reason", fields.lapsedReasonCode);
      });

      /** Account fields (and `name`, `accountType`) as columns. */
      const accountColumns = (input: AccountFields & { readonly [key: string]: unknown }) =>
        columnsOf(input, ["code"]);

      const list = Effect.fn("CustomerRepo.list")(function* (input: ListCustomersInput) {
        const { limit, offset } = pageOf(input);
        const where = [];
        if (input.search?.trim()) {
          const pattern = containsPattern(input.search);
          where.push(
            sql`(code ILIKE ${pattern} OR name ILIKE ${pattern} OR postcode ILIKE ${pattern})`,
          );
        }
        if (input.accountType) where.push(sql`account_type = ${input.accountType}`);
        if (input.repCode) where.push(sql`rep_code = ${input.repCode}`);
        if (input.inactive !== undefined) where.push(sql`inactive = ${input.inactive}`);
        return yield* sql`
          SELECT code, name, account_type AS "accountType", postcode, phone,
                 rep_code AS "repCode", credit_status AS "creditStatus", inactive,
                 created_at AS "createdAt"
          FROM customers
          WHERE ${sql.and(where)}
          ORDER BY created_at DESC, code
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodeSummaries), Effect.orDie);
      });

      const get = Effect.fn("CustomerRepo.get")(function* (code: CustomerCode) {
        const customer = yield* find(code);
        if (!customer) return yield* new CustomerNotFound({ code });
        return customer;
      });

      const create = Effect.fn("CustomerRepo.create")(
        function* (input: CreateCustomerInput) {
          yield* checkCodes(input);
          const createdBy = yield* actorId;
          const columns = accountColumns(input);
          if (input.quoteCode !== undefined) {
            columns.quote_code = yield* quoteCodes.check(input.quoteCode, input.code);
          }
          yield* sql`INSERT INTO customers ${sql.insert({ code: input.code, ...columns, created_by: createdBy })}`.pipe(
            Effect.catchIf(
              (error) => error.reason._tag === "UniqueViolation",
              () => new CustomerCodeTaken({ code: input.code }),
            ),
          );
          return (yield* find(input.code))!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const update = Effect.fn("CustomerRepo.update")(
        function* (input: UpdateCustomerInput) {
          yield* checkCodes(input);
          const columns = accountColumns(input);
          const quoteCode =
            input.quoteCode === undefined
              ? undefined
              : yield* quoteCodes.check(input.quoteCode, input.code);
          if (quoteCode !== undefined) columns.quote_code = quoteCode;
          if (Object.keys(columns).length > 0) {
            yield* sql`
              UPDATE customers SET ${sql.update(columns)}, updated_at = now()
              WHERE code = ${input.code}
            `;
          }
          const customer = yield* find(input.code);
          if (!customer) return yield* new CustomerNotFound({ code: input.code });
          if (quoteCode) yield* quoteCodes.followCustomer(input.code, quoteCode);
          return customer;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const rename = Effect.fn("CustomerRepo.rename")(
        function* (input: RenameCustomerInput) {
          const rows =
            yield* sql`SELECT code FROM customers WHERE code = ${input.code} FOR UPDATE`.pipe(
              Effect.orDie,
            );
          if (rows.length === 0) return yield* new CustomerNotFound({ code: input.code });
          if (input.newCode !== input.code) {
            yield* sql`
              UPDATE customers SET code = ${input.newCode}, updated_at = now()
              WHERE code = ${input.code}
            `.pipe(
              Effect.catchIf(
                (error) => error.reason._tag === "UniqueViolation",
                () => new CustomerCodeTaken({ code: input.newCode }),
              ),
            );
          }
          return (yield* find(input.newCode))!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const convertProspect = Effect.fn("CustomerRepo.convertProspect")(
        function* (code: CustomerCode) {
          const rows = yield* sql`
            SELECT code, account_type AS "accountType" FROM customers WHERE code = ${code}
            FOR UPDATE
          `.pipe(Effect.flatMap(decodeCodes), Effect.orDie);
          const [row] = rows;
          if (!row) return yield* new CustomerNotFound({ code });
          if (row.accountType !== "prospect") {
            return yield* new InvalidState({
              entity: "Customer",
              key: code,
              message: "The account is already a customer",
            });
          }
          yield* sql`
            UPDATE customers SET account_type = 'customer', updated_at = now() WHERE code = ${code}
          `.pipe(Effect.orDie);
          return (yield* find(code))!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const ensureExists = Effect.fn("CustomerRepo.ensureExists")(function* (
        code: CustomerCode,
        lock = false,
      ) {
        const rows = yield* (
          lock
            ? sql`SELECT code FROM customers WHERE code = ${code} FOR UPDATE`
            : sql`SELECT code FROM customers WHERE code = ${code}`
        ).pipe(Effect.orDie);
        if (rows.length === 0) return yield* new CustomerNotFound({ code });
      });

      return CustomerRepo.of({ list, get, create, update, rename, convertProspect, ensureExists });
    }),
  );
}
