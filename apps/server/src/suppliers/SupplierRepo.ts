import {
  AlreadyExists,
  type CreateSupplierAddressInput,
  type CreateSupplierContactInput,
  type CreateSupplierInput,
  type CurrentUser,
  InvalidState,
  type ListSuppliersInput,
  NotFound,
  type RenameSupplierInput,
  Supplier,
  SupplierAddress,
  SupplierContact,
  type UnknownReference,
  type UpdateSupplierAddressInput,
  type UpdateSupplierContactInput,
  type UpdateSupplierInput,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { withPin } from "../shared/addressPin.ts";
import { References } from "../shared/index.ts";
import { refuseChanged } from "../shared/openedWith.ts";

const decodeSuppliers = Schema.decodeUnknownEffect(Schema.Array(Supplier));
const decodeContacts = Schema.decodeUnknownEffect(Schema.Array(SupplierContact));
const decodeAddresses = Schema.decodeUnknownEffect(Schema.Array(SupplierAddress));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeNumbers = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ number: Schema.Int })),
);

/** List paging: `limit` defaults to 100 and is capped at 500. */
const pageOf = (input: { readonly limit?: number; readonly offset?: number }) => ({
  limit: Math.min(input.limit ?? 100, 500),
  offset: input.offset ?? 0,
});

const snake = (key: string) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/**
 * The given fields of a patch as `snake_case` columns (field names map 1:1 to columns), except
 * a map `location`, stored as `latitude` and `longitude`.
 */
const columnsOf = (
  patch: { readonly [key: string]: unknown },
  omit: ReadonlyArray<string> = [],
): Record<string, unknown> => {
  const columns: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || omit.includes(key)) continue;
    if (key === "location") {
      const point = value as { readonly lat: number; readonly lng: number } | null;
      columns.latitude = point?.lat ?? null;
      columns.longitude = point?.lng ?? null;
    } else columns[snake(key)] = value;
  }
  return columns;
};

const LOCATION = `CASE WHEN latitude IS NULL THEN NULL
       ELSE json_build_object('lat', latitude::float8, 'lng', longitude::float8) END`;

const notFound = (entity: string, key: string | number) =>
  new NotFound({ entity, key: String(key) });

/** Supplier accounts, their contacts and numbered order / collection addresses. */
export class SupplierRepo extends Context.Service<
  SupplierRepo,
  {
    readonly list: (input: ListSuppliersInput) => Effect.Effect<ReadonlyArray<Supplier>>;
    readonly get: (code: string) => Effect.Effect<Supplier, NotFound>;
    readonly create: (
      input: CreateSupplierInput,
    ) => Effect.Effect<Supplier, AlreadyExists | UnknownReference, CurrentUser>;
    readonly update: (
      input: UpdateSupplierInput,
    ) => Effect.Effect<Supplier, InvalidState | NotFound | UnknownReference>;
    /** Change the code; foreign keys cascade it to every record that uses it. */
    readonly rename: (
      input: RenameSupplierInput,
    ) => Effect.Effect<Supplier, NotFound | AlreadyExists>;

    readonly listContacts: (input: {
      readonly supplierCode: string;
      readonly limit?: number;
      readonly offset?: number;
    }) => Effect.Effect<ReadonlyArray<SupplierContact>, NotFound>;
    readonly createContact: (
      input: CreateSupplierContactInput,
    ) => Effect.Effect<SupplierContact, NotFound>;
    readonly updateContact: (
      input: UpdateSupplierContactInput,
    ) => Effect.Effect<SupplierContact, InvalidState | NotFound>;
    readonly deleteContact: (id: number) => Effect.Effect<void, NotFound | InvalidState>;

    readonly listAddresses: (input: {
      readonly supplierCode: string;
      readonly includeInactive?: boolean;
      readonly limit?: number;
      readonly offset?: number;
    }) => Effect.Effect<ReadonlyArray<SupplierAddress>, NotFound>;
    readonly createAddress: (
      input: CreateSupplierAddressInput,
    ) => Effect.Effect<SupplierAddress, NotFound>;
    readonly updateAddress: (
      input: UpdateSupplierAddressInput,
    ) => Effect.Effect<SupplierAddress, InvalidState | NotFound>;
    /** Refused once a purchase order uses the address. */
    readonly deleteAddress: (id: number) => Effect.Effect<void, NotFound | InvalidState>;
  }
