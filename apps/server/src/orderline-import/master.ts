/**
 * Master data: reference codes, flutes, machines and their calendars, styles, suppliers
 * (with contacts) and board materials (with supplier price bands). These are merged into
 * what RL One already holds: a code that exists gets OrderlineBOX's description.
 */
import { isPieceUnit, pieceUnitFor, priceUnitOf } from "@rl-one/domain";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";
import {
  accountCode,
  countryCode,
  handWorkOf,
  noteText,
  num,
  PSEUDO_MACHINES,
  parseAddress,
  priceBandColumns,
  referenceCode,
  shortCode,
  styleNo,
  text,
  unitPerValue,
} from "./mapping.ts";
import {
  count,
  currentCode,
  decodeIdRows,
  decodeIds,
  decodeInserted,
  dieOnMismatch,
  IMPORT_USER,
  keyOf,
  noteKnown,
  ownership,
  RENAMED_WARNING,
  type Run,
  record,
  remember,
  warn,
} from "./Run.ts";
import {
  listRows,
  MachineRow,
  MaterialRow,
  type SnapshotContact,
  StyleRow,
  type Supplier,
} from "./Snapshot.ts";

/** OrderlineBOX code tables and the `reference_codes` kind each becomes. */
export const REFERENCE_KINDS: Readonly<Record<string, string>> = {
  reps: "rep",
  "sales-coordinators": "sales_coordinator",
  areas: "area",
  classifications: "classification",
  "market-codes": "market",
  sectors: "sector",
  "enquiry-sources": "enquiry_source",
  "lapsed-reasons": "lapsed_reason",
  "delivery-codes": "delivery_code",
  zones: "zone",
  "cost-centres": "cost_centre",
  "operation-codes": "operation_code",
  "outside-processes": "outside_process",
  operators: "operator",
  reasons: "reason",
  units: "unit",
  warehouses: "warehouse",
  "stock-locations": "location",
  pallets: "pallet_type",
  currencies: "currency",
  "standard-purchase-notes": "standard_po_note",
};

/** Read but not imported: RL One has no table for them (yet). */
export const REFERENCE_NOT_IMPORTED = [
  "delivery-post-codes",
  "default-delivery-costs",
  "drivers",
  "vehicles",
  "lead-times",
  "pallet-transport-costs",
];

const decodeCodes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ kind: Schema.String, code: Schema.String })),
);
const decodeOldUnits = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      code: Schema.String,
      attributes: Schema.Record(Schema.String, Schema.Unknown),
    }),
  ),
);
const decodeTextKeys = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ key: Schema.String })),
);

const unitType = (code: string) => {
  const c = code.toUpperCase();
  if (["MSF", "FT2", "M2", "SQM", "SQF", "SQFT"].includes(c)) return "measure";
  if (["PAL", "PLT"].includes(c)) return "pallet";
  if (["KG", "KGS", "LB", "LBS", "TON", "TNE"].includes(c)) return "weight";
  return "quantity";
};

/** Give a code the `attributes` it does not have yet; attributes it already has are kept. */
const fillAttributes = (
  run: Run,
  kind: string,
  code: string,
  attributes: Record<string, unknown>,
): Effect.Effect<void, SqlError> =>
  run.sql`
    UPDATE reference_codes
    SET attributes = ${JSON.stringify(attributes)}::jsonb || attributes
    WHERE kind = ${kind} AND code = ${code}
      AND attributes IS DISTINCT FROM ${JSON.stringify(attributes)}::jsonb || attributes
  `.pipe(Effect.asVoid);

/**
 * A code a record uses, created in `reference_codes` if RL One doesn't have it (and
 * reported). Returns the code, or null for a blank or impossible code.
 */
