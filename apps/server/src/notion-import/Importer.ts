/**
 * Loads the sales team's Notion CRM export into RL One (docs/notion-import.md).
 *
 * Each Notion company is matched to an account already in RL One, by name and then by email
 * or website domain, or becomes a new prospect. A matched account gains what it lacks: a
 * blank phone, email or address, a stage if it is a prospect without one, contacts it does not
 * have, the dated history as logged contacts, and Notion's background as a note. Its rep
 * becomes Notion's account holder. Nothing else is overwritten: a phone, email or address that
 * differs from Notion's stays, and the note gives Notion's. Every row the import adds is recorded in `notion_import_keys`, so
 * running it again adds nothing twice.
 */
import { createHash } from "node:crypto";
import type { PipelineStage } from "@rl-one/domain";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { Path } from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { parseAddress } from "../orderline-import/mapping.ts";
import {
  addressLines,
  type CompanyPage,
  codeFor,
  compactKey,
  companyDomains,
  companyKey,
  NotionBlocks,
  type NotionCompany,
  NotionDatabaseFile,
  namesOf,
  personKey,
  readCompany,
  readPage,
  shareAWord,
  splitContacts,
  splitName,
  stageOf,
  startsTheOther,
  takePostcode,
  websiteDomain,
} from "./mapping.ts";

/** The `auth_user` the import writes `created_by` as. It has no sign-in. */
export const NOTION_IMPORT_USER = {
  id: "notion-import",
  name: "Notion import",
  email: "notion-import@rlpackaging.ca",
} as const;

export class NotionImportError extends Schema.TaggedError<NotionImportError>()(
  "NotionImportError",
  { message: Schema.String },
) {}

export interface NotionImportOptions {
  /** The directory `tools/notion-export/pull.py` wrote. */
  readonly input: string;
  readonly dryRun: boolean;
}

/** How one Notion company was placed. */
export interface Placement {
  readonly pageId: string;
  readonly notionName: string;
  readonly code: string;
  readonly accountName: string;
  readonly how: "created" | "name" | "similar name" | "domain" | "earlier import";
  readonly status: string;
}

export interface NotionImportReport {
  readonly dryRun: boolean;
  readonly companies: number;
  readonly counts: Readonly<Record<string, number>>;
  /** Fields filled on accounts that were already in RL One, by field. */
  readonly filled: Readonly<Record<string, number>>;
  readonly placements: ReadonlyArray<Placement>;
  readonly warnings: ReadonlyArray<{
    readonly category: string;
    readonly count: number;
    /** Every one, for the report file; the console shows the first few. */
    readonly examples: ReadonlyArray<string>;
  }>;
}

/** A new account with no address in Notion: the columns' own defaults. */
const NO_ADDRESS = { address_lines: [], city: "", region: "", country: "CA", postcode: "" };

class DryRun extends Schema.TaggedError<DryRun>()("DryRun", {}) {}

const AccountRow = Schema.Struct({
  code: Schema.String,
  name: Schema.String,
  account_type: Schema.String,
  phone: Schema.String,
  email: Schema.String,
  rep_code: Schema.NullOr(Schema.String),
  has_address: Schema.Boolean,
  address_text: Schema.String,
  pipeline_stage: Schema.NullOr(Schema.String),
});
type AccountRow = typeof AccountRow.Type;
const ContactRow = Schema.Struct({
  customer_code: Schema.String,
  forename: Schema.String,
  surname: Schema.String,
  email: Schema.String,
});
const RepRow = Schema.Struct({ code: Schema.String, description: Schema.String });
const KeyRow = Schema.Struct({
  entity: Schema.String,
  source_key: Schema.String,
  customer_code: Schema.String,
});
const IdRow = Schema.Struct({ id: Schema.Int, customer_code: Schema.String, k: Schema.String });
const decode =
  <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  (rows: unknown) =>
    Schema.decodeUnknownEffect(Schema.Array(schema))(rows).pipe(Effect.orDie);

/** Rows per INSERT: well under Postgres' 65,535 parameters for the widest table here. */
const CHUNK = 400;
const chunks = <A>(rows: ReadonlyArray<A>): ReadonlyArray<Arr.NonEmptyReadonlyArray<A>> => {
  const out: Array<Arr.NonEmptyReadonlyArray<A>> = [];
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    if (Arr.isReadonlyArrayNonEmpty(chunk)) out.push(chunk);
  }
  return out;
};

