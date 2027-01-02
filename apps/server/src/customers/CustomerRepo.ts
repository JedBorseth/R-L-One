import {
  businessDate,
  type ConvertProspectInput,
  type CreateCustomerInput,
  type CurrentUser,
  Customer,
  type CustomerCode,
  CustomerCodeTaken,
  CustomerListSummary,
  CustomerNotFound,
  CustomerOnboarding,
  CustomerSummary,
  countryOfRegion,
  type customerSorts,
  InvalidState,
  type ItemPrefixTaken,
  type ListCustomersInput,
  type OnboardingCheck,
  type PageCustomersInput,
  ProspectChecksMissing,
  type RecordOnboardingCheckInput,
  type RenameCustomerInput,
  regionCountryMismatch,
  regionProblem,
  type UnknownReference,
  type UpdateCustomerInput,
  ValidationFailed,
} from "@rl-one/domain";
import { pipelineStages } from "@rl-one/domain/literals";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { actorId } from "../shared/Actor.ts";
import { withPin } from "../shared/addressPin.ts";
import { ItemNumbers, References } from "../shared/index.ts";
import { refuseChanged } from "../shared/openedWith.ts";
import {
  blankLast,
  keysetPage,
  type ListPageOf,
  type SortKey,
  wordKeys,
} from "../shared/Paging.ts";
import { sameDaysLastMonth } from "../shared/sameDays.ts";
import { columnsOf, containsPattern, pageOf } from "./sqlHelpers.ts";

/** A customer row: the conversion time comes out of `json_build_object` as text. */
const CustomerRow = Schema.Struct({
  ...Customer.fields,
  onboarding: Schema.Struct({
    ...CustomerOnboarding.fields,
    convertedAt: Schema.NullOr(Schema.DateFromString),
  }),
});
const decodeCustomers = (rows: unknown) =>
  Schema.decodeUnknownEffect(Schema.Array(CustomerRow))(rows).pipe(
    Effect.map((decoded) => decoded.map((row) => new Customer(row))),
  );
const decodeSummaries = Schema.decodeUnknownEffect(Schema.Array(CustomerSummary));
const decodeListSummary = Schema.decodeUnknownEffect(CustomerListSummary);

/** The last time anyone was in touch with the account, from its contact log. */
const LAST_CONTACT_ON = `(SELECT max(a.occurred_on) FROM customer_activities a
                           WHERE a.customer_code = customers.code)`;
/** When the account's earliest open CRM task is due. */
const NEXT_FOLLOW_UP_ON = `(SELECT min(t.due_on) FROM crm_tasks t
                             WHERE t.customer_code = customers.code AND t.completed_at IS NULL)`;
/** What stands for a day in the sort keys of an account without one, which is listed last. */
const NO_DAY = "9999-12-31";

/** What is wrong with a customer's tax code where it is billed (`CustomerSummary.taxProblem`). */
const TAX_PROBLEM = `(CASE WHEN customers.account_type <> 'prospect' THEN
  (tax_code_problem(customers.tax_code, customers.region, customers.country)).problem END)`;

/** How `pageCustomers` orders each sort; the code makes every account unique. */
const codeKey: SortKey<CustomerSummary> = { sql: "code", type: "text", value: (c) => c.code };
const customerSortKeys: Record<
  (typeof customerSorts)[number],
  ReadonlyArray<SortKey<CustomerSummary>>
