/**
 * The Notion CRM import: how a row is read (pure), and a made-up export (ZZ names) loaded end
 * to end, loaded again (nothing added twice), and dry-run (nothing left behind).
 *
 * Tests share the database and never clean up, so every company name is random: the import
 * matches against every account in it.
 */
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import { NodeServices } from "@effect/platform-node";
import { describe, expect, it, layer } from "@effect/vitest";
import { CustomerRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { CustomerHandlers } from "../src/customers/handlers.ts";
import { NotionImport } from "../src/notion-import/Importer.ts";
import {
  codeFor,
  compactKey,
  companyDomains,
  companyKey,
  namesOf,
  readPage,
  shareAWord,
  splitContacts,
  stageOf,
  startsTheOther,
  takePostcode,
} from "../src/notion-import/mapping.ts";
import { fixtures, testLayer, zz } from "./support.ts";

// ---- reading a row -----------------------------------------------------------------------

const block = (type: string, text: string, extra: object = {}) => ({
  type,
  [type]: { rich_text: [{ plain_text: text }], ...extra },
});

describe("Notion rows", () => {
  it("compares company names without legal words or punctuation", () => {
    expect(companyKey("Acme Mfg. Ltd.")).toBe(companyKey("ACME"));
    expect(companyKey("Smith & Sons Inc")).toBe("smith and sons");
    expect(companyKey("Riplee’s Ranch")).toBe(companyKey("Riplees Ranch"));
  });

  it("finds a name with an aside, other spacing or words added at the end", () => {
    expect(compactKey("Zed Screen (DBA Someone)")).toBe(compactKey("Zed Screen"));
    expect(compactKey("Zed Beverage")).toBe(compactKey("ZedBeverage (Imports Co"));
    expect(startsTheOther("Quill Express Canada", "Quill Express")).toBe(true);
    expect(startsTheOther("Quillon", "Quillon Horticultural Ltd.")).toBe(true);
    expect(startsTheOther("Box", "Box Master")).toBe(false);
    expect(startsTheOther("Acme Box", "Acme Bags")).toBe(false);
  });

  it("tells a company from a sister company that shares its mail domain", () => {
    expect(shareAWord("Zorbo Controls", "Zorbo Intelligent Building")).toBe(true);
    expect(shareAWord("Hilltop Brewing", "Brightwater Cocktails")).toBe(false);
    expect(shareAWord("Acme Packaging", "Zed Packaging")).toBe(false);
    expect(namesOf("Q-Pac (Quillon Pacific)")).toEqual([
      "Q-Pac (Quillon Pacific)",
      "Quillon Pacific",
    ]);
    expect(namesOf("Zelko (Canada) Ltd.")).toEqual(["Zelko (Canada) Ltd."]);
    expect(namesOf("Quark Composites (QX?)")).toHaveLength(1);
    expect(startsTheOther("Canada Nurseryland", "Canada")).toBe(false);
  });

  it("matches by a company's own mail domain, never a shared one", () => {
    expect(companyDomains("ap@zzbox.ca; jo@gmail.com, x@rlpackaging.ca")).toEqual(["zzbox.ca"]);
  });

  it("splits the Contact column into people", () => {
    expect(splitContacts("Jane Roe, Sam Poe & Lee / -")).toEqual(["Jane Roe", "Sam Poe", "Lee"]);
    expect(splitContacts("Tom and Ann Smith")).toEqual(["Tom", "Ann Smith"]);
  });

  it("reads each status as a stage, Owned as a customer", () => {
    expect(stageOf("Follow Up").stage).toBe("follow_up");
    expect(stageOf("Available").stage).toBe("lead");
    expect(stageOf("")).toMatchObject({ stage: "lead", known: true });
    expect(stageOf("Owned")).toMatchObject({ stage: null, owned: true });
    expect(stageOf("Parked")).toMatchObject({ stage: "lead", known: false });
  });

  it("gives a new prospect a free house-style code", () => {
    expect(codeFor("Zephyr Quill Box Farm", new Set())).toBe("ZQB001");
    expect(codeFor("Zephyr Quill Box Farm", new Set(["ZQB001"]))).toBe("ZQB002");
    expect(codeFor("Acme Ltd", new Set())).toBe("ACM001");
    expect(codeFor("Big Box", new Set())).toBe("BBO001");
  });

  it("takes the postcode out of a one-line address", () => {
    expect(takePostcode("1 Main St, Abbotsford, BC V2S1A1")).toEqual({
      rest: "1 Main St, Abbotsford, BC",
      postcode: "V2S 1A1",
    });
  });

  it("reads the page template: background, dated history, open action items", () => {
    const page = readPage([
      block("heading_1", "Background info"),
      block("bulleted_list_item", "Makes cookies"),
      block("heading_1", "History of interactions"),
      { type: "unsupported", unsupported: {} },
      block("paragraph", "met at a show"),
      block("bulleted_list_item", "2026-05-20 - sent samples"),
      { ...block("bulleted_list_item", "two styles"), children: [block("paragraph", "RSC")] },
      block("bulleted_list_item", "2026-02-30 - not a real date"),
      block("bulleted_list_item", "2026-06-01"),
      block("heading_1", "Action items"),
      block("to_do", "call back", { checked: false }),
      block("to_do", "done already", { checked: true }),
    ]);
    expect(page.background).toEqual(["Makes cookies"]);
    expect(page.history).toEqual([
      { on: null, text: "met at a show" },
      { on: "2026-05-20", text: "sent samples\ntwo styles\n  RSC\n2026-02-30 - not a real date" },
      { on: "2026-06-01", text: "" },
    ]);
    expect(page.actions).toEqual(["call back"]);
    expect(page.unreadable).toBe(1);
  });
});

// ---- end to end --------------------------------------------------------------------------

const property = {
  title: (text: string) => ({ type: "title", title: [{ plain_text: text }] }),
  text: (text: string) => ({ type: "rich_text", rich_text: text ? [{ plain_text: text }] : [] }),
  status: (name: string) => ({ type: "status", status: name ? { name } : null }),
  date: (start: string) => ({ type: "date", date: start ? { start } : null }),
  email: (email: string) => ({ type: "email", email: email || null }),
  phone: (phone: string) => ({ type: "phone_number", phone_number: phone || null }),
  people: (...names: ReadonlyArray<string>) => ({
    type: "people",
    people: names.map((name) => ({ object: "user", name, person: { email: "" } })),
  }),
};

interface Row {
  readonly id: string;
  readonly name: string;
  readonly status?: string;
  readonly holders?: ReadonlyArray<string>;
  readonly contact?: string;
  readonly email?: string;
  readonly phone?: string;
  readonly address?: string;
  readonly lastContact?: string;
  readonly page?: ReadonlyArray<unknown>;
}

const writeExport = (rows: ReadonlyArray<Row>) => {
  const dir = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "rl-one-notion-"));
  NodeFs.mkdirSync(NodePath.join(dir, "bodies"));
  const notionRows = rows.map((r) => ({
    object: "page",
    id: r.id,
    created_time: "2025-01-15T18:00:00.000Z",
    archived: false,
    in_trash: false,
    properties: {
      "Company Name": property.title(r.name),
      Status: property.status(r.status ?? ""),
      "Account Holder": property.people(...(r.holders ?? [])),
      Contact: property.text(r.contact ?? ""),
      Email: property.email(r.email ?? ""),
      Phone: property.phone(r.phone ?? ""),
      Address: property.text(r.address ?? ""),
      "Last Contact": property.date(r.lastContact ?? ""),
      "Expected Close": property.date(""),
      Added: { type: "created_time", created_time: "2025-01-15T18:00:00.000Z" },
    },
  }));
  NodeFs.writeFileSync(NodePath.join(dir, "sales_crm.json"), JSON.stringify({ rows: notionRows }));
  for (const r of rows)
    if (r.page)
      NodeFs.writeFileSync(NodePath.join(dir, "bodies", `${r.id}.json`), JSON.stringify(r.page));
  return dir;
};