/** The same number, however it is written. A leading 1 and an extension are ignored. */
const samePhone = (a: string, b: string) => {
  const ten = (s: string) =>
    s
      .replace(/\D/g, "")
      .replace(/^1(?=\d{10})/, "")
      .slice(0, 10);
  return ten(a) === ten(b);
};
/** The same text, ignoring case, spacing and punctuation; or one holds the other. */
const sameText = (a: string, b: string) => {
  const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const [x, y] = [plain(a), plain(b)];
  return x === y || (x !== "" && y !== "" && (x.includes(y) || y.includes(x)));
};

const hash = (text: string) => createHash("sha1").update(text).digest("hex").slice(0, 16);

/** "Sam Lee" is the rep "Samuel Lee": same surname, one first name starts the other. */
const sameRep = (notion: string, rep: string) => {
  const a = notion.toLowerCase().split(/\s+/).filter(Boolean);
  const b = rep.toLowerCase().split(/\s+/).filter(Boolean);
  if (a.length < 2 || b.length < 2) return a.join(" ") === b.join(" ");
  return a.at(-1) === b.at(-1) && (a[0]!.startsWith(b[0]!) || b[0]!.startsWith(a[0]!));
};

/** What Notion knows that RL One has no field for, as lines of the account's notes. */
const noteFor = (
  company: NotionCompany,
  page: CompanyPage | undefined,
  extraHolders: string,
  differs: ReadonlyArray<string>,
) => {
  const lines: Array<string> = [];
  if (page && page.background.length > 0) lines.push("Background:", ...page.background);
  if (page && page.actions.length > 0) lines.push("Action items:", ...page.actions);
  if (page && page.other.length > 0) lines.push(...page.other);
  if (company.website) lines.push(`Website: ${company.website}`);
  if (extraHolders) lines.push(`Also looked after by: ${extraHolders}`);
  if (company.expectedCloseOn) lines.push(`Expected close: ${company.expectedCloseOn}`);
  if (company.estimatedValue) lines.push(`Estimated value: ${company.estimatedValue}`);
  if (company.status && stageOf(company.status).known === false)
    lines.push(`Notion status: ${company.status}`);
  lines.push(...differs);
  return lines.length === 0 ? "" : `From the Notion CRM:\n${lines.join("\n")}`;
};

export class NotionImport extends Context.Service<
  NotionImport,
  {
    readonly run: (
      options: NotionImportOptions,
    ) => Effect.Effect<NotionImportReport, NotionImportError, FileSystem | Path>;
  }
