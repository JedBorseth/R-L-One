import { expect, layer } from "@effect/vitest";
import {
  ATTACHMENT_KINDS,
  type AttachmentKind,
  type CommentKind,
  HISTORY_KINDS,
  type HistoryKind,
  RlOneRpcs,
  tripLabel,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { findRecords } from "../src/shared/recordNames.ts";
import { asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

/**
 * The records that got files, comments and history after orders and jobs did: supplier invoices,
 * goods receipts, returns both ways, trips and CRM tasks (docs/change-history.md,
 * docs/attachments.md).
 */

type Kind = HistoryKind & AttachmentKind & CommentKind;

/** One of each, made straight in the database; the keys their pages use. */
const records = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const customerCode = yield* fixtures.customer(zz("RC"), { name: "ZZ Boxes" });
  const supplierCode = yield* fixtures.supplier();
  const taskType = yield* fixtures.referenceCode("crm_task_type", zz("T"));
  const [poNo, grnNo, despatchNo, deliveryNo, collectionNo] = [
    899_000_001, 899_000_002, 899_000_003, 899_000_004, 899_000_005,
  ];
  const id = (rows: ReadonlyArray<{ readonly id: number }>) => String(rows[0]!.id);
  yield* sql`INSERT INTO purchase_orders (po_no, type, category, supplier_code)
             VALUES (${poNo}, 'sundry', 'sundries', ${supplierCode})`;
  yield* sql`INSERT INTO purchase_order_lines (po_no, line_no, quantity) VALUES (${poNo}, 1, 50)`;
  yield* sql`INSERT INTO goods_receipts (grn_no, po_no) VALUES (${grnNo}, ${poNo})`;
  const grnLine = yield* sql<{ id: number }>`
    INSERT INTO goods_receipt_lines (grn_no, po_line_id, quantity)
    SELECT ${grnNo}, id, 50 FROM purchase_order_lines WHERE po_no = ${poNo} RETURNING id`;
  const supplierReturn = yield* sql<{ id: number }>`
    INSERT INTO supplier_returns (grn_line_id, quantity)
    VALUES (${grnLine[0]!.id}, 5) RETURNING id`;
  const invoice = yield* sql<{ id: number }>`
    INSERT INTO purchase_invoices (supplier_code, invoice_no, invoice_date, currency_code)
    VALUES (${supplierCode}, 'ZZ-77', current_date, 'CAD') RETURNING id`;
  yield* sql`INSERT INTO despatch_notes (despatch_no, customer_code)
             VALUES (${despatchNo}, ${customerCode})`;
  const customerReturn = yield* sql<{ id: number }>`
    INSERT INTO customer_returns (despatch_no, customer_code, reason)
    VALUES (${despatchNo}, ${customerCode}, 'damaged') RETURNING id`;
  const truck = zz("").slice(0, 6);
  yield* sql`INSERT INTO trucks (code, name, floor_spots, max_weight_lb)
             VALUES (${truck}, 'ZZ truck', 26, 40000)`;
  yield* sql`INSERT INTO trips (trip_no, trip_date, truck_code, kind) VALUES
             (${deliveryNo}, '2031-03-04', ${truck}, 'delivery'),
             (${collectionNo}, '2031-03-04', ${truck}, 'collection')`;
  const task = yield* sql<{ id: number }>`
    INSERT INTO crm_tasks (customer_code, task_type_code, due_on)
    VALUES (${customerCode}, ${taskType}, '2031-03-04') RETURNING id`;
  const keys: ReadonlyArray<{
    readonly kind: Kind;
    readonly key: string;
    readonly label: string;
    readonly path: string;
  }> = [
    {
      kind: "supplierInvoice",
      key: id(invoice),
      label: "Supplier invoice ZZ-77 · Test Supplier",
      path: `/supplier-invoices/${id(invoice)}`,
    },
    {
      kind: "goodsReceipt",
      key: String(grnNo),
      label: `GRN ${grnNo} · Test Supplier`,
      path: `/goods-in/${grnNo}`,
    },
    {
      kind: "supplierReturn",
      key: id(supplierReturn),
      label: `Return to supplier ${id(supplierReturn)} · Test Supplier`,
      path: `/goods-in/${grnNo}`,
    },
    {
      kind: "customerReturn",
      key: id(customerReturn),
      label: `Return ${id(customerReturn)} · ZZ Boxes`,
      path: `/returns/${id(customerReturn)}`,
    },
    {
      kind: "trip",
      key: String(deliveryNo),
      label: `Trip ${tripLabel(deliveryNo)} · 2031-03-04`,
      path: "/trips?date=2031-03-04",
    },
    {
      kind: "trip",
      key: String(collectionNo),
      label: `Trip ${tripLabel(collectionNo)} · 2031-03-04`,
      path: `/trips/collections/${collectionNo}`,
    },
    {
      kind: "crmTask",
      key: id(task),
      label: "CRM task · ZZ Boxes",
      path: `/crm?task=${id(task)}`,
    },
  ];
  return keys;
});