> = {
  code: [codeKey],
  name: [...wordKeys<CustomerSummary>("name", (c) => c.name), codeKey],
  accountType: [{ sql: "account_type", type: "text", value: (c) => c.accountType }, codeKey],
  // In pipeline order, then accounts with no stage.
  stage: [
    blankLast("pipeline_stage IS NULL", (c) => c.pipelineStage === null),
    {
      sql: `coalesce(array_position(ARRAY[${pipelineStages.map((s) => `'${s}'`).join(",")}]::text[], pipeline_stage), ${pipelineStages.length + 1})`,
      type: "int",
      value: (c) =>
        c.pipelineStage === null
          ? pipelineStages.length + 1
          : pipelineStages.indexOf(c.pipelineStage) + 1,
    },
    codeKey,
  ],
  rep: [...wordKeys<CustomerSummary>("coalesce(rep_code, '')", (c) => c.repCode ?? ""), codeKey],
  city: [...wordKeys<CustomerSummary>("city", (c) => c.city), codeKey],
  lastContact: [
    blankLast(`${LAST_CONTACT_ON} IS NULL`, (c) => c.lastContactOn === null),
    {
      sql: `coalesce(${LAST_CONTACT_ON}, '${NO_DAY}')`,
      type: "date",
      value: (c) => c.lastContactOn ?? NO_DAY,
    },
    codeKey,
  ],
  nextFollowUp: [
    blankLast(`${NEXT_FOLLOW_UP_ON} IS NULL`, (c) => c.nextFollowUpOn === null),
    {
      sql: `coalesce(${NEXT_FOLLOW_UP_ON}, '${NO_DAY}')`,
      type: "date",
      value: (c) => c.nextFollowUpOn ?? NO_DAY,
    },
    codeKey,
  ],
  status: [{ sql: "inactive", type: "boolean", value: (c) => c.inactive }, codeKey],
  // To the millisecond, as the row carries it.
  createdAt: [
    {
      sql: "date_trunc('milliseconds', created_at)",
      type: "timestamptz",
      value: (c) => c.createdAt.toISOString(),
    },
    codeKey,
  ],
};
/** The order the list starts in: customers before prospects, the newest of each first. */
const customersFirst: ReadonlyArray<SortKey<CustomerSummary>> = [
  {
    sql: "(account_type = 'prospect')",
    type: "boolean",
    value: (c) => c.accountType === "prospect",
  },
  ...customerSortKeys.createdAt.map((key) => ({ ...key, desc: true })),
];
const decodeProspects = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      accountType: Schema.String,
      newCustomerForm: Schema.Boolean,
      creditApplication: Schema.Boolean,
    }),
  ),
);

/** The columns that record each check. */
const checkColumns: Record<OnboardingCheck, { readonly on: string; readonly by: string }> = {
  new_customer_form: { on: "new_customer_form_on", by: "new_customer_form_by" },
  credit_application: { on: "credit_application_on", by: "credit_application_by" },
};

type AccountFields = Omit<UpdateCustomerInput, "code" | "name" | "moveFollowUps">;

/**
 * Customer and prospect accounts. Written against the generic `SqlClient`, so the same
 * code runs on the Cloudflare worker (Hyperdrive) and in Node tests.
 */
