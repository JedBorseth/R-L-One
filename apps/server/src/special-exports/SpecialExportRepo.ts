import type {
  ExportCustomerContactsInput,
  ExportMarketingContactsInput,
  ExportSpecificationsInput,
  ExportSupplierContactsInput,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { PIECES_PER_BOX, PIECES2_PER_BOX } from "../production/pieces.ts";

/** One quantity break of an item's latest version (or the item alone when it has none). */
export const SpecExportRow = Schema.Struct({
  itemNo: Schema.String,
  versionNo: Schema.Int,
  customerCode: Schema.String,
  customerName: Schema.String,
  customerRef: Schema.String,
  altRef: Schema.String,
  description: Schema.String,
  status: Schema.String,
  styleNo: Schema.NullOr(Schema.String),
  fluteCode: Schema.NullOr(Schema.String),
  length16ths: Schema.Int,
  width16ths: Schema.Int,
  depth16ths: Schema.Int,
  blankWidth16ths: Schema.Int,
  blankLength16ths: Schema.Int,
  /**
   * What one item weighs, lb: its grade's weight (lb per MSF) times the board its blanks
   * take, the first component's blank times its pieces a box plus the second component's.
   * Null without a grade weight or a blank.
   */
  unitWeightLb: Schema.NullOr(Schema.Number),
  grade: Schema.NullOr(Schema.String),
  supplierCode: Schema.NullOr(Schema.String),
  joint: Schema.String,
  closure: Schema.String,
  dieCut: Schema.Boolean,
  dieRef: Schema.String,
  printed: Schema.Boolean,
  printMethod: Schema.NullOr(Schema.String),
  printRef: Schema.String,
  colours: Schema.Array(Schema.String),
  palletTypeCode: Schema.NullOr(Schema.String),
  palletQty: Schema.Int,
  bundleQty: Schema.Int,
  boughtIn: Schema.Boolean,
  route: Schema.String,
  priceUnitCode: Schema.String,
  seq: Schema.NullOr(Schema.Int),
  quantity: Schema.NullOr(Schema.Int),
  priceEach: Schema.NullOr(Schema.Number),
  createdAt: Schema.Date,
});
export type SpecExportRow = typeof SpecExportRow.Type;

/** A customer or prospect contact with its account; the contact fields are null for an account with none. */
export const CustomerContactRow = Schema.Struct({
  customerCode: Schema.String,
  customerName: Schema.String,
  accountType: Schema.String,
  repCode: Schema.NullOr(Schema.String),
  repName: Schema.NullOr(Schema.String),
  sectorCode: Schema.NullOr(Schema.String),
  lapsedReasonCode: Schema.NullOr(Schema.String),
  inactive: Schema.Boolean,
  addressLines: Schema.Array(Schema.String),
  city: Schema.String,
  region: Schema.String,
  postcode: Schema.String,
  country: Schema.String,
  accountPhone: Schema.String,
  accountEmail: Schema.String,
  surname: Schema.NullOr(Schema.String),
  forename: Schema.NullOr(Schema.String),
  salutation: Schema.NullOr(Schema.String),
  jobTitle: Schema.NullOr(Schema.String),
  position: Schema.NullOr(Schema.String),
  phone: Schema.NullOr(Schema.String),
  mobile: Schema.NullOr(Schema.String),
  fax: Schema.NullOr(Schema.String),
  email: Schema.NullOr(Schema.String),
  excludeFromMailshots: Schema.NullOr(Schema.Boolean),
  notes: Schema.NullOr(Schema.String),
});
export type CustomerContactRow = typeof CustomerContactRow.Type;

export const SupplierContactRow = Schema.Struct({
  supplierCode: Schema.String,
  supplierName: Schema.String,
  inactive: Schema.Boolean,
  supplierPhone: Schema.String,
  supplierEmail: Schema.String,
  poEmail: Schema.String,
  isMain: Schema.Boolean,
  surname: Schema.String,
  forename: Schema.String,
  salutation: Schema.String,
  jobTitle: Schema.String,
  contactCode: Schema.String,
  phone: Schema.String,
  mobile: Schema.String,
  fax: Schema.String,
  email: Schema.String,
  notes: Schema.String,
});
export type SupplierContactRow = typeof SupplierContactRow.Type;

const decodeSpecs = Schema.decodeUnknownEffect(Schema.Array(SpecExportRow));
const decodeCustomerContacts = Schema.decodeUnknownEffect(Schema.Array(CustomerContactRow));
const decodeSupplierContacts = Schema.decodeUnknownEffect(Schema.Array(SupplierContactRow));

/**
 * The rows of the Special Routines exports (`SpecialExportRpcs`). Every matching row, no
 * paging: an export is the whole list. The handlers blank what the user may not see and
 * turn the rows into CSV.
 */
export class SpecialExportRepo extends Context.Service<
  SpecialExportRepo,
  {
    readonly specifications: (
      input: ExportSpecificationsInput,
    ) => Effect.Effect<ReadonlyArray<SpecExportRow>>;
    readonly customerContacts: (
      input: ExportCustomerContactsInput,
    ) => Effect.Effect<ReadonlyArray<CustomerContactRow>>;
    readonly marketingContacts: (
      input: ExportMarketingContactsInput,
    ) => Effect.Effect<ReadonlyArray<CustomerContactRow>>;
    readonly supplierContacts: (
      input: ExportSupplierContactsInput,
    ) => Effect.Effect<ReadonlyArray<SupplierContactRow>>;
  }
>()("rl-one/special-exports/SpecialExportRepo") {
  static readonly layer = Layer.effect(
    SpecialExportRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const specifications = Effect.fn("SpecialExportRepo.specifications")(function* (
        input: ExportSpecificationsInput,
      ) {
        const where = sql.and([
          sql`NOT s.archived`,
          input.customerCode === undefined
            ? sql`true`
            : sql`s.customer_code = ${input.customerCode}`,
          input.status === undefined ? sql`true` : sql`v.status = ${input.status}`,
        ]);
        return yield* sql`
          SELECT item_number(s.item_no, v.version_no) AS "itemNo", v.version_no AS "versionNo",
                 s.customer_code AS "customerCode", c.name AS "customerName",
                 v.customer_ref AS "customerRef", v.alt_ref AS "altRef", v.description,
                 v.status, st.style_no AS "styleNo",
                 coalesce(m.flute_code, bm.flute_code, st.flute_code) AS "fluteCode",
                 v.length_16ths AS "length16ths", v.width_16ths AS "width16ths",
                 v.depth_16ths AS "depth16ths", v.blank_width_16ths AS "blankWidth16ths",
                 v.blank_length_16ths AS "blankLength16ths",
                 (CASE WHEN coalesce(m.lbs_per_msf, bm.lbs_per_msf, 0) > 0
                            AND v.blank_width_16ths > 0 AND v.blank_length_16ths > 0
                       THEN round(coalesce(m.lbs_per_msf, bm.lbs_per_msf)
                                  * (v.blank_width_16ths * v.blank_length_16ths
                                       * ${sql.literal(PIECES_PER_BOX)}
                                     + v.blank2_width_16ths * v.blank2_length_16ths
                                       * ${sql.literal(PIECES2_PER_BOX)})
                                  / 256.0 / 144 / 1000, 4) END)::float8 AS "unitWeightLb",
                 coalesce(m.grade, bm.grade) AS grade, sm.supplier_code AS "supplierCode",
                 v.joint, v.closure, v.die_cut AS "dieCut", v.die_ref AS "dieRef", v.printed,
                 v.print_method AS "printMethod", v.print_ref AS "printRef", v.colours,
                 v.pallet_type_code AS "palletTypeCode", v.pallet_qty AS "palletQty",
                 v.bundle_qty AS "bundleQty", v.bought_in AS "boughtIn",
                 coalesce((SELECT string_agg(coalesce(ro.machine_code, ro.outside_process_code, ''),
                                             ' > ' ORDER BY ro.seq)
                           FROM spec_route_ops ro WHERE ro.spec_version_id = v.id), '') AS route,
                 v.price_unit_code AS "priceUnitCode",
                 qb.seq, qb.quantity,
                 -- Today's price: a raised one waits for its increase's date.
                 (SELECT t.price FROM price_on('spec_break', qb.spec_version_id, qb.seq,
                                               qb.price_each, current_date) t)::float8 AS "priceEach",
                 s.created_at AS "createdAt"
          FROM specs s
          JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
          JOIN customers c ON c.code = s.customer_code
          LEFT JOIN styles st ON st.id = v.style_id
          LEFT JOIN supplier_materials sm ON sm.id = v.supplier_material_id
          LEFT JOIN materials m ON m.id = sm.material_id
          LEFT JOIN parts bp ON bp.id = v.stock_board_part_id
          LEFT JOIN materials bm ON bm.id = bp.material_id
          LEFT JOIN spec_qty_breaks qb ON qb.spec_version_id = v.id
          WHERE ${where}
          ORDER BY s.customer_code, s.id, qb.seq
        `.pipe(Effect.flatMap(decodeSpecs), Effect.orDie);
      });

      /** Accounts left-joined to their contacts, by account code and contact name. */
      const contactsOf = (where: ReturnType<typeof sql.and>) =>
        sql`
          SELECT a.code AS "customerCode", a.name AS "customerName",
                 a.account_type AS "accountType", a.rep_code AS "repCode",
                 (SELECT nullif(rc.description, '') FROM reference_codes rc
                   WHERE rc.kind = 'rep' AND rc.code = a.rep_code) AS "repName",
                 a.sector_code AS "sectorCode", a.lapsed_reason_code AS "lapsedReasonCode",
                 a.inactive, a.address_lines AS "addressLines", a.city, a.region, a.postcode,
                 a.country, a.phone AS "accountPhone", a.email AS "accountEmail",
                 ct.surname, ct.forename, ct.salutation, ct.job_title AS "jobTitle",
                 ct.position, ct.phone, ct.mobile, ct.fax, ct.email,
                 ct.exclude_from_mailshots AS "excludeFromMailshots", ct.notes
          FROM customers a
          LEFT JOIN contacts ct ON ct.customer_code = a.code
          WHERE ${where}
          ORDER BY a.code, ct.surname, ct.forename, ct.id
        `.pipe(Effect.flatMap(decodeCustomerContacts), Effect.orDie);

      const customerContacts = Effect.fn("SpecialExportRepo.customerContacts")(function* (
        input: ExportCustomerContactsInput,
      ) {
        return yield* contactsOf(
          sql.and([
            input.activeOnly ? sql`NOT a.inactive` : sql`true`,
            input.withoutContactsOnly ? sql`ct.id IS NULL` : sql`ct.id IS NOT NULL`,
            input.emailOnly && !input.withoutContactsOnly ? sql`ct.email <> ''` : sql`true`,
          ]),
        );
      });

      const marketingContacts = Effect.fn("SpecialExportRepo.marketingContacts")(function* (
        input: ExportMarketingContactsInput,
      ) {
        const type = input.accountType ?? "both";
        return yield* contactsOf(
          sql.and([
            sql`ct.id IS NOT NULL`,
            sql`NOT ct.exclude_from_mailshots`,
            sql`NOT a.no_further_contact`,
            type === "both" ? sql`true` : sql`a.account_type = ${type}`,
            input.sectorCode === undefined ? sql`true` : sql`a.sector_code = ${input.sectorCode}`,
            // A lapsed account may be inactive; otherwise a campaign goes to active ones.
            input.lapsedOnly ? sql`a.lapsed_reason_code IS NOT NULL` : sql`NOT a.inactive`,
          ]),
        );
      });

      const supplierContacts = Effect.fn("SpecialExportRepo.supplierContacts")(function* (
        input: ExportSupplierContactsInput,
      ) {
        return yield* sql`
          SELECT s.code AS "supplierCode", s.name AS "supplierName", s.inactive,
                 s.phone AS "supplierPhone", s.email AS "supplierEmail", s.po_email AS "poEmail",
                 c.is_main AS "isMain", c.surname, c.forename, c.salutation,
                 c.job_title AS "jobTitle", c.contact_code AS "contactCode", c.phone, c.mobile,
                 c.fax, c.email, c.notes
          FROM supplier_contacts c
          JOIN suppliers s ON s.code = c.supplier_code
          WHERE ${input.activeOnly ? sql`NOT s.inactive` : sql`true`}
          ORDER BY s.code, c.is_main DESC, c.surname, c.forename, c.id
        `.pipe(Effect.flatMap(decodeSupplierContacts), Effect.orDie);
      });

      return { specifications, customerContacts, marketingContacts, supplierContacts };
    }),
  );
}