export const ensureCode = (
  run: Run,
  kind: string,
  value: string | null | undefined,
  attributes: Record<string, unknown> = {},
): Effect.Effect<string | null, SqlError> =>
  Effect.gen(function* () {
    const raw = text(value);
    if (raw === "") return null;
    const code = referenceCode(raw);
    if (code === null) {
      warn(run, "Codes RL One cannot hold (left blank)", `${kind} ${JSON.stringify(raw)}`);
      return null;
    }
    if (run.ids.referenceCodes.has(`${kind}|${code}`)) {
      // A code made earlier without these attributes gets them now, keeping any it has: a
      // tax code a customer named arrives with no rate, and the first invoice that charged
      // it says what the rate is.
      if (Object.keys(attributes).length > 0) yield* fillAttributes(run, kind, code, attributes);
      return code;
    }
    const attrs =
      kind === "unit" ? { unitType: unitType(code), perValue: 1, ...attributes } : attributes;
    yield* run.sql`
      INSERT INTO reference_codes (kind, code, description, attributes)
      VALUES (${kind}, ${code}, ${code}, ${JSON.stringify(attrs)}::jsonb)
      ON CONFLICT (kind, code) DO NOTHING
    `;
    if (Object.keys(attributes).length > 0) yield* fillAttributes(run, kind, code, attributes);
    run.ids.referenceCodes.add(`${kind}|${code}`);
    warn(run, "Codes created because records use them", `${kind} ${code}`);
    return code;
  });

/**
 * The unit an old item or order line is kept in. The old system values a line as quantity / the
 * unit's "per" x price whatever the unit measures, so one per MSF is one per 1,000 pieces here:
 * the only place that reads a measuring unit's own "per" (everything else goes by `unit_per`).
 */
export const oldPieceUnit = (run: Run, code: string): Effect.Effect<string, SqlError> =>
  run.sql`SELECT code, attributes FROM reference_codes WHERE kind = 'unit' AND code = ${code}`.pipe(
    Effect.flatMap(decodeOldUnits),
    Effect.orDie,
    Effect.map(([unit]) =>
      !unit || isPieceUnit(priceUnitOf(unit))
        ? code
        : (pieceUnitFor(Number(unit.attributes.perValue ?? 1)) ?? code),
    ),
  );

/**
 * The old system keeps each pallet size under two codes ("4048" and "40 x 48"): after a load,
 * every record moves to one code per size and the others are retired (migration
 * `20270209171350_empty_pallets.sql`, docs/empty-pallets.md).
 */
export const mergePalletSizes = (run: Run): Effect.Effect<void, SqlError> =>
  run.sql`SELECT merge_pallet_type_duplicates()`.pipe(Effect.asVoid);

export const loadReferenceCodes = (run: Run) =>
  Effect.gen(function* () {
    const rows = yield* run.sql`SELECT kind, code FROM reference_codes`.pipe(
      Effect.flatMap(decodeCodes),
      Effect.orDie,
    );
    for (const r of rows) run.ids.referenceCodes.add(`${r.kind}|${r.code}`);
  });