>()("rl-one/SupplierRepo") {
  static readonly layer = Layer.effect(
    SupplierRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;

      const selectSupplier = sql`
        SELECT code, name, address_lines AS "addressLines", city, region, country, postcode,
               ${sql.literal(LOCATION)} AS location, phone, fax, email,
               po_email AS "poEmail", currency_code AS "currencyCode", tax_code AS "taxCode",
               is_outworker AS "isOutworker", board_min_msf::float8 AS "boardMinMsf",
               board_small_order_premium::float8 AS "boardSmallOrderPremium",
               board_tolerance_pct::float8 AS "boardTolerancePct",
               board_lead_days AS "boardLeadDays",
               board_cover_weeks::float8 AS "boardCoverWeeks",
               board_max_cover_weeks::float8 AS "boardMaxCoverWeeks",
               board_breaks_per_order AS "boardBreaksPerOrder",
               buyer_code AS "buyerCode", home_import AS "homeImport",
               default_nominal AS "defaultNominal", payment_terms AS "paymentTerms",
               (SELECT nullif(trim(concat_ws(' ', c.forename, c.surname)), '')
                FROM supplier_contacts c
                WHERE c.supplier_code = suppliers.code AND c.is_main) AS "mainContactName",
               notes, inactive, created_at AS "createdAt",
               updated_at AS "updatedAt"
        FROM suppliers
      `;
      const selectContact = sql`
        SELECT id, supplier_code AS "supplierCode", surname, forename, salutation,
               job_title AS "jobTitle", phone, mobile, fax, email, contact_code AS "contactCode",
               is_main AS "isMain", is_remittance AS "isRemittance",
               gets_purchase_orders AS "getsPurchaseOrders",
               gets_quote_requests AS "getsQuoteRequests", notes, created_at AS "createdAt"
        FROM supplier_contacts
      `;
      const selectAddress = sql`
        SELECT id, supplier_code AS "supplierCode", number, name, address_lines AS "addressLines",
               city, region, country, postcode, ${sql.literal(LOCATION)} AS location, phone, active
        FROM supplier_addresses
      `;

      const findSupplier = (code: string) =>
        sql`${selectSupplier} WHERE code = ${code}`.pipe(
          Effect.flatMap(decodeSuppliers),
          Effect.map((rows) => rows[0]),
          Effect.orDie,
        );
      const findContact = (id: number) =>
        sql`${selectContact} WHERE id = ${id}`.pipe(
          Effect.flatMap(decodeContacts),
          Effect.map((rows) => rows[0]),
          Effect.orDie,
        );
      const findAddress = (id: number) =>
        sql`${selectAddress} WHERE id = ${id}`.pipe(
          Effect.flatMap(decodeAddresses),
          Effect.map((rows) => rows[0]),
          Effect.orDie,
        );
      const insertId = (table: string, row: Record<string, unknown>) =>
        sql`INSERT INTO ${sql(table)} ${sql.insert(row)} RETURNING id`.pipe(
          Effect.flatMap(decodeIds),
          Effect.map((rows) => rows[0]!.id),
          Effect.orDie,
        );

      /** Fails unless the supplier exists; with `lock`, holds its row until commit. */
      const ensureSupplier = Effect.fn("SupplierRepo.ensureSupplier")(function* (
        code: string,
        lock = false,
      ) {
        const rows = yield* (
          lock
            ? sql`SELECT code FROM suppliers WHERE code = ${code} FOR UPDATE`
            : sql`SELECT code FROM suppliers WHERE code = ${code}`
        ).pipe(Effect.orDie);
        if (rows.length === 0) return yield* notFound("Supplier", code);
      });

      const checkCodes = Effect.fn("SupplierRepo.checkCodes")(function* (fields: {
        readonly currencyCode?: string;
        readonly taxCode?: string | null;
        readonly buyerCode?: string | null;
      }) {
        yield* references.checkAll([
          ["currencyCode", "currency", fields.currencyCode],
          ["taxCode", "tax_code", fields.taxCode],
          ["buyerCode", "buyer", fields.buyerCode],
        ]);
      });

      const list = Effect.fn("SupplierRepo.list")(function* (input: ListSuppliersInput) {
        const { limit, offset } = pageOf(input);
        const where = [];
        if (input.search?.trim()) {
          const pattern = `%${input.search.trim().replace(/[\\%_]/g, "\\$&")}%`;
          where.push(
            sql`(code ILIKE ${pattern} OR name ILIKE ${pattern} OR postcode ILIKE ${pattern})`,
          );
        }
        if (input.isOutworker !== undefined) where.push(sql`is_outworker = ${input.isOutworker}`);
        if (input.inactive !== undefined) where.push(sql`inactive = ${input.inactive}`);
        if (input.buyerCode !== undefined) where.push(sql`buyer_code = ${input.buyerCode}`);
        return yield* sql`
          ${selectSupplier}
          WHERE ${sql.and(where)}
          ORDER BY created_at DESC, code
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodeSuppliers), Effect.orDie);
      });

      const get = Effect.fn("SupplierRepo.get")(function* (code: string) {
        const supplier = yield* findSupplier(code);
        if (!supplier) return yield* notFound("Supplier", code);
        return supplier;
      });

      const create = Effect.fn("SupplierRepo.create")(function* (input: CreateSupplierInput) {
        yield* checkCodes(input);
        const createdBy = yield* actorId;
        yield* sql`INSERT INTO suppliers ${sql.insert({ ...columnsOf(input), created_by: createdBy })}`.pipe(
          Effect.catchIf(
            (error) => error.reason._tag === "UniqueViolation",
            () => new AlreadyExists({ entity: "Supplier", key: input.code }),
          ),
          Effect.catchTag("SqlError", Effect.die),
        );
        return (yield* findSupplier(input.code))!;
      });

      const update = Effect.fn("SupplierRepo.update")(
        function* (input: UpdateSupplierInput) {
          yield* ensureSupplier(input.code, true);
          const current = yield* get(input.code);
          yield* refuseChanged({ entity: "Supplier", key: input.code }, input, current);
          yield* checkCodes(input);
          const columns = columnsOf(withPin(input, current), ["code", "opened"]);
          if (Object.keys(columns).length === 0) return current;
          yield* sql`
            UPDATE suppliers SET ${sql.update(columns)}, updated_at = now()
            WHERE code = ${input.code}
          `;
          return yield* get(input.code);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const rename = Effect.fn("SupplierRepo.rename")(
        function* (input: RenameSupplierInput) {
          const rows =
            yield* sql`SELECT code FROM suppliers WHERE code = ${input.code} FOR UPDATE`.pipe(
              Effect.orDie,
            );
          if (rows.length === 0) return yield* notFound("Supplier", input.code);
          if (input.newCode !== input.code) {
            yield* sql`
              UPDATE suppliers SET code = ${input.newCode}, updated_at = now()
              WHERE code = ${input.code}
            `.pipe(
              Effect.catchIf(
                (error) => error.reason._tag === "UniqueViolation",
                () => new AlreadyExists({ entity: "Supplier", key: input.newCode }),
              ),
            );
          }
          return (yield* findSupplier(input.newCode))!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const listContacts = Effect.fn("SupplierRepo.listContacts")(function* (input: {
        readonly supplierCode: string;
        readonly limit?: number;
        readonly offset?: number;
      }) {
        yield* ensureSupplier(input.supplierCode);
        const { limit, offset } = pageOf(input);
        return yield* sql`
          ${selectContact} WHERE supplier_code = ${input.supplierCode}
          ORDER BY is_main DESC, surname, forename, id
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodeContacts), Effect.orDie);
      });

      /** Clears the main mark from the supplier's other contacts (before one takes it). */
      const clearMain = (supplierCode: string, exceptId: number | null) =>
        sql`
          UPDATE supplier_contacts SET is_main = false
          WHERE supplier_code = ${supplierCode} AND is_main AND id IS DISTINCT FROM ${exceptId}
        `.pipe(Effect.orDie);

      const createContact = Effect.fn("SupplierRepo.createContact")(
        function* (input: CreateSupplierContactInput) {
          // Locking the supplier serialises who becomes its main contact.
          yield* ensureSupplier(input.supplierCode, true);
          if (input.isMain) yield* clearMain(input.supplierCode, null);
          const id = yield* insertId("supplier_contacts", columnsOf(input));
          return (yield* findContact(id))!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const updateContact = Effect.fn("SupplierRepo.updateContact")(
        function* (input: UpdateSupplierContactInput) {
          const [owner] = yield* sql<{ readonly supplierCode: string }>`
            SELECT supplier_code AS "supplierCode" FROM supplier_contacts WHERE id = ${input.id}
          `.pipe(Effect.orDie);
          if (!owner) return yield* notFound("SupplierContact", input.id);
          if (input.isMain) {
            yield* ensureSupplier(owner.supplierCode, true);
            yield* clearMain(owner.supplierCode, input.id);
          }
          yield* sql`SELECT id FROM supplier_contacts WHERE id = ${input.id} FOR UPDATE`;
          const current = yield* findContact(input.id);
          if (!current) return yield* notFound("SupplierContact", input.id);
          const about = { entity: "SupplierContact", key: String(input.id) };
          yield* refuseChanged(about, input, current);
          const columns = columnsOf(input, ["id", "opened"]);
          if (Object.keys(columns).length > 0) {
            yield* sql`UPDATE supplier_contacts SET ${sql.update(columns)} WHERE id = ${input.id}`.pipe(
              Effect.orDie,
            );
          }
          return (yield* findContact(input.id))!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const deleteContact = Effect.fn("SupplierRepo.deleteContact")(function* (id: number) {
        const rows = yield* sql`DELETE FROM supplier_contacts WHERE id = ${id} RETURNING id`.pipe(
          Effect.catchIf(
            (error) => error.reason._tag === "ConstraintError",
            () =>
              new InvalidState({
                entity: "SupplierContact",
                key: String(id),
                message: "The contact is still referenced",
              }),
          ),
          Effect.catchTag("SqlError", Effect.die),
        );
        if (rows.length === 0) return yield* notFound("SupplierContact", id);
      });

      const listAddresses = Effect.fn("SupplierRepo.listAddresses")(function* (input: {
        readonly supplierCode: string;
        readonly includeInactive?: boolean;
        readonly limit?: number;
        readonly offset?: number;
      }) {
        yield* ensureSupplier(input.supplierCode);
        const { limit, offset } = pageOf(input);
        return yield* sql`
          ${selectAddress}
          WHERE supplier_code = ${input.supplierCode} AND (${input.includeInactive ?? false} OR active)
          ORDER BY number
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodeAddresses), Effect.orDie);
      });

      const createAddress = Effect.fn("SupplierRepo.createAddress")(
        function* (input: CreateSupplierAddressInput) {
          // Locking the supplier serialises numbering of its addresses.
          yield* ensureSupplier(input.supplierCode, true);
          const [next] = yield* sql`
            SELECT coalesce(max(number), 0) + 1 AS number FROM supplier_addresses
            WHERE supplier_code = ${input.supplierCode}
          `.pipe(Effect.flatMap(decodeNumbers), Effect.orDie);
          const id = yield* insertId("supplier_addresses", {
            ...columnsOf(input),
            number: next!.number,
          });
          return (yield* findAddress(id))!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const updateAddress = Effect.fn("SupplierRepo.updateAddress")(
        function* (input: UpdateSupplierAddressInput) {
          yield* sql`SELECT id FROM supplier_addresses WHERE id = ${input.id} FOR UPDATE`;
          const address = yield* findAddress(input.id);
          if (!address) return yield* notFound("SupplierAddress", input.id);
          const about = { entity: "SupplierAddress", key: String(input.id) };
          yield* refuseChanged(about, input, address);
          const columns = columnsOf(withPin(input, address), ["id", "opened"]);
          if (Object.keys(columns).length === 0) return address;
          yield* sql`UPDATE supplier_addresses SET ${sql.update(columns)} WHERE id = ${input.id}`;
          return (yield* findAddress(input.id))!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const deleteAddress = Effect.fn("SupplierRepo.deleteAddress")(function* (id: number) {
        const rows = yield* sql`DELETE FROM supplier_addresses WHERE id = ${id} RETURNING id`.pipe(
          Effect.catchIf(
            (error) => error.reason._tag === "ConstraintError",
            () =>
              new InvalidState({
                entity: "SupplierAddress",
                key: String(id),
                message: "A purchase order uses this address; make it inactive instead",
              }),
          ),
          Effect.catchTag("SqlError", Effect.die),
        );
        if (rows.length === 0) return yield* notFound("SupplierAddress", id);
      });

      return SupplierRepo.of({
        rename,
        list,
        get,
        create,
        update,
        listContacts,
        createContact,
        updateContact,
        deleteContact,
        listAddresses,
        createAddress,
        updateAddress,
        deleteAddress,
      });
    }),
  );
}
