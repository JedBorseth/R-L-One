import {
  BUSINESS_TIME_ZONE,
  type CsvColumn,
  CsvFile,
  CurrentUser,
  csvOf,
  Forbidden,
  SpecialExportRpcs,
} from "@rl-one/domain";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { seesContacts } from "../shared/Contacts.ts";
import {
  accountsWithoutContactsColumns,
  customerContactColumns,
  customerEmailColumns,
  marketingContactColumns,
  specColumns,
  supplierContactColumns,
} from "./columns.ts";
import { SpecialExportRepo } from "./SpecialExportRepo.ts";

const today = new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TIME_ZONE });

/** `rows` as a CSV file named `<name>-<today>.csv`. */
const fileOf = <T>(name: string, columns: ReadonlyArray<CsvColumn<T>>, rows: ReadonlyArray<T>) =>
  Clock.currentTimeMillis.pipe(
    Effect.map(
      (now) =>
        new CsvFile({
          filename: `${name}-${today.format(now)}.csv`,
          csv: csvOf(columns, rows),
          rows: rows.length,
        }),
    ),
  );

/** The customer exports are lists of contact details: they need `contacts.view` too. */
const needsContacts = Effect.gen(function* () {
  if (!seesContacts(yield* CurrentUser)) {
    return yield* new Forbidden({ permission: "contacts.view" });
  }
});

/**
 * The Special Routines exports. Each is gated by its list's permission (RPC_PERMISSIONS);
 * spec selling prices are blank without `prices.view`, and costs are never exported.
 */
export const SpecialExportHandlers = SpecialExportRpcs.toLayer(
  Effect.gen(function* () {
    const exports = yield* SpecialExportRepo;
    return {
      exportSpecifications: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const rows = yield* exports.specifications(input);
          const visible = user.can("prices.view")
            ? rows
            : rows.map((r) => ({ ...r, priceEach: null }));
          return yield* fileOf("specifications", specColumns, visible);
        }),
      exportCustomerContacts: (input) =>
        Effect.gen(function* () {
          yield* needsContacts;
          const rows = yield* exports.customerContacts(input);
          if (input.withoutContactsOnly) {
            return yield* fileOf("accounts-without-contacts", accountsWithoutContactsColumns, rows);
          }
          return input.emailOnly
            ? yield* fileOf("customer-emails", customerEmailColumns, rows)
            : yield* fileOf("customer-contacts", customerContactColumns, rows);
        }),
      exportSupplierContacts: (input) =>
        exports
          .supplierContacts(input)
          .pipe(
            Effect.flatMap((rows) => fileOf("supplier-contacts", supplierContactColumns, rows)),
          ),
      exportMarketingContacts: (input) =>
        Effect.gen(function* () {
          yield* needsContacts;
          const rows = yield* exports.marketingContacts(input);
          return yield* fileOf("marketing-contacts", marketingContactColumns, rows);
        }),
    };
  }),
).pipe(Layer.provide(SpecialExportRepo.layer));
