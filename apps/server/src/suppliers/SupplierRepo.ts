import {
  AlreadyExists,
  type CreateSupplierAddressInput,
  type CreateSupplierContactInput,
  type CreateSupplierInput,
  type ListSuppliersInput,
  type RenameSupplierInput,
  Supplier,
  SupplierAddress,
  SupplierContact,
  type UpdateSupplierAddressInput,
  type UpdateSupplierContactInput,
  type UpdateSupplierInput,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import { columnsOf, containsPattern, pageOf } from "../customers/sqlHelpers.ts";
import { actorId } from "../shared/Actor.ts";
import { withPin } from "../shared/addressPin.ts";
import { checkedBy } from "../shared/atOnce.ts";
import { References } from "../shared/index.ts";
import { refuseChanged } from "../shared/openedWith.ts";
import { invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
import { given } from "../shared/sqlParts.ts";

const readSuppliers = rowsAs(Supplier);
const readContacts = rowsAs(SupplierContact);
const readAddresses = rowsAs(SupplierAddress);
const readIds = rowsOf({ id: Schema.Int });
const readNumbers = rowsOf({ number: Schema.Int });
const LOCATION = `CASE WHEN latitude IS NULL THEN NULL
       ELSE json_build_object('lat', latitude::float8, 'lng', longitude::float8) END`;

/** Supplier accounts, their contacts and numbered order / collection addresses. */
export class SupplierRepo extends Context.Service<SupplierRepo>()("rl-one/SupplierRepo", {
  make: Effect.gen(function* () {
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
        readSuppliers,
        Effect.map((rows) => rows[0]),
      );
    const findContact = (id: number) =>
      sql`${selectContact} WHERE id = ${id}`.pipe(
        readContacts,
        Effect.map((rows) => rows[0]),
      );
    const findAddress = (id: number) =>
      sql`${selectAddress} WHERE id = ${id}`.pipe(
        readAddresses,
        Effect.map((rows) => rows[0]),
      );
    const insertId = (table: string, row: Record<string, unknown>) =>
      sql`INSERT INTO ${sql(table)} ${sql.insert(row)} RETURNING id`.pipe(
        readIds,
        Effect.map((rows) => rows[0]!.id),
      );
    const unlessTaken =
      (code: string) =>
      <A>(write: Effect.Effect<A, SqlError>) =>
        write.pipe(
          Effect.catchIf(
            (error) => error.reason._tag === "UniqueViolation",
            () => Effect.fail(new AlreadyExists({ entity: "Supplier", key: code })),
          ),
        );
    /** Deletes a contact or an address; refused with `inUse` while something refers to it. */
    const remove = Effect.fn("SupplierRepo.remove")(function* (
      table: string,
      entity: string,
      id: number,
      inUse: string,
    ) {
      const rows = yield* sql`DELETE FROM ${sql(table)} WHERE id = ${id} RETURNING id`.pipe(
        Effect.catchIf(
          (error) => error.reason._tag === "ConstraintError",
          () => invalidState(entity, id, inUse),
        ),
        Effect.catchTag("SqlError", Effect.die),
      );
      if (rows.length === 0) return yield* notFound(entity, id);
    });
    /** Fails unless the supplier exists; with `lock`, holds its row until commit. */
    const ensureSupplier = Effect.fn("SupplierRepo.ensureSupplier")(function* (
      code: string,
      lock = false,
    ) {
      const rows = yield* sql`
        SELECT code FROM suppliers WHERE code = ${code} ${lock ? sql`FOR UPDATE` : sql``}
      `.pipe(Effect.orDie);
      if (rows.length === 0) return yield* notFound("Supplier", code);
    });

    const checkCodes = (fields: {
      readonly currencyCode?: string;
      readonly taxCode?: string | null;
      readonly buyerCode?: string | null;
    }) =>
      references.checkAll([
        ["currencyCode", "currency", fields.currencyCode],
        ["taxCode", "tax_code", fields.taxCode],
        ["buyerCode", "buyer", fields.buyerCode],
      ]);
    const list = Effect.fn("SupplierRepo.list")(function* (input: ListSuppliersInput) {
      const { limit, offset } = pageOf(input);
      const pattern = input.search?.trim() && containsPattern(input.search);
      const where = given(
        pattern &&
          sql`(code ILIKE ${pattern} OR name ILIKE ${pattern} OR postcode ILIKE ${pattern})`,
        input.isOutworker !== undefined && sql`is_outworker = ${input.isOutworker}`,
        input.inactive !== undefined && sql`inactive = ${input.inactive}`,
        input.buyerCode !== undefined && sql`buyer_code = ${input.buyerCode}`,
      );
      return yield* sql`
          ${selectSupplier}
          WHERE ${sql.and(where)}
          ORDER BY created_at DESC, code
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(readSuppliers);
    });

    const get = Effect.fn("SupplierRepo.get")(function* (code: string) {
      return (yield* findSupplier(code)) ?? (yield* notFound("Supplier", code));
    });

    const create = Effect.fn("SupplierRepo.create")(function* (input: CreateSupplierInput) {
      yield* checkCodes(input);
      const row = { ...columnsOf(input), created_by: yield* actorId };
      yield* sql`INSERT INTO suppliers ${sql.insert(row)}`.pipe(
        unlessTaken(input.code),
        Effect.catchTag("SqlError", Effect.die),
      );
      return (yield* findSupplier(input.code))!;
    });

    const update = Effect.fn("SupplierRepo.update")(function* (input: UpdateSupplierInput) {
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
    }, atomic(sql));

    /** Change the code; foreign keys cascade it to every record that uses it. */
    const rename = Effect.fn("SupplierRepo.rename")(function* (input: RenameSupplierInput) {
      yield* ensureSupplier(input.code, true);
      if (input.newCode !== input.code) {
        yield* sql`
              UPDATE suppliers SET code = ${input.newCode}, updated_at = now()
              WHERE code = ${input.code}
            `.pipe(unlessTaken(input.newCode));
      }
      return (yield* findSupplier(input.newCode))!;
    }, atomic(sql));

    const listContacts = Effect.fn("SupplierRepo.listContacts")(function* (input: {
      readonly supplierCode: string;
      readonly limit?: number;
      readonly offset?: number;
    }) {
      const { limit, offset } = pageOf(input);
      return yield* sql`
          ${selectContact} WHERE supplier_code = ${input.supplierCode}
          ORDER BY is_main DESC, surname, forename, id
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(readContacts, checkedBy(ensureSupplier(input.supplierCode)));
    });

    const clearMain = (supplierCode: string, exceptId: number | null) =>
      sql`
          UPDATE supplier_contacts SET is_main = false
          WHERE supplier_code = ${supplierCode} AND is_main AND id IS DISTINCT FROM ${exceptId}
        `;

    const createContact = Effect.fn("SupplierRepo.createContact")(function* (
      input: CreateSupplierContactInput,
    ) {
      // Locking the supplier serialises who becomes its main contact.
      yield* ensureSupplier(input.supplierCode, true);
      if (input.isMain) yield* clearMain(input.supplierCode, null);
      const id = yield* insertId("supplier_contacts", columnsOf(input));
      return (yield* findContact(id))!;
    }, atomic(sql));

    const updateContact = Effect.fn("SupplierRepo.updateContact")(function* (
      input: UpdateSupplierContactInput,
    ) {
      const [owner] = yield* sql<{ readonly supplierCode: string }>`
            SELECT supplier_code AS "supplierCode" FROM supplier_contacts WHERE id = ${input.id}
          `;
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
        yield* sql`UPDATE supplier_contacts SET ${sql.update(columns)} WHERE id = ${input.id}`;
      }
      return (yield* findContact(input.id))!;
    }, atomic(sql));

    const deleteContact = (id: number) =>
      remove("supplier_contacts", "SupplierContact", id, "The contact is still referenced");
    const listAddresses = Effect.fn("SupplierRepo.listAddresses")(function* (input: {
      readonly supplierCode: string;
      readonly includeInactive?: boolean;
      readonly limit?: number;
      readonly offset?: number;
    }) {
      const { limit, offset } = pageOf(input);
      return yield* sql`
          ${selectAddress}
          WHERE supplier_code = ${input.supplierCode} AND (${input.includeInactive ?? false} OR active)
          ORDER BY number
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(readAddresses, checkedBy(ensureSupplier(input.supplierCode)));
    });

    const createAddress = Effect.fn("SupplierRepo.createAddress")(function* (
      input: CreateSupplierAddressInput,
    ) {
      // Locking the supplier serialises numbering of its addresses.
      yield* ensureSupplier(input.supplierCode, true);
      const [next] = yield* sql`
            SELECT coalesce(max(number), 0) + 1 AS number FROM supplier_addresses
            WHERE supplier_code = ${input.supplierCode}
          `.pipe(readNumbers);
      const id = yield* insertId("supplier_addresses", {
        ...columnsOf(input),
        number: next!.number,
      });
      return (yield* findAddress(id))!;
    }, atomic(sql));

    const updateAddress = Effect.fn("SupplierRepo.updateAddress")(function* (
      input: UpdateSupplierAddressInput,
    ) {
      yield* sql`SELECT id FROM supplier_addresses WHERE id = ${input.id} FOR UPDATE`;
      const address = yield* findAddress(input.id);
      if (!address) return yield* notFound("SupplierAddress", input.id);
      const about = { entity: "SupplierAddress", key: String(input.id) };
      yield* refuseChanged(about, input, address);
      const columns = columnsOf(withPin(input, address), ["id", "opened"]);
      if (Object.keys(columns).length === 0) return address;
      yield* sql`UPDATE supplier_addresses SET ${sql.update(columns)} WHERE id = ${input.id}`;
      return (yield* findAddress(input.id))!;
    }, atomic(sql));

    const deleteAddress = (id: number) =>
      remove(
        "supplier_addresses",
        "SupplierAddress",
        id,
        "A purchase order uses this address; make it inactive instead",
      );
    return {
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
    };
  }),
}) {
  static readonly layer = Layer.effect(SupplierRepo, SupplierRepo.make);
}