>()("rl-one/notion-import/NotionImport") {
  static readonly layer = Layer.effect(
    NotionImport,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      /** The export: every company and the page it has, if the export read it. */
      const readExport = Effect.fn("NotionImport.readExport")(function* (input: string) {
        const fs = yield* FileSystem;
        const path = yield* Path;
        const file = path.join(input, "sales_crm.json");
        const raw = yield* fs.readFileString(file).pipe(
          Effect.mapError(
            () =>
              new NotionImportError({
                message: `cannot read ${file}: is it the export directory?`,
              }),
          ),
        );
        const database = yield* Schema.decodeUnknownEffect(
          Schema.fromJsonString(NotionDatabaseFile),
        )(raw).pipe(
          Effect.mapError(
            (e) =>
              new NotionImportError({ message: `${file} is not a Notion export: ${e.message}` }),
          ),
        );
        const pages = new Map<string, CompanyPage>();
        for (const row of database.rows) {
          const pageFile = path.join(input, "bodies", `${row.id}.json`);
          if (!(yield* fs.exists(pageFile).pipe(Effect.orElseSucceed(() => false)))) continue;
          const blocks = yield* fs.readFileString(pageFile).pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(NotionBlocks))),
            Effect.mapError(
              () => new NotionImportError({ message: `${pageFile} is not a Notion page export` }),
            ),
          );
          pages.set(row.id, readPage(blocks));
        }
        return { rows: database.rows, pages };
      });

      const run = Effect.fn("NotionImport.run")(function* (options: NotionImportOptions) {
        const { rows, pages } = yield* readExport(options.input);
        const counts: Record<string, number> = {};
        const filled: Record<string, number> = {};
        const warnings = new Map<string, Array<string>>();
        const placements: Array<Placement> = [];
        const bump = (key: string, by = 1) => {
          counts[key] = (counts[key] ?? 0) + by;
        };
        const warn = (category: string, example: string) => {
          const list = warnings.get(category) ?? [];
          list.push(example);
          warnings.set(category, list);
        };

        const load = Effect.gen(function* () {
          yield* sql`
            INSERT INTO auth_user (id, name, email, email_verified)
            VALUES (${NOTION_IMPORT_USER.id}, ${NOTION_IMPORT_USER.name},
                    ${NOTION_IMPORT_USER.email}, false)
            ON CONFLICT (id) DO NOTHING
          `;
          const accounts = yield* sql`
            SELECT code, name, account_type, phone, email, rep_code,
                   (cardinality(address_lines) > 0 OR city <> '') AS has_address,
                   concat_ws(' ', array_to_string(address_lines, ' '), city, region, postcode)
                     AS address_text,
                   pipeline_stage
            FROM customers
          `.pipe(Effect.flatMap(decode(AccountRow)));
          const contacts = yield* sql`
            SELECT customer_code, forename, surname, email FROM contacts
          `.pipe(Effect.flatMap(decode(ContactRow)));
          const reps = yield* sql`
            SELECT code, description FROM reference_codes WHERE kind = 'rep' AND active
          `.pipe(Effect.flatMap(decode(RepRow)));
          const keyRows = yield* sql`
            SELECT entity, source_key, customer_code FROM notion_import_keys
          `.pipe(Effect.flatMap(decode(KeyRow)));

          const byCode = new Map(accounts.map((a) => [a.code, a]));
          const keys = new Set(keyRows.map((k) => `${k.entity}|${k.source_key}`));
          const placedEarlier = new Map(
            keyRows
              .filter((k) => k.entity === "account")
              .map((k) => [k.source_key, k.customer_code]),
          );
          const byName = new Map<string, Set<string>>();
          const byCompact = new Map<string, Set<string>>();
          const byDomain = new Map<string, Set<string>>();
          const people = new Map<string, Set<string>>();
          const index = (map: Map<string, Set<string>>, key: string, code: string) => {
            if (key === "") return;
            const set = map.get(key) ?? new Set<string>();
            set.add(code);
            map.set(key, set);
          };
          for (const a of accounts) {
            index(byName, companyKey(a.name), a.code);
            index(byCompact, compactKey(a.name), a.code);
            for (const d of companyDomains(a.email)) index(byDomain, d, a.code);
          }
          for (const c of contacts) {
            for (const d of companyDomains(c.email)) index(byDomain, d, c.customer_code);
            index(people, c.customer_code, personKey(c.forename, c.surname));
          }
          const taken = new Set(accounts.map((a) => a.code));
          const repFor = (name: string) => reps.find((r) => sameRep(name, r.description));
          // Notion has some companies twice. The rep comes from the row contacted last, so an
          // account's rep this run is set by the row with the latest Last Contact so far.
          const repSetOn = new Map<string, string>();
          const contactedLast = (code: string, on: string) => {
            const before = repSetOn.get(code);
            if (before !== undefined && on <= before) return false;
            repSetOn.set(code, on);
            return true;
          };

          const newAccounts: Array<Record<string, unknown>> = [];
          const newContacts: Array<Record<string, unknown> & { k: string }> = [];
          const newActivities: Array<Record<string, unknown> & { k: string }> = [];
          const newKeys: Array<Record<string, unknown>> = [];
          const notes: Array<{ code: string; note: string; key: string }> = [];
          const updates: Array<{ code: string; columns: Record<string, unknown> }> = [];

          for (const row of rows) {
            const company = readCompany(row);
            if (row.archived === true || row.in_trash === true) {
              bump("skipped: archived in Notion");
              continue;
            }
            if (company.name === "") {
              warn("Rows with no company name (not imported)", company.pageId);
              continue;
            }
            const page = pages.get(company.pageId);
            if (page === undefined) warn("Pages the export did not read", company.name);
            if (page && page.unreadable > 0)
              bump("unreadable blocks (template buttons)", page.unreadable);
            const status = stageOf(company.status);
            if (!status.known)
              warn(
                "Statuses Notion has that RL One does not (imported as Lead)",
                `${company.name}: ${company.status}`,
              );

            const [holder, ...others] = company.holders;
            const rep = holder ? repFor(holder.name) : undefined;
            if (holder && !rep)
              warn(
                "Account holders who are not a rep in RL One",
                `${company.name}: ${holder.name}`,
              );
            const extraHolders = others.map((h) => h.name).join(", ");

            // Which account: one this import placed it in before, then a match, else a new one.
            let code = placedEarlier.get(company.pageId);
            let how: Placement["how"] = "earlier import";
            if (code !== undefined && !byCode.has(code)) code = undefined;
            // By name: exactly, then loosely, then by domain, then one name starting the other.
            const names = namesOf(company.name);
            const unique = (sets: ReadonlyArray<Set<string> | undefined>) => {
              const found = new Set(sets.flatMap((set) => [...(set ?? [])]));
              return found.size === 1 ? [...found][0]! : undefined;
            };
            if (code === undefined) {
              const named = byName.get(companyKey(company.name));
              if (named && named.size === 1) {
                code = [...named][0]!;
                how = "name";
              } else if (named && named.size > 1) {
                warn(
                  "Names that match several accounts (left as new prospects)",
                  `${company.name}: ${[...named].join(", ")}`,
                );
              }
            }
            if (code === undefined && !byName.has(companyKey(company.name))) {
              code = unique(names.map((n) => byCompact.get(compactKey(n))));
              if (code !== undefined) how = "similar name";
            }
            if (code === undefined) {
              const domains = [
                ...companyDomains(company.email),
                ...[websiteDomain(company.website)].filter(Boolean),
              ];
              const found = unique(domains.map((d) => byDomain.get(d)));
              // A shared domain alone is not enough for a lead (sister companies share an
              // accounts inbox), but is for a company sales already calls its own.
              if (
                found !== undefined &&
                (status.owned || shareAWord(company.name, byCode.get(found)!.name))
              ) {
                code = found;
                how = "domain";
              } else if (found !== undefined)
                warn(
                  "Leads that share an email domain with an account but not its name (added as prospects to check)",
                  `${company.name} ~ ${found} ${byCode.get(found)!.name}`,
                );
            }
            if (code === undefined) {
              // Only accounts that were in RL One before: two new prospects never merge this way.
              const starts = accounts.filter((a) => startsTheOther(company.name, a.name));
              if (starts.length === 1) {
                code = starts[0]!.code;
                how = "similar name";
              }
            }
            if (how === "similar name" || how === "domain")
              warn(
                `Matched by ${how === "domain" ? "email or website domain" : "a similar name"} (check)`,
                `${company.name} -> ${code} ${byCode.get(code!)?.name ?? ""}`,
              );

            const pageId = company.pageId;
            // Where an account RL One already had says otherwise, for its note.
            const differs: Array<string> = [];
            const address = (() => {
              if (company.address === "") return undefined;
              const { rest, postcode } = takePostcode(company.address);
              const parts = addressLines(rest);
              const parsed = parseAddress(parts, 4);
              // Most rows name only the town ("Langley"): that is the city, not a street.
              if (!parsed.placed && parts.length === 1 && !/\d/.test(parts[0]!))
                return { ...NO_ADDRESS, city: parts[0]!, postcode };
              return {
                address_lines: [...parsed.lines],
                city: parsed.city,
                region: parsed.region,
                country: parsed.country,
                postcode,
              };
            })();

            if (code === undefined) {
              // A new prospect. An "Owned" company no account matched is one sales trades
              // with under another name: it comes in as a prospect for staff to merge.
              code = codeFor(company.name, taken);
              taken.add(code);
              how = "created";
              if (status.owned)
                warn(
                  "Marked Owned in Notion but matched no account (added as prospects to check)",
                  `${company.name} -> ${code}`,
                );
              const account: AccountRow = {
                code,
                name: company.name,
                account_type: "prospect",
                phone: company.phone,
                email: company.email,
                rep_code: rep?.code ?? null,
                has_address: address !== undefined,
                address_text: company.address,
                pipeline_stage: status.stage,
              };
              byCode.set(code, account);
              index(byName, companyKey(company.name), code);
              index(byCompact, compactKey(company.name), code);
              for (const d of companyDomains(company.email)) index(byDomain, d, code);
              newAccounts.push({
                code,
                name: company.name,
                account_type: "prospect",
                pipeline_stage: status.stage,
                phone: company.phone,
                email: company.email,
                rep_code: rep?.code ?? null,
                // Every row of one INSERT has the same columns: a missing one would be NULL.
                ...(address ?? NO_ADDRESS),
                created_by: NOTION_IMPORT_USER.id,
                created_at: new Date(company.addedAt),
              });
              newKeys.push({ entity: "account", source_key: pageId, customer_code: code });
              if (rep) repSetOn.set(code, company.lastContactOn);
              bump("accounts created");
            } else {
              const account = byCode.get(code)!;
              if (how !== "earlier import") {
                newKeys.push({ entity: "account", source_key: pageId, customer_code: code });
                bump(`accounts matched by ${how}`);
              } else bump("accounts placed by an earlier import");
              // What the account lacks, and the rep: Notion's account holder is who looks after
              // it. RL One's phone, email and address stay (invoices and deliveries use them);
              // where Notion's differ, the note says so.
              const columns: Record<string, unknown> = {};
              if (account.phone.trim() === "" && company.phone) columns.phone = company.phone;
              else if (company.phone && !samePhone(account.phone, company.phone))
                differs.push(`Phone in Notion: ${company.phone}`);
              if (account.email.trim() === "" && company.email) columns.email = company.email;
              else if (company.email && !sameText(account.email, company.email))
                differs.push(`Email in Notion: ${company.email}`);
              const repWins = rep !== undefined && contactedLast(code, company.lastContactOn);
              if (account.rep_code === null && rep && repWins) columns.rep_code = rep.code;
              else if (rep && repWins && account.rep_code !== rep.code) {
                columns.rep_code = rep.code;
                bump("reps changed to Notion's account holder");
                warn(
                  "Rep changed to Notion's account holder",
                  `${code} ${account.name}: ${account.rep_code} -> ${rep.code}`,
                );
              }
              if (!account.has_address && address) Object.assign(columns, address);
              else if (company.address && !sameText(account.address_text, company.address))
                differs.push(`Address in Notion: ${company.address}`);
              if (
                account.account_type === "prospect" &&
                account.pipeline_stage === null &&
                status.stage !== null
              )
                columns.pipeline_stage = status.stage as PipelineStage;
              if (Object.keys(columns).length > 0) {
                updates.push({ code, columns });
                for (const field of Object.keys(columns)) {
                  const changed = field === "rep_code" && account.rep_code !== null;
                  const part = ["city", "region", "country", "postcode"].includes(field);
                  if (changed || part) continue;
                  const name = field === "address_lines" ? "address" : field;
                  filled[name] = (filled[name] ?? 0) + 1;
                }
                byCode.set(code, {
                  ...account,
                  phone: (columns.phone as string | undefined) ?? account.phone,
                  email: (columns.email as string | undefined) ?? account.email,
                  rep_code: (columns.rep_code as string | undefined) ?? account.rep_code,
                  has_address: account.has_address || address !== undefined,
                  pipeline_stage:
                    (columns.pipeline_stage as string | undefined) ?? account.pipeline_stage,
                });
              }
              if (status.owned && account.account_type === "prospect")
                warn(
                  "Marked Owned in Notion but a prospect in RL One",
                  `${company.name} -> ${code}`,
                );
            }
            placements.push({
              pageId,
              notionName: company.name,
              code,
              accountName: byCode.get(code)!.name,
              how,
              status: company.status,
            });

            // Contacts the account does not have. With one name, Notion's email and phone are theirs.
            const contactNames = splitContacts(company.contact);
            for (const full of contactNames) {
              const { forename, surname } = splitName(full);
              const person = personKey(forename, surname);
              const key = `${pageId}/${person}`;
              if (keys.has(`contact|${key}`)) {
                bump("skipped: contacts from an earlier import");
                continue;
              }
              keys.add(`contact|${key}`);
              if (people.get(code)?.has(person)) continue;
              index(people, code, person);
              newContacts.push({
                customer_code: code,
                forename,
                surname,
                email: contactNames.length === 1 ? company.email : "",
                phone: contactNames.length === 1 ? company.phone : "",
                notes: contactNames.length > 1 ? "From the Notion CRM" : "",
                k: key,
              });
            }

            // The history, one logged contact per dated entry; the last contact date too.
            const fallbackDay = company.lastContactOn || company.addedAt.slice(0, 10);
            const history = page?.history ?? [];
            const days = new Set(history.map((h) => h.on));
            const entries = history.map((h) => ({
              on: h.on ?? fallbackDay,
              notes: h.on === null ? `(No date in Notion)\n${h.text}` : h.text || "Contacted",
              key: `${pageId}/h/${hash(`${h.on ?? ""}|${h.text}`)}`,
            }));
            if (company.lastContactOn && !days.has(company.lastContactOn))
              entries.push({
                on: company.lastContactOn,
                notes: "Last contact, as recorded in the Notion CRM",
                key: `${pageId}/last`,
              });
            for (const e of entries) {
              if (keys.has(`activity|${e.key}`)) {
                bump("skipped: logged contacts already imported or repeated");
                continue;
              }
              keys.add(`activity|${e.key}`);
              newActivities.push({
                customer_code: code,
                occurred_on: e.on,
                notes: e.notes,
                created_by: NOTION_IMPORT_USER.id,
                k: e.key,
              });
            }

            const note = noteFor(company, page, extraHolders, differs);
            if (note !== "" && !keys.has(`notes|${pageId}`)) {
              keys.add(`notes|${pageId}`);
              notes.push({ code, note, key: pageId });
            }
          }

          // Write it all, a few hundred rows a statement.
          for (const chunk of chunks(newAccounts))
            yield* sql`INSERT INTO customers ${sql.insert(chunk)}`;
          for (const u of updates)
            yield* sql`UPDATE customers SET ${sql.update(u.columns)}, updated_at = now() WHERE code = ${u.code}`;
          if (updates.length > 0) bump("accounts updated", updates.length);
          for (const n of notes) {
            yield* sql`
              UPDATE customers
              SET notes = CASE WHEN btrim(notes) = '' THEN ${n.note}
                               ELSE notes || E'\\n\\n' || ${n.note} END,
                  updated_at = now()
              WHERE code = ${n.code}
            `;
            newKeys.push({ entity: "notes", source_key: n.key, customer_code: n.code });
          }
          bump("account notes added", notes.length);
          const keyed = (entity: string, inserted: ReadonlyArray<typeof IdRow.Type>) => {
            for (const r of inserted)
              newKeys.push({
                entity,
                source_key: r.k,
                customer_code: r.customer_code,
                target_id: r.id,
              });
          };
          // INSERT … VALUES returns its rows in the order given: row i is chunk[i].
          for (const chunk of chunks(newContacts)) {
            const inserted = yield* sql`
              INSERT INTO contacts ${sql.insert(Arr.map(chunk, ({ k: _k, ...c }) => c))}
              RETURNING id, customer_code, ''::text AS k
            `.pipe(Effect.flatMap(decode(IdRow)));
            keyed(
              "contact",
              inserted.map((r, i) => ({ ...r, k: chunk[i]!.k })),
            );
          }
          bump("contacts added", newContacts.length);
          for (const chunk of chunks(newActivities)) {
            const inserted = yield* sql`
              INSERT INTO customer_activities ${sql.insert(Arr.map(chunk, ({ k: _k, ...a }) => a))}
              RETURNING id, customer_code, ''::text AS k
            `.pipe(Effect.flatMap(decode(IdRow)));
            keyed(
              "activity",
              inserted.map((r, i) => ({ ...r, k: chunk[i]!.k })),
            );
          }
          bump("logged contacts added", newActivities.length);
          for (const chunk of chunks(newKeys))
            yield* sql`INSERT INTO notion_import_keys ${sql.insert(Arr.map(chunk, (k) => ({ target_id: null, ...k })))}`;
        });

        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* load;
              if (options.dryRun) return yield* new DryRun();
            }),
          )
          .pipe(
            Effect.catchTag("DryRun", () => Effect.void),
            Effect.orDie,
          );

        return {
          dryRun: options.dryRun,
          companies: rows.length,
          counts,
          filled,
          placements,
          warnings: [...warnings].map(([category, list]) => ({
            category,
            count: list.length,
            examples: list,
          })),
        };
      });

      return NotionImport.of({ run });
    }),
  );
}