const runImport = (input: string, dryRun = false) =>
  NotionImport.use((s) => s.run({ input, dryRun })).pipe(Effect.provide(NodeServices.layer));

const Count = Schema.Array(Schema.Struct({ n: Schema.Int }));
const countOf = (query: Effect.Effect<ReadonlyArray<unknown>, unknown, SqlClient.SqlClient>) =>
  query.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Count)),
    Effect.map((rows) => rows[0]!.n),
    Effect.orDie,
  );

/** A rep whose name is random, so no other test's rep can match it. */
const makeRep = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const code = zz("R").slice(0, 6);
  const surname = `Zq${zz().slice(2, 8).toLowerCase()}`;
  yield* sql`
    INSERT INTO reference_codes (kind, code, description) VALUES ('rep', ${code}, ${`Samuel ${surname}`})
  `.pipe(Effect.orDie);
  return { code, notionName: `Sam ${surname}` };
});

layer(testLayer(Layer.mergeAll(CustomerHandlers, NotionImport.layer)), { timeout: 60_000 })(
  "Notion import",
  (it) => {
    it.effect(
      "adds prospects, fills blanks and the rep on a match, and loads again unchanged",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const rep = yield* makeRep;
          const tag = zz().slice(2);
          const existing = yield* fixtures.customer(zz("C"), { name: `ZZ Match ${tag} Ltd.` });
          const oldRep = yield* makeRep;
          yield* sql`
          UPDATE customers
          SET email = ${`kept@m${tag}.test`}, notes = 'Made in RL One', rep_code = ${oldRep.code},
              address_lines = '{"5 Old Rd"}', city = 'Mission', region = 'BC'
          WHERE code = ${existing}`.pipe(Effect.orDie);
          const newName = `ZZ${tag}`;
          const pageNew = `n-${tag}-1`;
          const pageMatch = `n-${tag}-2`;
          const input = writeExport([
            {
              id: pageNew,
              name: newName,
              status: "Quoted",
              holders: [rep.notionName],
              contact: "Jane Roe",
              email: `jane@n${tag}.test`,
              phone: "604-555-0100",
              address: "1 Main St, Abbotsford, BC V2S 1A1",
              lastContact: "2026-06-03",
              page: [
                block("heading_1", "History of interactions"),
                block("bulleted_list_item", "2026-05-20 - sent samples"),
                block("bulleted_list_item", "2026-06-01 - quoted RSC"),
              ],
            },
            {
              id: pageMatch,
              name: `zz match ${tag}`,
              status: "Owned",
              holders: [rep.notionName, "Kit Zz"],
              contact: "Sam Poe, Lee Roe",
              email: `notion@m${tag}.test`,
              phone: "604-555-0199",
              address: "Mission",
              page: [
                block("heading_1", "Background info"),
                block("bulleted_list_item", "Buys mailers"),
              ],
            },
          ]);

          const report = yield* runImport(input);
          expect(report.counts["accounts created"]).toBe(1);
          expect(report.counts["accounts matched by name"]).toBe(1);
          expect(report.counts["reps changed to Notion's account holder"]).toBe(1);
          expect(report.filled).toEqual({ phone: 1 });

          const customers = yield* RpcTest.makeClient(CustomerRpcs);
          const created = report.placements.find((p) => p.pageId === pageNew)!;
          expect(created.how).toBe("created");
          expect(created.code).toMatch(/^ZZ/);
          const prospect = yield* customers.getCustomer({ code: created.code as never });
          expect(prospect).toMatchObject({
            name: newName,
            accountType: "prospect",
            pipelineStage: "quoted",
            repCode: rep.code,
            phone: "604-555-0100",
            city: "Abbotsford",
            region: "BC",
            postcode: "V2S 1A1",
          });
          expect(prospect.addressLines).toEqual(["1 Main St"]);
          expect(prospect.createdAt.toISOString()).toBe("2025-01-15T18:00:00.000Z");
          // Two dated entries and the last contact date, which no entry has.
          expect(prospect.sales.lastContactOn).toBe("2026-06-03");
          const log = yield* customers.listCustomerActivities({
            customerCode: created.code as never,
          });
          expect(log.map((a) => [a.occurredOn, a.notes])).toEqual(
            expect.arrayContaining([
              ["2026-05-20", "sent samples"],
              ["2026-06-01", "quoted RSC"],
              ["2026-06-03", "Last contact, as recorded in the Notion CRM"],
            ]),
          );
          expect(log.every((a) => a.loggedBy === "Notion import")).toBe(true);

          // The match keeps its email, address and notes; it gains the phone, contacts and a note,
          // and its rep becomes Notion's account holder. The note gives Notion's other email.
          const matched = yield* customers.getCustomer({ code: existing as never });
          expect(matched).toMatchObject({
            email: `kept@m${tag}.test`,
            phone: "604-555-0199",
            repCode: rep.code,
            accountType: "customer",
            pipelineStage: null,
          });
          expect(matched.notes).toBe(
            "Made in RL One\n\nFrom the Notion CRM:\nBackground:\nBuys mailers\nAlso looked after by: Kit Zz\n" +
              `Email in Notion: notion@m${tag}.test`,
          );
          const people = yield* customers.listContacts({ customerCode: existing as never });
          expect(people.map((c) => `${c.forename} ${c.surname}`).sort()).toEqual([
            "Lee Roe",
            "Sam Poe",
          ]);

          // Again: nothing new.
          const again = yield* runImport(input);
          expect(again.counts["accounts created"]).toBeUndefined();
          expect(again.counts["accounts placed by an earlier import"]).toBe(2);
          expect(again.counts["contacts added"]).toBe(0);
          expect(again.counts["logged contacts added"]).toBe(0);
          expect(again.counts["skipped: logged contacts already imported or repeated"]).toBe(3);
          expect(again.counts["account notes added"]).toBe(0);
          expect(again.counts["accounts updated"]).toBeUndefined();
          expect(
            yield* countOf(sql`SELECT count(*)::int AS n FROM customers WHERE name = ${newName}`),
          ).toBe(1);
        }),
    );

    it.effect("takes the rep from the row contacted last when Notion has a company twice", () =>
      Effect.gen(function* () {
        const recent = yield* makeRep;
        const older = yield* makeRep;
        const name = `ZZ${zz().slice(2)}`;
        const report = yield* runImport(
          writeExport([
            { id: `t1-${name}`, name, holders: [recent.notionName], lastContact: "2026-06-22" },
            { id: `t2-${name}`, name, holders: [older.notionName], lastContact: "2025-12-03" },
          ]),
        );
        const [first, second] = report.placements.filter((p) => p.notionName === name);
        expect(second!.code).toBe(first!.code);
        expect(report.counts["reps changed to Notion's account holder"]).toBeUndefined();
        const customers = yield* RpcTest.makeClient(CustomerRpcs);
        const account = yield* customers.getCustomer({ code: first!.code as never });
        expect(account.repCode).toBe(recent.code);
      }),
    );

    it.effect("a dry run reports and leaves nothing behind", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const name = `ZZ${zz().slice(2)}`;
        // One with an address and one without: the same INSERT takes both.
        const report = yield* runImport(
          writeExport([
            { id: `d-${name}`, name, contact: "Ann Doe", lastContact: "2026-01-02" },
            { id: `d2-${name}`, name: `${name}Q`, address: "9 Elm St, Mission, BC" },
            { id: `d3-${name}`, name: `${name}R`, address: "Langley" },
          ]),
          true,
        );
        const town = report.placements.find((p) => p.pageId === `d3-${name}`)!;
        expect(town.how).toBe("created");
        expect(report.dryRun).toBe(true);
        expect(report.counts["accounts created"]).toBe(3);
        expect(report.counts["logged contacts added"]).toBe(1);
        expect(
          yield* countOf(sql`SELECT count(*)::int AS n FROM customers WHERE name = ${name}`),
        ).toBe(0);
        expect(
          yield* countOf(
            sql`SELECT count(*)::int AS n FROM notion_import_keys WHERE source_key = ${`d-${name}`}`,
          ),
        ).toBe(0);
      }),
    );
  },
);