layer(testLayer(RpcHandlers), { timeout: 30_000 })("records with shared panels", (it) => {
  it.effect("keep files, comments and history, each to itself", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const all = yield* records;
      const columns: { readonly [Kind in AttachmentKind]?: string } = {
        supplierInvoice: "purchase_invoice_id",
        goodsReceipt: "grn_no",
        supplierReturn: "supplier_return_id",
        customerReturn: "customer_return_id",
        trip: "trip_no",
        crmTask: "crm_task_id",
      };
      for (const { kind, key } of all) {
        yield* sql`INSERT INTO attachments ${sql.insert({
          [columns[kind]!]: Number(key),
          file_name: `zz-${kind}-${key}.pdf`,
          content_type: "application/pdf",
          size_bytes: 4,
          content: new Uint8Array([37, 80, 68, 70]),
        })}`;
        yield* client.addComment({ kind, key, body: `ZZ ${kind} ${key}`, mentions: [] });
      }
      for (const { kind, key, label, path } of all) {
        const files = yield* client.listAttachments({ kind, key });
        expect(files.map((f) => [f.kind, f.key, f.fileName])).toEqual([
          [kind, key, `zz-${kind}-${key}.pdf`],
        ]);
        expect(yield* client.countRecordTabs({ kind, key })).toEqual({
          documents: 1,
          comments: 1,
        });
        const history = yield* client.listRecordHistory({ kind, key });
        expect(
          history.entries.some((e) => e.action === "insert" && e.recordId === key),
          kind,
        ).toBe(true);
        expect((yield* findRecords(sql, kind, [key])).get(key)).toMatchObject({ label, path });
      }
    }).pipe(rolledBack),
  );

  it.effect("are closed to staff who can't open the record, and to a key that names none", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const all = yield* records;
      for (const { kind, key } of all) {
        const floor = asRoles(["shopfloor"]);
        if (kind !== "trip" && kind !== "customerReturn") {
          const history = yield* client.listRecordHistory({ kind, key }).pipe(floor, Effect.flip);
          expect(history._tag, kind).toBe("Forbidden");
          expect(yield* client.countRecordTabs({ kind, key }).pipe(floor)).toEqual({
            documents: null,
            comments: null,
          });
        }
        const missing = { kind, key: "998999999" };
        expect((yield* client.listAttachments(missing).pipe(Effect.flip))._tag).toBe("NotFound");
      }
    }).pipe(rolledBack),
  );

  it.effect("finds one CRM task by id, completed or not", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const id = Number((yield* records).find((r) => r.kind === "crmTask")!.key);
      const found = client
        .listCrmTasks({ id })
        .pipe(Effect.map((tasks) => tasks.map((task) => task.id)));
      expect(yield* found).toEqual([id]);
      yield* sql`UPDATE crm_tasks SET completed_at = now() WHERE id = ${id}`;
      expect(yield* found).toEqual([id]);
    }).pipe(rolledBack),
  );

  it.effect("has every kind it lists in the database's own rules", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const [checks] = yield* sql<{ comments: string; watches: string; files: string }>`
        SELECT (SELECT string_agg(pg_get_constraintdef(oid), ' ') FROM pg_constraint
                WHERE conrelid = 'comments'::regclass AND contype = 'c') AS comments,
               (SELECT string_agg(pg_get_constraintdef(oid), ' ') FROM pg_constraint
                WHERE conrelid = 'record_watches'::regclass AND contype = 'c') AS watches,
               (SELECT pg_get_constraintdef(oid) FROM pg_constraint
                WHERE conname = 'attachments_one_record') AS files`;
      // These keep history only; an invoice's files are its order's.
      const historyOnly = new Set<HistoryKind>([
        "part",
        "tooling",
        "supplierRequest",
        "priceIncrease",
      ]);
      for (const kind of HISTORY_KINDS.filter((k) => !historyOnly.has(k))) {
        expect(checks!.comments).toContain(`'${kind}'`);
        expect(checks!.watches).toContain(`'${kind}'`);
      }
      const [{ count }] = (yield* sql<{ count: number }>`
        SELECT count(*)::int AS count FROM information_schema.key_column_usage k
        JOIN information_schema.table_constraints c USING (constraint_schema, constraint_name)
        WHERE c.table_name = 'attachments' AND c.constraint_type = 'FOREIGN KEY'`) as [
        { count: number },
      ];
      expect(count).toBeGreaterThanOrEqual(ATTACHMENT_KINDS.length);
    }),
  );
});
