import { expect, layer } from "@effect/vitest";
import { type CommentKind, CommentRpcs, RecordTabsRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { CommentHandlers } from "../src/comments/handlers.ts";
import { RecordTabsHandlers } from "../src/record-tabs/handlers.ts";
import { asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

/** The counts on a record page's tabs (docs/ui.md). */

const TestLive = testLayer(Layer.merge(RecordTabsHandlers, CommentHandlers));

layer(TestLive)("Record tabs", (it) => {
  const addFile = (column: string, value: string | number) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO attachments ${sql.insert({
          [column]: value,
          file_name: "zz.pdf",
          content_type: "application/pdf",
          size_bytes: 4,
          content: new Uint8Array([37, 80, 68, 70]),
        })}`;
    });

  it.effect("counts a record's files and comments, and nobody else's", () =>
    Effect.gen(function* () {
      const tabs = yield* RpcTest.makeClient(RecordTabsRpcs);
      const comments = yield* RpcTest.makeClient(CommentRpcs);
      const code = yield* fixtures.customer(zz("TA"));
      const other = yield* fixtures.customer(zz("TB"));
      const count = (key: string) => tabs.countRecordTabs({ kind: "customer", key });
      expect(yield* count(code)).toEqual({ documents: 0, comments: 0 });

      yield* addFile("customer_code", code);
      yield* addFile("customer_code", code);
      yield* comments.addComment({ kind: "customer", key: code, body: "ZZ hello", mentions: [] });
      expect(yield* count(code)).toEqual({ documents: 2, comments: 1 });
      expect(yield* count(code.toLowerCase())).toEqual({ documents: 2, comments: 1 });
      expect(yield* count(other)).toEqual({ documents: 0, comments: 0 });
    }),
  );

  it.effect("counts an item's linked documents with its files", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const tabs = yield* RpcTest.makeClient(RecordTabsRpcs);
      const { specId, specNo } = yield* fixtures.spec(yield* fixtures.customer(zz("TC")));
      yield* addFile("spec_id", specId);
      yield* sql`INSERT INTO spec_documents ${sql.insert({ spec_id: specId, reference: "ZZ art" })}`;
      const counts = yield* tabs.countRecordTabs({ kind: "spec", key: specNo });
      expect(counts).toMatchObject({ documents: 2, comments: 0 });

      // An original quote file counts only for staff who may see it.
      yield* sql`
        INSERT INTO attachments ${sql.insert({
          spec_id: specId,
          file_name: "zz docket.xlsx",
          content_type: "application/vnd.ms-excel",
          size_bytes: 4,
          content: new Uint8Array([1, 2, 3, 4]),
          original_quote: true,
        })}`;
      const documents = (roles: Parameters<typeof asRoles>[0]) =>
        tabs.countRecordTabs({ kind: "spec", key: specNo }).pipe(
          asRoles(roles),
          Effect.map((c) => c.documents),
        );
      expect(yield* documents(["estimating"])).toBe(3);
      expect(yield* documents(["shopfloor"])).toBe(2);
    }),
  );

  it.effect("counts an item's order lines, jobs and samples over its versions", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const tabs = yield* RpcTest.makeClient(RecordTabsRpcs);
      const customerCode = yield* fixtures.customer(zz("TE"));
      const { specId, specVersionId, specNo } = yield* fixtures.spec(customerCode);
      const other = yield* fixtures.spec(customerCode);
      const item = (key: string) =>
        tabs.countRecordTabs({ kind: "spec", key }).pipe(Effect.map((counts) => counts.item));
      expect(yield* item(specNo)).toEqual({ orderLines: 0, jobs: 0, samples: 0 });

      const [second] = yield* sql<{ id: number }>`
        INSERT INTO spec_versions ${sql.insert({ spec_id: specId, version_no: 2, status: "pending" })}
        RETURNING id`;
      const orderNo = 89_999_998;
      yield* sql`
        INSERT INTO sales_orders ${sql.insert({ order_no: orderNo, customer_code: customerCode })}`;
      for (const [i, versionId] of [specVersionId, second!.id].entries()) {
        const partId = yield* fixtures.finishedPart(versionId, customerCode);
        yield* sql`
          INSERT INTO sales_order_lines ${sql.insert({
            order_no: orderNo,
            line_no: i + 1,
            part_id: partId,
            order_type: "sales_and_works",
            quantity: 500,
            price: 1.5,
            due_on: "2034-07-15",
          })}`;
        yield* sql`
          INSERT INTO works_orders ${sql.insert({
            wo_no: 89_999_990 + i,
            part_id: partId,
            quantity: 500,
            due_on: "2034-07-15",
          })}`;
      }
      yield* sql`
        INSERT INTO spec_samples ${sql.insert({
          spec_id: specId,
          sample_no: 1,
          version_no: 1,
          requested_on: "2034-07-01",
          quantity: 1,
        })}`;
      expect(yield* item(specNo.toLowerCase())).toEqual({ orderLines: 2, jobs: 2, samples: 1 });
      expect(yield* item(other.specNo)).toEqual({ orderLines: 0, jobs: 0, samples: 0 });
      // Staff who may not open the lists get no counts, and an outside designer nothing at all.
      expect(yield* item(specNo).pipe(asRoles(["driver"]))).toEqual({
        orderLines: null,
        jobs: null,
        samples: null,
      });
      const refused = yield* item(specNo).pipe(asRoles(["designer"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden" });
    }).pipe(rolledBack),
  );

  it.effect("counts nothing for a record that isn't there, and finds one by a padded key", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const tabs = yield* RpcTest.makeClient(RecordTabsRpcs);
      const comments = yield* RpcTest.makeClient(CommentRpcs);
      const documents = (kind: CommentKind, key: string) =>
        tabs.countRecordTabs({ kind, key }).pipe(Effect.map((counts) => counts.documents));
      for (const kind of ["customer", "supplier", "spec"] as const) {
        expect(yield* documents(kind, zz("NO"))).toBe(0);
        expect(yield* documents(kind, " ")).toBe(0);
      }
      const numbered = ["quote", "salesOrder", "job", "purchaseOrder", "despatch"] as const;
      for (const kind of numbered) {
        for (const key of ["999999999", "0", "1.5", "9999999999", "ZZ", " "]) {
          expect(yield* documents(kind, key)).toBe(0);
        }
      }

      const code = yield* fixtures.customer(zz("TD"));
      yield* addFile("customer_code", code);
      expect(yield* documents("customer", ` ${code.toLowerCase()} `)).toBe(1);

      const quoteNo = 89_999_999;
      const [quote] = yield* sql<{ id: number }>`
        INSERT INTO quotes ${sql.insert({ quote_no: quoteNo, quote_type: "custom" })} RETURNING id`;
      yield* addFile("quote_id", quote!.id);
      yield* comments.addComment({
        kind: "quote",
        key: String(quoteNo),
        body: "ZZ",
        mentions: [],
      });
      const count = (key: string) => tabs.countRecordTabs({ kind: "quote", key });
      expect(yield* count(` ${quoteNo} `)).toEqual({ documents: 1, comments: 1 });
      // Comments read a number with zeros in front; files don't.
      expect(yield* count(`0${quoteNo}`)).toEqual({ documents: 0, comments: 1 });
    }).pipe(rolledBack),
  );

  it.effect("leaves out what the kind hasn't got or the user may not see", () =>
    Effect.gen(function* () {
      const tabs = yield* RpcTest.makeClient(RecordTabsRpcs);
      const count = (kind: CommentKind, key: string) => tabs.countRecordTabs({ kind, key });
      // Invoices keep no files; a record that isn't there has nothing.
      expect(yield* count("invoice", "999999999")).toEqual({ documents: null, comments: 0 });
      expect(yield* count("salesOrder", "999999999")).toEqual({ documents: 0, comments: 0 });
      expect(yield* count("salesOrder", "ZZ")).toEqual({ documents: 0, comments: 0 });
      // The shop floor reads an item's artwork, but opens no customers or supplier.
      const floor = asRoles(["shopfloor"]);
      expect(yield* count("supplier", "ZZTEST").pipe(floor)).toEqual({
        documents: null,
        comments: null,
      });
    }),
  );
});