export class CustomerRepo extends Context.Service<
  CustomerRepo,
  {
    readonly list: (input: ListCustomersInput) => Effect.Effect<ReadonlyArray<CustomerSummary>>;
    readonly page: (input: PageCustomersInput) => Effect.Effect<ListPageOf<CustomerSummary>>;
    readonly summary: () => Effect.Effect<CustomerListSummary>;
    readonly get: (code: CustomerCode) => Effect.Effect<Customer, CustomerNotFound>;
    readonly create: (
      input: CreateCustomerInput,
    ) => Effect.Effect<
      Customer,
      CustomerCodeTaken | UnknownReference | ValidationFailed | ItemPrefixTaken,
      CurrentUser
    >;
    readonly update: (
      input: UpdateCustomerInput,
    ) => Effect.Effect<
      Customer,
      CustomerNotFound | InvalidState | UnknownReference | ValidationFailed | ItemPrefixTaken
    >;
    /** Change the code; foreign keys cascade it to every record that uses it. */
    readonly rename: (
      input: RenameCustomerInput,
    ) => Effect.Effect<Customer, CustomerNotFound | CustomerCodeTaken>;
    /**
     * Prospect to customer, optionally under a new code. Refuses while a check is missing
     * unless the input overrides it, and records who converted it and whether they did.
     */
    readonly convertProspect: (
      input: ConvertProspectInput,
    ) => Effect.Effect<
      Customer,
      | CustomerNotFound
      | InvalidState
      | CustomerCodeTaken
      | ProspectChecksMissing
      | UnknownReference,
      CurrentUser
    >;
    /** Record (or clear) when the new customer form or credit application came in. */
    readonly recordCheck: (
      input: RecordOnboardingCheckInput,
    ) => Effect.Effect<Customer, CustomerNotFound, CurrentUser>;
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
      const itemNumbers = yield* ItemNumbers;

      const select = sql`
        SELECT code, name, account_type AS "accountType", pipeline_stage AS "pipelineStage",
               address_lines AS "addressLines",
               city, region, country, postcode, phone, fax, email, rep_code AS "repCode",
               area_code AS "areaCode",
               classification_code AS "classificationCode", market_code AS "marketCode",
               sector_code AS "sectorCode", enquiry_source_code AS "enquirySourceCode",
               delivery_code AS "deliveryCode", zone_code AS "zoneCode", tax_code AS "taxCode",
               currency_code AS "currencyCode", delivery_instructions AS "deliveryInstructions",
               delivery_restrictions AS "deliveryRestrictions",
               delivery_method AS "deliveryMethod", delivery_window AS "deliveryWindow",
               freight_terms AS "freightTerms", call_ahead AS "callAhead",
               call_ahead_note AS "callAheadNote", carrier_name AS "carrierName",
               freight_bill_to AS "freightBillTo", freight_class AS "freightClass",
               notify_before_shipping AS "notifyBeforeShipping",
               invoice_before_shipping AS "invoiceBeforeShipping", driver_note AS "driverNote",
               email_proof_of_delivery AS "emailProofOfDelivery",
               signed_bol_required AS "signedBolRequired",
               CASE WHEN latitude IS NULL THEN NULL
                    ELSE json_build_object('lat', latitude::float8, 'lng', longitude::float8)
               END AS location,
               credit_limit::float8 AS "creditLimit", credit_status AS "creditStatus",
               tax_number AS "taxNumber", email_invoices AS "emailInvoices",
               payment_terms AS "paymentTerms", alt_code AS "altCode",
               home_or_export AS "homeOrExport", cash_account AS "cashAccount",
               apply_delivery_charge AS "applyDeliveryCharge", po_required AS "poRequired",
               prepay_orders AS "prepayOrders",
               (credit_status = 'pro_forma' AND (prepay_orders IS NULL OR (
                  SELECT count(*) FROM sales_orders o
                  WHERE o.customer_code = customers.code AND o.status <> 'cancelled')
                  < prepay_orders)) AS "prepaysNextOrder",
               item_prefix AS "itemPrefix", house_account AS "houseAccount", notes, inactive,
               merged_into_code AS "mergedInto",
               ARRAY(SELECT d.code FROM customers d WHERE d.merged_into_code = customers.code
                     ORDER BY d.code) AS "mergedFrom",
               json_build_object(
                 'lastContactOn', (SELECT max(a.occurred_on)::text FROM customer_activities a
                                   WHERE a.customer_code = customers.code),
                 -- Not an import nobody has checked, nor an item filled in again that was never
                 -- sent: neither is a quote somebody wrote for the customer.
                 'lastQuoteOn', (SELECT max(q.quote_date)::text FROM quotes q
                                 WHERE q.customer_code = customers.code
                                   AND (q.ai_converted_at IS NULL OR q.ai_reviewed_at IS NOT NULL)
                                   AND (q.rebuild_spec_version_id IS NULL OR EXISTS (
                                     SELECT 1 FROM quote_sends qs WHERE qs.quote_id = q.id))),
                 'lastOrderOn', (SELECT max(o.order_date)::text FROM sales_orders o
                                 WHERE o.customer_code = customers.code),
                 'noFurtherContact', no_further_contact,
                 'lapsedReasonCode', lapsed_reason_code,
                 'potentialValue', (SELECT coalesce(sum(s.potential_value), 0)::float8
                                    FROM specs s
                                    WHERE s.customer_code = customers.code AND NOT s.archived)
               ) AS sales,
               json_build_object(
                 'newCustomerForm', CASE WHEN new_customer_form_on IS NOT NULL THEN
                   json_build_object(
                     'receivedOn', new_customer_form_on::text,
                     'recordedBy', (SELECT u.name FROM auth_user u
                                    WHERE u.id = customers.new_customer_form_by)) END,
                 'creditApplication', CASE WHEN credit_application_on IS NOT NULL THEN
                   json_build_object(
                     'receivedOn', credit_application_on::text,
                     'recordedBy', (SELECT u.name FROM auth_user u
                                    WHERE u.id = customers.credit_application_by)) END,
                 'convertedAt', converted_at,
                 'convertedBy', (SELECT u.name FROM auth_user u
                                 WHERE u.id = customers.converted_by),
                 'convertedWithoutChecks', converted_without_checks
               ) AS onboarding,
               created_at AS "createdAt", updated_at AS "updatedAt"
        FROM customers
      `;

      const summarySelect = sql`
        SELECT code, name, account_type AS "accountType", pipeline_stage AS "pipelineStage",
               address_lines AS "addressLines",
               city, region, country, postcode, phone, rep_code AS "repCode",
               credit_status AS "creditStatus", area_code AS "areaCode",
               classification_code AS "classificationCode", market_code AS "marketCode",
               sector_code AS "sectorCode",
               cash_account AS "cashAccount", house_account AS "houseAccount", inactive,
               tax_code AS "taxCode", ${sql.literal(TAX_PROBLEM)} AS "taxProblem",
               tax_number AS "taxNumber", currency_code AS "currencyCode",
               payment_terms AS "paymentTerms", credit_limit::float8 AS "creditLimit",
               ${sql.literal(LAST_CONTACT_ON)}::text AS "lastContactOn",
               ${sql.literal(NEXT_FOLLOW_UP_ON)}::text AS "nextFollowUpOn",
               created_at AS "createdAt"
        FROM customers
      `;

      /** A duplicate merged into another account is on no list: its records are the survivor's. */
      const notMerged = sql`merged_into_code IS NULL`;

      const find = (code: string) =>
        sql`${select} WHERE code = ${code}`.pipe(
          Effect.flatMap(decodeCustomers),
          Effect.map((rows) => rows[0]),
          Effect.orDie,
        );

      /** Every code a create or update names must be an active reference code. */
      const checkCodes = Effect.fn("CustomerRepo.checkCodes")(function* (fields: AccountFields) {
        yield* references.checkAll([
          ["repCode", "rep", fields.repCode],
          ["areaCode", "area", fields.areaCode],
          ["classificationCode", "classification", fields.classificationCode],
          ["marketCode", "market", fields.marketCode],
          ["sectorCode", "sector", fields.sectorCode],
          ["enquirySourceCode", "enquiry_source", fields.enquirySourceCode],
          ["deliveryCode", "delivery_code", fields.deliveryCode],
          ["zoneCode", "zone", fields.zoneCode],
          ["taxCode", "tax_code", fields.taxCode],
          ["currencyCode", "currency", fields.currencyCode],
          ["lapsedReasonCode", "lapsed_reason", fields.lapsedReasonCode],
        ]);
      });

      /** Account fields (and `name`, `accountType`) as columns. */
      const accountColumns = (input: AccountFields & { readonly [key: string]: unknown }) =>
        columnsOf(input, ["code", "shipTo", "buyer", "moveFollowUps", "opened"]);

      /**
       * An account put on pro forma with no number of orders given keeps the one it has, or takes
       * the company's. Null is given only on purpose: every order.
       */
      const prepayDefault = Effect.fnUntraced(function* (
        input: Pick<AccountFields, "creditStatus" | "prepayOrders">,
        current: Pick<Customer, "creditStatus" | "prepayOrders"> | null,
      ) {
        if (
          input.creditStatus !== "pro_forma" ||
          input.prepayOrders !== undefined ||
          current?.creditStatus === "pro_forma" ||
          (current?.prepayOrders ?? null) !== null
        ) {
          return {};
        }
        const [company] = yield* sql<{ orders: number }>`
          SELECT prepay_orders_default AS orders FROM company_settings WHERE id
        `;
        return { prepay_orders: company!.orders };
      });

      /**
       * A province or state and the country it is in go together: a new account in a US state
       * with no country given is in the US (not the CA default), and a state given with the
       * other country is refused rather than taxed as the wrong one. So are two letters that are
       * no province or state ("BR", from a name cut short).
       */
      const placeCountry = (
        input: { readonly region?: string | undefined; readonly country?: string | undefined },
        creating: boolean,
      ) => {
        const region = input.region ?? "";
        const unknown = regionProblem(region, input.country ?? "");
        if (unknown !== null) return Effect.fail(new ValidationFailed({ message: unknown }));
        if (input.country === undefined) {
          return Effect.succeed(
            creating && countryOfRegion(region) === "US" ? { country: "US" } : {},
          );
        }
        const mismatch = regionCountryMismatch(region, input.country);
        return mismatch === null
          ? Effect.succeed({})
          : Effect.fail(new ValidationFailed({ message: mismatch }));
      };

      const list = Effect.fn("CustomerRepo.list")(function* (input: ListCustomersInput) {
        const { limit, offset } = pageOf(input);
        const where = [notMerged];
        if (input.search?.trim()) {
          const pattern = containsPattern(input.search);
          where.push(
            sql`(code ILIKE ${pattern} OR name ILIKE ${pattern} OR postcode ILIKE ${pattern})`,
          );
        }
        if (input.accountType) where.push(sql`account_type = ${input.accountType}`);
        if (input.repCode) where.push(sql`rep_code = ${input.repCode}`);
        if (input.inactive !== undefined) where.push(sql`inactive = ${input.inactive}`);
        if (input.houseAccount !== undefined) {
          where.push(sql`house_account = ${input.houseAccount}`);
        }
        return yield* sql`
          ${summarySelect}
          WHERE ${sql.and(where)}
          ORDER BY created_at DESC, code
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodeSummaries), Effect.orDie);
      });

      const page = Effect.fn("CustomerRepo.page")(function* (input: PageCustomersInput) {
        const where: Array<Statement.Fragment> = [notMerged];
        if (input.search?.trim()) {
          const pattern = containsPattern(input.search);
          where.push(
            // Each branch has a trigram index: code and name in `customers_search_trgm_idx`, the
            // whole address (postcode included) in `customers_address_trgm_idx`.
            sql`(code ILIKE ${pattern} OR name ILIKE ${pattern}
                 OR customer_address_text(address_lines, city, region, postcode) ILIKE ${pattern})`,
          );
        }
        if (input.accountTypes?.length) {
          where.push(sql`account_type IN ${sql.in(input.accountTypes)}`);
        }
        if (input.repCodes?.length) {
          where.push(sql`coalesce(rep_code, '') IN ${sql.in(input.repCodes)}`);
        }
        const analysis = [
          ["area_code", input.areaCodes],
          ["classification_code", input.classificationCodes],
          ["market_code", input.marketCodes],
          ["sector_code", input.sectorCodes],
        ] as const;
        for (const [column, codes] of analysis) {
          if (codes?.length) {
            where.push(sql`coalesce(${sql.literal(column)}, '') IN ${sql.in(codes)}`);
          }
        }
        if (input.creditStatuses?.length) {
          where.push(sql`credit_status IN ${sql.in(input.creditStatuses)}`);
        }
        if (input.pipelineStages?.length) {
          where.push(sql`coalesce(pipeline_stage, '') IN ${sql.in(input.pipelineStages)}`);
        }
        if (input.taxProblems?.length) {
          where.push(sql`${sql.literal(TAX_PROBLEM)} IN ${sql.in(input.taxProblems)}`);
        }
        if (input.inactive !== undefined) where.push(sql`inactive = ${input.inactive}`);
        const paging = keysetPage(
          sql,
          input.sort ? customerSortKeys[input.sort.by] : customersFirst,
          { after: input.after, limit: input.limit, flip: input.sort?.desc ?? false },
        );
        if (paging.where) where.push(paging.where);
        const rows = yield* sql`
          ${summarySelect}
          WHERE ${sql.and(where)}
          ORDER BY ${paging.orderBy}
          LIMIT ${paging.limit}
        `.pipe(Effect.flatMap(decodeSummaries), Effect.orDie);
        return paging.page(rows);
      });

      const summary = Effect.fn("CustomerRepo.summary")(function* () {
        const [row] = yield* sql`
          WITH months AS (
            SELECT to_char(date_trunc('month', now()) - make_interval(months => n), 'YYYY-MM')
                     AS month
            FROM generate_series(0, 11) AS n
          )
          SELECT
            count(*) FILTER (WHERE NOT inactive AND account_type <> 'prospect')::int AS active,
            count(*) FILTER (WHERE inactive)::int AS inactive,
            count(*) FILTER (WHERE NOT inactive AND account_type = 'prospect')::int
              AS prospects,
            count(*) FILTER (
              WHERE NOT inactive AND credit_status IN ('on_stop', 'limit_exceeded', 'refer')
            )::int AS attention,
            count(*) FILTER (WHERE NOT inactive AND credit_status = 'on_stop')::int AS "onStop",
            (SELECT json_agg(json_build_object('month', m.month, 'count', (
                      SELECT count(*)::int FROM customers n
                      WHERE to_char(n.created_at, 'YYYY-MM') = m.month
                    )) ORDER BY m.month)
             FROM months m) AS "newByMonth",
            (SELECT count(*)::int FROM customers n
             WHERE ${sameDaysLastMonth(sql, "n.created_at", businessDate())}) AS "newLastMonthToDate"
          FROM customers
          WHERE ${notMerged}
        `.pipe(Effect.orDie);
        return yield* decodeListSummary(row).pipe(Effect.orDie);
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
          const columns: Record<string, unknown> = {
            ...accountColumns(input),
            ...(yield* prepayDefault(input, null)),
            ...(yield* placeCountry(input, true)),
          };
          if (input.itemPrefix !== undefined) {
            columns.item_prefix = yield* itemNumbers.checkPrefix(input.itemPrefix, input.code);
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
          yield* sql`SELECT code FROM customers WHERE code = ${input.code} FOR UPDATE`;
          const current = yield* find(input.code);
          if (current) {
            yield* refuseChanged({ entity: "Customer", key: input.code }, input, {
              ...current,
              ...current.sales,
            });
          }
          if (current?.mergedInto) {
            return yield* new ValidationFailed({
              message: `${input.code} was merged into ${current.mergedInto}: change that account instead`,
            });
          }
          yield* checkCodes(input);
          yield* placeCountry(input, false);
          const columns: Record<string, unknown> = {
            ...accountColumns(withPin(input, current)),
            ...(yield* prepayDefault(input, current ?? null)),
          };
          const itemPrefix =
            input.itemPrefix === undefined
              ? undefined
              : yield* itemNumbers.checkPrefix(input.itemPrefix, input.code);
          if (itemPrefix !== undefined) columns.item_prefix = itemPrefix;
          if (input.houseAccount === true) {
            // At most one house account (a partial unique index backs this up).
            const [other] = yield* sql<{ code: string }>`
              SELECT code FROM customers WHERE house_account AND code <> ${input.code}
            `;
            if (other) {
              return yield* new ValidationFailed({
                message: `${other.code} is the house account; clear it there first`,
              });
            }
          }
          if (Object.keys(columns).length > 0) {
            yield* sql`
              UPDATE customers SET ${sql.update(columns)}, updated_at = now()
              WHERE code = ${input.code}
            `.pipe(
              Effect.catchIf(
                (error) => error.reason._tag === "UniqueViolation",
                () => new ValidationFailed({ message: "Another account is the house account" }),
              ),
            );
          }
          const customer = yield* find(input.code);
          if (!customer) return yield* new CustomerNotFound({ code: input.code });
          if (itemPrefix) yield* itemNumbers.followCustomer(input.code, itemPrefix);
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
        function* (input: ConvertProspectInput) {
          const { code } = input;
          yield* references.checkAll([
            ["taxCode", "tax_code", input.taxCode],
            ["currencyCode", "currency", input.currencyCode],
          ]);
          const rows = yield* sql`
            SELECT account_type AS "accountType",
                   new_customer_form_on IS NOT NULL AS "newCustomerForm",
                   credit_application_on IS NOT NULL AS "creditApplication"
            FROM customers WHERE code = ${code}
            FOR UPDATE
          `.pipe(Effect.flatMap(decodeProspects), Effect.orDie);
          const [row] = rows;
          if (!row) return yield* new CustomerNotFound({ code });
          if (row.accountType !== "prospect") {
            return yield* new InvalidState({
              entity: "Customer",
              key: code,
              message: "The account is already a customer",
            });
          }
          const merged = (yield* find(code))?.mergedInto;
          if (merged) {
            return yield* new InvalidState({
              entity: "Customer",
              key: code,
              message: `The account was merged into ${merged}`,
            });
          }
          const missing: Array<OnboardingCheck> = [];
          if (!row.newCustomerForm) missing.push("new_customer_form");
          if (!row.creditApplication) missing.push("credit_application");
          if (missing.length > 0 && input.overrideMissingChecks !== true) {
            return yield* new ProspectChecksMissing({ code, missing });
          }
          const newCode = input.newCode ?? code;
          const convertedBy = yield* actorId;
          const terms = columnsOf({ taxCode: input.taxCode, currencyCode: input.currencyCode });
          yield* sql`
            UPDATE customers
            SET code = ${newCode}, account_type = 'customer', pipeline_stage = NULL,
                converted_at = now(),
                converted_by = ${convertedBy},
                converted_without_checks = ${missing.length > 0}, updated_at = now()
            WHERE code = ${code}
          `.pipe(
            Effect.catchIf(
              (error) => error.reason._tag === "UniqueViolation",
              () => new CustomerCodeTaken({ code: newCode }),
            ),
          );
          if (Object.keys(terms).length > 0) {
            yield* sql`UPDATE customers SET ${sql.update(terms)} WHERE code = ${newCode}`;
          }
          return (yield* find(newCode))!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const recordCheck = Effect.fn("CustomerRepo.recordCheck")(
        function* (input: RecordOnboardingCheckInput) {
          const columns = checkColumns[input.check];
          const recordedBy = input.receivedOn === null ? null : yield* actorId;
          yield* sql`
            UPDATE customers
            SET ${sql.update({ [columns.on]: input.receivedOn, [columns.by]: recordedBy })},
                updated_at = now()
            WHERE code = ${input.code}
          `;
          const customer = yield* find(input.code);
          if (!customer) return yield* new CustomerNotFound({ code: input.code });
          return customer;
        },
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

      return CustomerRepo.of({
        list,
        page,
        summary,
        get,
        create,
        update,
        rename,
        convertProspect,
        recordCheck,
        ensureExists,
      });
    }),
  );
}