export const importReferenceCodes = Effect.fn("OrderlineImport.referenceCodes")(function* (
  run: Run,
) {
  for (const table of run.snapshot.reference) {
    const kind = REFERENCE_KINDS[table.key];
    if (kind === undefined) continue;
    let sort = 0;
    for (const row of table.data.rows) {
      sort++;
      const raw = text(row.code);
      if (raw === "") continue;
      const code = referenceCode(raw);
      if (code === null) {
        count(run, "reference_codes", "skipped");
        warn(run, "Codes RL One cannot hold (left blank)", `${kind} ${JSON.stringify(raw)}`);
        continue;
      }
      const attributes: Record<string, unknown> = {};
      if (kind === "unit")
        Object.assign(attributes, {
          unitType: unitType(code),
          perValue: unitPerValue(row.per_value),
        });
      if (kind === "classification" && row.margin_from_pct != null && row.margin_to_pct != null)
        Object.assign(attributes, {
          marginFromPct: row.margin_from_pct,
          marginToPct: row.margin_to_pct,
        });
      if (text(row.initials)) attributes.initials = text(row.initials);
      if (text(row.group)) attributes.group = text(row.group);
      const description = text(row.description) || code;
      yield* record(
        run,
        "reference_codes",
        `${kind} ${code}`,
        Effect.gen(function* () {
          const [r] = yield* run.sql`
            INSERT INTO reference_codes (kind, code, description, attributes, sort_order)
            VALUES (${kind}, ${code}, ${description}, ${JSON.stringify(attributes)}::jsonb, ${sort})
            ON CONFLICT (kind, code) DO UPDATE
              SET description = EXCLUDED.description,
                  attributes = reference_codes.attributes || EXCLUDED.attributes,
                  active = true, updated_at = now()
            RETURNING (xmax = 0) AS inserted
          `.pipe(Effect.flatMap(decodeInserted));
          count(run, "reference_codes", r?.inserted ? "inserted" : "updated");
          run.ids.referenceCodes.add(`${kind}|${code}`);
        }),
      );
    }
  }
  // OrderlineBOX's default-warehouse and default-cost-centre flags are not in the snapshot:
  // where a kind has active codes but no default, the first one becomes it, as Setup › Codes
  // keeps it (migration 20261230010000_setup_codes_and_users.sql). The locks are the ones
  // Setup › Codes takes (ReferenceRepo), so a code saved meanwhile can't mark a second one.
  yield* run.sql`
    SELECT pg_advisory_xact_lock(hashtext('reference_codes.default.' || kind))
    FROM unnest(ARRAY['cost_centre', 'warehouse']) AS kind
  `.pipe(Effect.orDie);
  yield* run.sql`
    UPDATE reference_codes r
    SET attributes = r.attributes || '{"isDefault": true}', updated_at = now()
    FROM (
      SELECT DISTINCT ON (kind) kind, code FROM reference_codes
      WHERE kind IN ('warehouse', 'cost_centre') AND active
      ORDER BY kind, sort_order, code
    ) first
    WHERE r.kind = first.kind AND r.code = first.code
      AND NOT EXISTS (SELECT 1 FROM reference_codes d
                      WHERE d.kind = first.kind AND d.active
                        AND d.attributes @> '{"isDefault": true}')
  `.pipe(Effect.orDie);
  // CRM task types are an enquiry of their own.
  for (const row of listRows(
    run.snapshot,
    "crm-task-types",
    Schema.Struct({
      task: Schema.optionalKey(Schema.NullOr(Schema.String)),
      description: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
  )) {
    const code = referenceCode(row.task);
    if (code === null) continue;
    const description = text(row.description) || code;
    yield* record(
      run,
      "reference_codes",
      `crm_task_type ${code}`,
      Effect.gen(function* () {
        const [r] = yield* run.sql`
          INSERT INTO reference_codes (kind, code, description)
          VALUES ('crm_task_type', ${code}, ${description})
          ON CONFLICT (kind, code) DO UPDATE SET description = EXCLUDED.description,
                                                 active = true, updated_at = now()
          RETURNING (xmax = 0) AS inserted
        `.pipe(Effect.flatMap(decodeInserted));
        count(run, "reference_codes", r?.inserted ? "inserted" : "updated");
        run.ids.referenceCodes.add(`crm_task_type|${code}`);
      }),
    );
  }
});

// ---- flutes, machines, calendars, styles -----------------------------------------------
export const ensureFlute = (run: Run, value: string | null | undefined) =>
  Effect.gen(function* () {
    if (text(value) === "") return null;
    const code = shortCode(value);
    if (code === null) {
      warn(run, "Codes RL One cannot hold (left blank)", `flute ${JSON.stringify(text(value))}`);
      return null;
    }
    if (run.ids.flutes.has(code)) return code;
    yield* run.sql`INSERT INTO flutes (code) VALUES (${code}) ON CONFLICT (code) DO NOTHING`;
    run.ids.flutes.add(code);
    warn(run, "Codes created because records use them", `flute ${code}`);
    return code;
  });

export const ensureMachine = (run: Run, value: string | null | undefined) =>
  Effect.gen(function* () {
    const code = shortCode(value);
    if (code === null || PSEUDO_MACHINES.has(code)) return null;
    if (run.ids.machines.has(code)) return code;
    yield* run.sql`INSERT INTO machines (code) VALUES (${code}) ON CONFLICT (code) DO NOTHING`;
    run.ids.machines.add(code);
    warn(run, "Codes created because records use them", `machine ${code}`);
    return code;
  });

/**
 * The outside process a step on `machine` is: OrderlineBOX routes work a supplier does
 * through a work centre with the process's own code (RL's OP1). Null for our own machines.
 */
export const outsideProcessOf = (run: Run, machine: string) =>
  run.ids.referenceCodes.has(`outside_process|${machine}`) ? machine : null;

export const loadMasterIds = (run: Run) =>
  Effect.gen(function* () {
    const sql = run.sql;
    const codes = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ key: Schema.String })));
    for (const r of yield* sql`SELECT code AS key FROM flutes`.pipe(
      Effect.flatMap(codes),
      Effect.orDie,
    ))
      run.ids.flutes.add(r.key);
    for (const r of yield* sql`SELECT code AS key FROM machines`.pipe(
      Effect.flatMap(codes),
      Effect.orDie,
    ))
      run.ids.machines.add(r.key);
    for (const r of yield* sql`SELECT code AS key FROM suppliers`.pipe(
      Effect.flatMap(codes),
      Effect.orDie,
    ))
      run.ids.suppliers.add(r.key);
    for (const r of yield* sql`SELECT code AS key FROM customers`.pipe(
      Effect.flatMap(codes),
      Effect.orDie,
    ))
      run.ids.customers.add(r.key);
    const keyed = Schema.decodeUnknownEffect(
      Schema.Array(Schema.Struct({ key: Schema.String, id: Schema.Int })),
    );
    for (const r of yield* sql`
      SELECT style_no || '|' || flute_code AS key, id FROM styles
    `.pipe(Effect.flatMap(keyed), Effect.orDie))
      run.ids.styles.set(r.key, r.id);
    for (const r of yield* sql`SELECT grade AS key, id FROM materials`.pipe(
      Effect.flatMap(keyed),
      Effect.orDie,
    ))
      run.ids.materials.set(r.key, r.id);
    for (const r of yield* sql`
      SELECT material_id::text || '|' || supplier_code AS key, id FROM supplier_materials
    `.pipe(Effect.flatMap(keyed), Effect.orDie))
      run.ids.supplierMaterials.set(r.key, r.id);
  });

export const importFlutes = Effect.fn("OrderlineImport.flutes")(function* (run: Run) {
  const table = run.snapshot.reference.find((t) => t.key === "flutes");
  for (const row of table?.data.rows ?? []) {
    if (text(row.code) === "") continue;
    const code = shortCode(row.code);
    if (code === null) {
      count(run, "flutes", "skipped");
      warn(run, "Codes RL One cannot hold (left blank)", `flute ${JSON.stringify(text(row.code))}`);
      continue;
    }
    const description = text(row.description);
    yield* record(
      run,
      "flutes",
      code,
      Effect.gen(function* () {
        const [r] = yield* run.sql`
          INSERT INTO flutes (code, description) VALUES (${code}, ${description})
          ON CONFLICT (code) DO UPDATE SET description = EXCLUDED.description, active = true
          RETURNING (xmax = 0) AS inserted
        `.pipe(Effect.flatMap(decodeInserted));
        count(run, "flutes", r?.inserted ? "inserted" : "updated");
        run.ids.flutes.add(code);
      }),
    );
  }
});

export const importMachines = Effect.fn("OrderlineImport.machines")(function* (run: Run) {
  for (const row of listRows(run.snapshot, "machines", MachineRow)) {
    const code = shortCode(row.code);
    if (code === null || PSEUDO_MACHINES.has(code)) {
      count(run, "machines", "skipped");
      if (code === null)
        warn(
          run,
          "Codes RL One cannot hold (left blank)",
          `machine ${JSON.stringify(text(row.code))}`,
        );
      continue;
    }
    const description = text(row.description);
    yield* record(
      run,
      "machines",
      code,
      Effect.gen(function* () {
        const [r] = yield* run.sql`
          INSERT INTO machines (code, description, capabilities)
          VALUES (${code}, ${description}, ${handWorkOf(description)}::text[])
          ON CONFLICT (code) DO UPDATE SET description = EXCLUDED.description,
            capabilities = CASE WHEN machines.capabilities = '{}' THEN EXCLUDED.capabilities
                                ELSE machines.capabilities END
          RETURNING (xmax = 0) AS inserted
        `.pipe(Effect.flatMap(decodeInserted));
        count(run, "machines", r?.inserted ? "inserted" : "updated");
        run.ids.machines.add(code);
      }),
    );
  }
});

const weekdayOf = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

const decodeWeekRows = dieOnMismatch(
  Schema.Array(
    Schema.Struct({ weekday: Schema.Int, hours: Schema.Number, catchUp: Schema.Boolean }),
  ),
);

/**
 * Production calendars. RL One keeps a working week (the company's, with per-machine
 * weekday overrides) and a dated row only for days that differ (holidays, short days,
 * weekend shifts). A machine's usual hours are the most common of OrderlineBOX's weekday
 * hours; when they differ from the company's normal days, the machine gets its own week.
 * OrderlineBOX has no catch-up days, so its hours on RL One's catch-up weekdays (Mondays,
 * which it shows closed) are left to the working week.
 */
export const importCalendars = Effect.fn("OrderlineImport.calendars")(function* (run: Run) {
  for (const cal of run.snapshot.calendars) {
    const machine = shortCode(cal.data.machine);
    if (machine === null || PSEUDO_MACHINES.has(machine)) continue;
    const days = cal.data.days ?? [];
    const weekdayHours = days
      .filter((d) => d.working && num(d.hours) > 0 && ![0, 6].includes(weekdayOf(d.date)))
      .map((d) => num(d.hours));
    const tallyHours = new Map<number, number>();
    for (const h of weekdayHours) tallyHours.set(h, (tallyHours.get(h) ?? 0) + 1);
    const usual = [...tallyHours.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    yield* record(
      run,
      "calendar_days",
      `${machine} ${cal.data.year}`,
      Effect.gen(function* () {
        if ((yield* ensureMachine(run, machine)) === null) return;
        const company = yield* run.sql`
          SELECT weekday, hours::float8 AS hours, catch_up AS "catchUp"
          FROM working_week_days WHERE machine_code IS NULL
        `.pipe(Effect.flatMap(decodeWeekRows));
        const week = new Map(company.map((r) => [r.weekday, r]));
        if (usual !== undefined) {
          yield* run.sql`UPDATE machines SET hours_per_day = ${usual} WHERE code = ${machine}`;
          for (const day of company) {
            if (day.catchUp || day.hours <= 0) continue;
            if (day.hours === usual) {
              yield* run.sql`
                DELETE FROM working_week_days
                WHERE machine_code = ${machine} AND weekday = ${day.weekday}
              `;
              continue;
            }
            yield* run.sql`
              INSERT INTO working_week_days (machine_code, weekday, hours)
              VALUES (${machine}, ${day.weekday}, ${usual})
              ON CONFLICT ((coalesce(machine_code, '')), weekday) DO UPDATE
                SET hours = EXCLUDED.hours, catch_up = false
            `;
            week.set(day.weekday, { weekday: day.weekday, hours: usual, catchUp: false });
          }
        }
        for (const d of days) {
          const hours = d.working ? num(d.hours) : 0;
          const usualDay = week.get(weekdayOf(d.date) || 7);
          const exception = usualDay?.catchUp ? false : hours !== (usualDay?.hours ?? 0);
          const sourceKey = `${machine}/${d.date}`;
          const known = keyOf(run, "calendar_day", sourceKey);
          if (!exception) {
            if (known !== undefined) {
              yield* run.sql`DELETE FROM calendar_days WHERE id = ${known}`;
              yield* run.sql`
                DELETE FROM orderline_import_keys
                WHERE entity = 'calendar_day' AND source_key = ${sourceKey}
              `;
              run.keys.delete(`calendar_day|${sourceKey}`);
            }
            continue;
          }
          const note = text(d.marker) === "holiday" ? "Holiday" : "";
          const [r] = yield* run.sql`
            INSERT INTO calendar_days (machine_code, day, hours, day_class, note)
            VALUES (${machine}, ${d.date}::date, ${hours},
                    ${note !== "" && hours === 0 ? "holiday" : null}, ${note})
            ON CONFLICT ((coalesce(machine_code, '')), day) DO UPDATE
              SET hours = EXCLUDED.hours, day_class = EXCLUDED.day_class, note = EXCLUDED.note
            RETURNING id, (xmax = 0) AS inserted
          `.pipe(Effect.flatMap(decodeIdRows));
          count(run, "calendar_days", r!.inserted ? "inserted" : "updated");
          yield* remember(run, "calendar_day", sourceKey, r!.id);
        }
      }),
    );
  }
});

export const importStyles = Effect.fn("OrderlineImport.styles")(function* (run: Run) {
  for (const row of listRows(run.snapshot, "styles", StyleRow)) {
    const style = styleNo(row.style);
    if (style === null) {
      count(run, "styles", "skipped");
      warn(
        run,
        "Codes RL One cannot hold (left blank)",
        `style ${JSON.stringify(text(row.style))}`,
      );
      continue;
    }
    yield* record(
      run,
      "styles",
      `${style}${text(row.flute)}`,
      Effect.gen(function* () {
        const flute = yield* ensureFlute(run, row.flute);
        if (flute === null) {
          count(run, "styles", "skipped");
          warn(run, "Styles without a flute (not imported)", style);
          return;
        }
        const [r] = yield* run.sql`
          INSERT INTO styles (style_no, flute_code, description, flap_required)
          VALUES (${style}, ${flute}, ${text(row.description)}, ${text(row.flaps_required).toUpperCase() === "Y"})
          ON CONFLICT (style_no, flute_code) DO UPDATE
            SET description = EXCLUDED.description, flap_required = EXCLUDED.flap_required
          RETURNING id, (xmax = 0) AS inserted
        `.pipe(Effect.flatMap(decodeIdRows));
        count(run, "styles", r!.inserted ? "inserted" : "updated");
        run.ids.styles.set(`${style}|${flute}`, r!.id);
      }),
    );
  }
});

/** The style a spec names, matching "0201" to "201"; created (and reported) if missing. */
export const findStyle = (
  run: Run,
  style: string | null | undefined,
  flute: string | null | undefined,
) =>
  Effect.gen(function* () {
    const s = styleNo(style);
    const f = yield* ensureFlute(run, flute);
    if (s === null || f === null) return null;
    const exact = run.ids.styles.get(`${s}|${f}`);
    if (exact !== undefined) return exact;
    const bare = s.replace(/^0+(?=.)/, "");
    for (const [key, id] of run.ids.styles) {
      const [no, fl] = key.split("|");
      if (fl === f && no!.replace(/^0+(?=.)/, "") === bare) return id;
    }
    const [r] = yield* run.sql`
      INSERT INTO styles (style_no, flute_code, description)
      VALUES (${s}, ${f}, 'From an old-system spec')
      ON CONFLICT (style_no, flute_code) DO UPDATE SET style_no = EXCLUDED.style_no
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    run.ids.styles.set(`${s}|${f}`, r!.id);
    warn(run, "Codes created because records use them", `style ${s} flute ${f}`);
    return r!.id;
  });

// ---- suppliers -------------------------------------------------------------------------
export const contactRow = (c: SnapshotContact) => {
  let surname = text(c.surname);
  let forename = text(c.forename);
  if (surname === "") {
    surname = forename;
    forename = "";
  }
  return {
    surname,
    forename,
    salutation: text(c.salutation),
    job_title: text(c.job_title) || text(c.position),
    phone: text(c.phone),
    mobile: text(c.mobile),
    email: text(c.email),
    notes: noteText(c.notes),
  };
};

/** Contacts of an account, matched to earlier imports by name. */
export const importContacts = (
  run: Run,
  entity: "contact" | "supplier_contact",
  account: string,
  contacts: ReadonlyArray<SnapshotContact>,
  /** The code OrderlineBOX knows the account by: a contact's key keeps it through a rename. */
  source: string = account,
) =>
  Effect.gen(function* () {
    const table = entity === "contact" ? "contacts" : "supplier_contacts";
    const owner = entity === "contact" ? "customer_code" : "supplier_code";
    const seen = new Map<string, number>();
    for (const c of contacts) {
      const row: Record<string, unknown> = contactRow(c);
      if (row.surname === "") continue;
      row.fax = text(c.fax);
      if (entity === "contact") {
        // Customer contacts keep the position apart; supplier contacts fold it into the
        // job title. The snapshot has no supplier contact code or main contact (yet).
        row.job_title = text(c.job_title);
        row.position = text(c.position);
        row.exclude_from_mailshots = c.exclude_from_mailshots === true;
      }
      const name = `${source}/${row.surname}/${row.forename}`.toUpperCase();
      const n = (seen.get(name) ?? 0) + 1;
      seen.set(name, n);
      const sourceKey = n === 1 ? name : `${name}/${n}`;
      const known = keyOf(run, entity, sourceKey);
      if (known !== undefined) {
        const updated = yield* run.sql`
          UPDATE ${run.sql(table)} SET ${run.sql.update(row)} WHERE id = ${known} RETURNING id
        `.pipe(Effect.flatMap(decodeIds));
        if (updated.length > 0) {
          count(run, table, "updated");
          continue;
        }
      }
      const [r] = yield* run.sql`
        INSERT INTO ${run.sql(table)} ${run.sql.insert({ ...row, [owner]: account })} RETURNING id
      `.pipe(Effect.flatMap(decodeIds));
      count(run, table, "inserted");
      yield* remember(run, entity, sourceKey, r!.id);
    }
  });

const supplierColumns = (run: Run, s: Supplier) =>
  Effect.gen(function* () {
    const address = parseAddress(s.address, 6, countryCode(s.country) ?? "CA");
    const currency = (yield* ensureCode(run, "currency", text(s.currency) || "CAD")) ?? "CAD";
    return {
      name: text(s.name) || text(s.code),
      address_lines: [...address.lines],
      postcode: text(s.postcode),
      phone: text(s.phone),
      fax: text(s.fax),
      email: text(s.email),
      currency_code: currency,
      tax_code: yield* ensureCode(run, "tax_code", s.tax_code),
      is_outworker: s.outwork_contractor === true,
      city: address.city,
      region: address.region,
      country: countryCode(s.country) ?? address.country,
    };
  });

export const importSuppliers = Effect.fn("OrderlineImport.suppliers")(function* (run: Run) {
  for (const { data: s } of run.snapshot.suppliers) {
    const source = accountCode(s.code);
    if (source === null) {
      count(run, "suppliers", "skipped");
      warn(run, "Account codes RL One cannot hold (not imported)", `supplier ${s.code}`);
      continue;
    }
    const code = currentCode(run, "supplier", source);
    if (code !== source) warn(run, RENAMED_WARNING, `supplier ${source} -> ${code}`);
    if (ownership(run, "supplier", source, run.ids.suppliers.has(code)) === "foreign") {
      count(run, "suppliers", "skipped");
      warn(run, "Already in RL One, not from an import (left as is)", `supplier ${code}`);
      yield* noteKnown(run, "supplier", source);
      continue;
    }
    yield* record(
      run,
      "suppliers",
      code,
      Effect.gen(function* () {
        const columns = yield* supplierColumns(run, s);
        const [r] = yield* run.sql`
          INSERT INTO suppliers ${run.sql.insert({ code, ...columns, created_by: IMPORT_USER.id })}
          ON CONFLICT (code) DO UPDATE SET ${run.sql.update({ ...columns, updated_at: new Date() })}
          RETURNING (xmax = 0) AS inserted
        `.pipe(Effect.flatMap(decodeInserted));
        count(run, "suppliers", r?.inserted ? "inserted" : "updated");
        run.ids.suppliers.add(code);
        yield* remember(run, "supplier", source, 0);
        yield* importContacts(run, "supplier_contact", code, s.contacts ?? [], source);
        if (!columnsPlaced(s.address))
          warn(run, "Addresses without a recognised province or state", `supplier ${code}`);
      }),
    );
  }
});

const columnsPlaced = (lines: ReadonlyArray<string> | null | undefined) =>
  (lines ?? []).every((l) => text(l) === "") || parseAddress(lines, 6).placed;

/** A supplier a document names but the snapshot doesn't hold: an inactive placeholder. */
export const ensureSupplier = (run: Run, value: string | null | undefined) =>
  Effect.gen(function* () {
    const source = accountCode(value);
    if (source === null) return null;
    const code = currentCode(run, "supplier", source);
    if (run.ids.suppliers.has(code)) {
      yield* noteKnown(run, "supplier", source);
      return code;
    }
    yield* run.sql`
      INSERT INTO suppliers (code, name, inactive, notes, created_by)
      VALUES (${code}, ${code}, true,
              'Placeholder: the old system''s records name this supplier but it was not in the import.',
              ${IMPORT_USER.id})
      ON CONFLICT (code) DO NOTHING
    `;
    yield* remember(run, "supplier", source, 0);
    run.ids.suppliers.add(code);
    warn(run, "Placeholder accounts (named by records, not in the snapshot)", `supplier ${code}`);
    return code;
  });

// ---- materials -------------------------------------------------------------------------
export const ensureMaterial = (run: Run, grade: string, flute: string | null = null) =>
  Effect.gen(function* () {
    const known = run.ids.materials.get(grade);
    if (known !== undefined) return known;
    const [r] = yield* run.sql`
      INSERT INTO materials (grade, flute_code) VALUES (${grade}, ${flute})
      ON CONFLICT (grade) DO UPDATE SET grade = EXCLUDED.grade
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    run.ids.materials.set(grade, r!.id);
    warn(run, "Codes created because records use them", `material ${grade}`);
    return r!.id;
  });

export const ensureSupplierMaterial = (run: Run, materialId: number, supplier: string) =>
  Effect.gen(function* () {
    const key = `${materialId}|${supplier}`;
    const known = run.ids.supplierMaterials.get(key);
    if (known !== undefined) return known;
    const [r] = yield* run.sql`
      INSERT INTO supplier_materials (material_id, supplier_code,
                                      currency_code)
      SELECT ${materialId}, ${supplier}, currency_code FROM suppliers WHERE code = ${supplier}
      ON CONFLICT (material_id, supplier_code) DO UPDATE SET active = true
      RETURNING id, (xmax = 0) AS inserted
    `.pipe(Effect.flatMap(decodeIdRows));
    count(run, "supplier_materials", r!.inserted ? "inserted" : "updated");
    run.ids.supplierMaterials.set(key, r!.id);
    return r!.id;
  });

export const importMaterials = Effect.fn("OrderlineImport.materials")(function* (run: Run) {
  const rows = listRows(run.snapshot, "materials", MaterialRow);
  const done = new Set<string>();
  for (const row of rows) {
    const grade = text(row.material);
    if (grade === "") continue;
    yield* record(
      run,
      "materials",
      grade,
      Effect.gen(function* () {
        if (!done.has(grade)) {
          done.add(grade);
          const flute = yield* ensureFlute(run, row.flute);
          const [r] = yield* run.sql`
            INSERT INTO materials (grade, flute_code, description)
            VALUES (${grade}, ${flute}, ${text(row.description)})
            ON CONFLICT (grade) DO UPDATE
              SET flute_code = EXCLUDED.flute_code, description = EXCLUDED.description,
                  active = true
            RETURNING id, (xmax = 0) AS inserted
          `.pipe(Effect.flatMap(decodeIdRows));
          count(run, "materials", r!.inserted ? "inserted" : "updated");
          run.ids.materials.set(grade, r!.id);
        }
        if (text(row.supplier) === "") return;
        const supplier = yield* ensureSupplier(run, row.supplier);
        if (supplier !== null)
          yield* ensureSupplierMaterial(run, run.ids.materials.get(grade)!, supplier);
      }),
    );
  }
  yield* importPriceBands(run);
});

const pick = (row: Record<string, unknown>, names: ReadonlyArray<string>) => {
  for (const n of names) {
    const v = row[n];
    if (typeof v === "string" && v.trim() !== "") return v.trim();
  }
  return "";
};

/**
 * Supplier price bands from the Material Prices report (PCKp001): one column per band of
 * square feet ("0 To 999" -> `0_to_999`). Columns it can't recognise are reported.
 */
const importPriceBands = (run: Run) =>
  Effect.gen(function* () {
    const report = run.snapshot.reports.get("material-prices");
    if (!report) return;
    const columns = report.columns ?? Object.keys(report.rows[0] ?? {});
    const bands = priceBandColumns(columns);
    if (report.rows.length > 0 && bands.length === 0) {
      warn(
        run,
        "Material price bands not imported (report columns not recognised)",
        columns.join(", "),
      );
      return;
    }
    for (const row of report.rows) {
      const grade = pick(row, ["material", "grade", "material_code"]);
      const named = accountCode(pick(row, ["supplier", "supplier_code", "supplier_account"]));
      if (grade === "" || named === null) continue;
      const supplier = currentCode(run, "supplier", named);
      yield* record(
        run,
        "supplier_material_price_bands",
        `${grade} ${supplier}`,
        Effect.gen(function* () {
          if (!run.ids.suppliers.has(supplier)) return;
          const materialId = yield* ensureMaterial(run, grade);
          const smId = yield* ensureSupplierMaterial(run, materialId, supplier);
          const values = bands
            .map((b) => ({ ...b, price: num(row[b.column] as string, Number.NaN) }))
            .filter((b) => Number.isFinite(b.price) && b.price >= 0)
            .slice(0, 10);
          const rows: Array<Record<string, unknown>> = values.map((b, i) => ({
            supplier_material_id: smId,
            band_no: i + 1,
            from_ft2: b.from,
            to_ft2: Math.max(b.from, b.to),
            price_per_msf: b.price,
          }));
          if (!Arr.isReadonlyArrayNonEmpty(rows)) return;
          yield* run.sql`
            DELETE FROM supplier_material_price_bands WHERE supplier_material_id = ${smId}
          `;
          yield* run.sql`
            INSERT INTO supplier_material_price_bands ${run.sql.insert(rows)}
          `;
          count(run, "supplier_material_price_bands", "inserted", values.length);
        }),
      );
    }
  });

/** Text keys of a table (codes), for checks before writing. */
export const existingKeys = (run: Run, query: string) =>
  run.sql.unsafe(query).pipe(
    Effect.flatMap(decodeTextKeys),
    Effect.map((rows) => new Set(rows.map((r) => r.key))),
    Effect.orDie,
  );
