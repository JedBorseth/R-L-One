import {
  businessDate,
  type Complaint,
  ComplaintLink,
  type ComplaintLinkKind,
  Complaint as ComplaintSchema,
  type CreateComplaintInput,
  type CurrentUser,
  InvalidState,
  type LinkComplaintInput,
  type ListComplaintsInput,
  NotFound,
  type UnknownReference,
  type UpdateComplaintInput,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { MATERIAL_COST, withSplits } from "../production/jobProfitSql.ts";
import { actorId } from "../shared/Actor.ts";
import { refuseChanged } from "../shared/openedWith.ts";
import type { PageBounds } from "../shared/Paging.ts";
import { References } from "../shared/References.ts";

const HeadRow = ComplaintSchema.mapFields(({ links, ...rest }) => rest);
const decodeHeads = Schema.decodeUnknownEffect(Schema.Array(HeadRow));
const LinkRow = Schema.Struct({ ...ComplaintLink.fields, complaintId: Schema.Int });
const decodeLinks = Schema.decodeUnknownEffect(Schema.Array(LinkRow));

/** What a complaint is about, as checks and saves need it. */
const AboutRow = Schema.Struct({
  customerCode: Schema.String,
  orderNo: Schema.NullOr(Schema.Int),
  despatchNo: Schema.NullOr(Schema.Int),
});
type About = typeof AboutRow.Type;
const decodeAbout = Schema.decodeUnknownEffect(Schema.Array(AboutRow));

/** A record a complaint may name: whose it is, and whether it still counts. */
const TargetRow = Schema.Struct({
  /** Null for a job made for stock, which is nobody's. */
  customerCode: Schema.NullOr(Schema.String),
  status: Schema.String,
  type: Schema.String,
  despatchNo: Schema.NullOr(Schema.Int),
});
const decodeTargets = Schema.decodeUnknownEffect(Schema.Array(TargetRow));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

const LINKS: {
  readonly [Kind in ComplaintLinkKind]: {
    readonly entity: string;
    readonly name: string;
    readonly column: string;
  };
} = {
  return: { entity: "CustomerReturn", name: "Return", column: "return_no" },
  order: { entity: "SalesOrder", name: "Order", column: "order_no" },
  job: { entity: "WorksOrder", name: "Job", column: "wo_no" },
  creditNote: { entity: "Invoice", name: "Credit note", column: "credit_note_no" },
};

/**
 * Complaints and what is linked to them (domain Complaint.ts). A complaint only points at the
 * return, redo order or job and credit note: it changes none of them.
 */
export class ComplaintRepo extends Context.Service<
  ComplaintRepo,
  {
    readonly create: (
      input: CreateComplaintInput,
    ) => Effect.Effect<
      Complaint,
      NotFound | InvalidState | ValidationFailed | UnknownReference,
      CurrentUser
    >;
    readonly update: (
      input: UpdateComplaintInput,
    ) => Effect.Effect<
      Complaint,
      NotFound | InvalidState | ValidationFailed | UnknownReference,
      CurrentUser
    >;
    readonly list: (
      input: ListComplaintsInput & PageBounds,
    ) => Effect.Effect<ReadonlyArray<Complaint>>;
    readonly get: (complaintNo: number) => Effect.Effect<Complaint, NotFound>;
    readonly link: (
      input: LinkComplaintInput,
    ) => Effect.Effect<Complaint, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly unlink: (complaintNo: number, linkId: number) => Effect.Effect<Complaint, NotFound>;
  }
>()("rl-one/complaints/ComplaintRepo") {
  static readonly layer = Layer.effect(
    ComplaintRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;

      const select = sql`
        SELECT k.id AS "complaintNo", k.customer_code AS "customerCode", c.name AS "customerName",
               k.order_no AS "orderNo", k.despatch_no AS "despatchNo",
               k.reason_code AS "reasonCode", rc.description AS reason, k.notes,
               k.raised_on::text AS "raisedOn", k.status, k.outcome, k.closed_at AS "closedAt",
               (SELECT u.name FROM auth_user u WHERE u.id = k.closed_by) AS "closedByName",
               k.created_at AS "createdAt",
               (SELECT u.name FROM auth_user u WHERE u.id = k.created_by) AS "createdByName"
        FROM complaints k
        JOIN customers c ON c.code = k.customer_code
        JOIN reference_codes rc ON rc.kind = 'complaint_reason' AND rc.code = k.reason_code
      `;

      /** Each complaint with its links, and the credit notes of its linked returns. */
      const withLinks = (heads: ReadonlyArray<typeof HeadRow.Type>) =>
        Effect.gen(function* () {
          if (heads.length === 0) return [];
          const ids = sql.in(heads.map((h) => h.complaintNo));
          const links = yield* sql`
            WITH linked AS (
              SELECT l.id, l.complaint_id AS "complaintId", l.return_no, l.order_no, l.wo_no,
                     l.credit_note_no
              FROM complaint_links l WHERE l.complaint_id IN ${ids}
            )
            SELECT l.id, l."complaintId", 'return' AS kind, 1 AS seq, r.id AS no,
                   CASE WHEN r.cancelled_at IS NULL THEN 'recorded' ELSE 'cancelled' END AS status,
                   (SELECT round(sum(${sql.literal(MATERIAL_COST)}), 2)::float8
                    FROM works_orders w
                    JOIN customer_return_lines rl ON rl.id = w.customer_return_line_id
                    WHERE rl.return_id = r.id) AS material
            FROM linked l JOIN customer_returns r ON r.id = l.return_no
            UNION ALL
            SELECT l.id, l."complaintId", 'order', 2, o.order_no, o.status,
                   (SELECT round(sum(${sql.literal(withSplits(MATERIAL_COST))}), 2)::float8
                    FROM sales_order_lines ol
                    JOIN works_orders w ON w.sales_order_line_id = ol.id
                    WHERE ol.order_no = o.order_no)
            FROM linked l JOIN sales_orders o ON o.order_no = l.order_no
            UNION ALL
            SELECT l.id, l."complaintId", 'job', 3, w.wo_no, w.status, round(${sql.literal(withSplits(MATERIAL_COST))}, 2)::float8
            FROM linked l JOIN works_orders w ON w.wo_no = l.wo_no
            UNION ALL
            SELECT l.id, l."complaintId", 'creditNote', 4, i.invoice_no, i.status, NULL
            FROM linked l JOIN invoices i ON i.invoice_no = l.credit_note_no
            UNION ALL
            SELECT DISTINCT NULL::integer, l."complaintId", 'creditNote', 4, i.invoice_no,
                   i.status, NULL::float8
            FROM linked l
            JOIN customer_returns r ON r.id = l.return_no
            JOIN invoices i ON i.id = r.credit_note_id
            WHERE NOT EXISTS (SELECT 1 FROM linked o
                              WHERE o."complaintId" = l."complaintId"
                                AND o.credit_note_no = i.invoice_no)
            ORDER BY "complaintId", seq, no
          `.pipe(Effect.flatMap(decodeLinks), Effect.orDie);
          return heads.map(
            (head): Complaint => ({
              ...head,
              links: links
                .filter((l) => l.complaintId === head.complaintNo)
                .map(({ complaintId, ...link }) => link),
            }),
          );
        });

      const list = Effect.fn("ComplaintRepo.list")(function* (
        input: ListComplaintsInput & PageBounds,
      ) {
        const where = [
          sql`true`,
          ...(input.customerCode ? [sql`k.customer_code = ${input.customerCode}`] : []),
          ...(input.orderNo
            ? [
                sql`(k.order_no = ${input.orderNo}
                     OR EXISTS (SELECT 1 FROM despatch_lines dl
                                JOIN sales_order_lines s ON s.id = dl.sales_order_line_id
                                WHERE dl.despatch_no = k.despatch_no AND k.order_no IS NULL
                                  AND s.order_no = ${input.orderNo})
                     OR EXISTS (SELECT 1 FROM complaint_links l
                                LEFT JOIN works_orders w ON w.wo_no = l.wo_no
                                LEFT JOIN sales_order_lines s ON s.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
                                WHERE l.complaint_id = k.id
                                  AND (l.order_no = ${input.orderNo}
                                       OR s.order_no = ${input.orderNo})))`,
              ]
            : []),
          ...(input.despatchNo ? [sql`k.despatch_no = ${input.despatchNo}`] : []),
          ...(input.returnNo
            ? [
                sql`EXISTS (SELECT 1 FROM complaint_links l
                            WHERE l.complaint_id = k.id AND l.return_no = ${input.returnNo})`,
              ]
            : []),
          ...(input.status ? [sql`k.status = ${input.status}`] : []),
          ...(input.reasonCode ? [sql`k.reason_code = ${input.reasonCode}`] : []),
          ...(input.raisedFrom ? [sql`k.raised_on >= ${input.raisedFrom}::date`] : []),
          ...(input.raisedTo ? [sql`k.raised_on <= ${input.raisedTo}::date`] : []),
        ];
        const heads = yield* sql`
          ${select} WHERE ${sql.and(where)}
          ORDER BY k.raised_on DESC, k.id DESC
          LIMIT ${input.limit ?? 100} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.flatMap(decodeHeads), Effect.orDie);
        return yield* withLinks(heads);
      });

      const get = Effect.fn("ComplaintRepo.get")(function* (complaintNo: number) {
        const heads = yield* sql`${select} WHERE k.id = ${complaintNo}`.pipe(
          Effect.flatMap(decodeHeads),
          Effect.orDie,
        );
        const [found] = yield* withLinks(heads);
        if (!found) return yield* new NotFound({ entity: "Complaint", key: String(complaintNo) });
        return found;
      });

      /** The record `kind` and `no` name, belonging to `customerCode`. */
      const target = Effect.fn("ComplaintRepo.target")(function* (
        kind: ComplaintLinkKind | "despatch",
        no: number,
        customerCode: string,
      ) {
        const rows = {
          return: sql`
            SELECT customer_code AS "customerCode", '' AS type, despatch_no AS "despatchNo",
                   CASE WHEN cancelled_at IS NULL THEN 'recorded' ELSE 'cancelled' END AS status
            FROM customer_returns WHERE id = ${no}`,
          order: sql`
            SELECT customer_code AS "customerCode", '' AS type, NULL::integer AS "despatchNo", status
            FROM sales_orders WHERE order_no = ${no}`,
          job: sql`
            SELECT o.customer_code AS "customerCode", '' AS type, NULL::integer AS "despatchNo",
                   w.status
            FROM works_orders w
            LEFT JOIN sales_order_lines l ON l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
            LEFT JOIN sales_orders o ON o.order_no = l.order_no
            WHERE w.wo_no = ${no}`,
          creditNote: sql`
            SELECT customer_code AS "customerCode", type, NULL::integer AS "despatchNo", status
            FROM invoices WHERE invoice_no = ${no}`,
          despatch: sql`
            SELECT customer_code AS "customerCode", '' AS type, despatch_no AS "despatchNo", status
            FROM despatch_notes WHERE despatch_no = ${no}`,
        }[kind];
        const { entity, name } =
          kind === "despatch" ? { entity: "Despatch", name: "BOL" } : LINKS[kind];
        const [row] = yield* rows.pipe(Effect.flatMap(decodeTargets), Effect.orDie);
        if (!row) return yield* new NotFound({ entity, key: String(no) });
        if (kind === "creditNote" && row.type !== "credit_note") {
          return yield* new ValidationFailed({ message: `Invoice ${no} is not a credit note` });
        }
        if (row.customerCode !== null && row.customerCode !== customerCode) {
          return yield* new ValidationFailed({
            message: `${name} ${no} is for ${row.customerCode}, not ${customerCode}`,
          });
        }
        return row;
      });

      /** Refuses an order or BOL that is not the customer's, or a BOL that didn't ship the order. */
      const checkAbout = Effect.fn("ComplaintRepo.checkAbout")(function* (about: About) {
        const { customerCode, orderNo, despatchNo } = about;
        if (orderNo !== null) yield* target("order", orderNo, customerCode);
        if (despatchNo !== null) yield* target("despatch", despatchNo, customerCode);
        if (orderNo === null || despatchNo === null) return;
        const shipped = yield* sql`
          SELECT dl.id FROM despatch_lines dl
          JOIN sales_order_lines s ON s.id = dl.sales_order_line_id
          WHERE dl.despatch_no = ${despatchNo} AND s.order_no = ${orderNo} LIMIT 1
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        if (shipped.length === 0) {
          return yield* new ValidationFailed({
            message: `BOL ${despatchNo} did not ship order ${orderNo}`,
          });
        }
      });

      const checkRaisedOn = (raisedOn: string | undefined) =>
        raisedOn !== undefined && raisedOn > businessDate()
          ? Effect.fail(
              new ValidationFailed({ message: "The complaint date can't be in the future" }),
            )
          : Effect.void;

      /** Links a record to a complaint `about` something. Linking it again changes nothing. */
      const addLink = Effect.fn("ComplaintRepo.addLink")(function* (
        { complaintNo, kind, no }: LinkComplaintInput,
        about: About,
      ) {
        const { column, entity, name } = LINKS[kind];
        const found = yield* target(kind, no, about.customerCode);
        if (kind === "order" && no === about.orderNo) {
          return yield* new ValidationFailed({
            message: `Order ${no} is the one complained about: link the order that makes it again`,
          });
        }
        if (found.status === "cancelled" || found.status === "void") {
          return yield* new InvalidState({
            entity,
            key: String(no),
            message: `${name} ${no} is ${found.status}: there is nothing to link`,
          });
        }
        const by = yield* actorId;
        yield* sql`
          INSERT INTO complaint_links (complaint_id, ${sql.literal(column)}, created_by)
          VALUES (${complaintNo}, ${no}, ${by})
          ON CONFLICT DO NOTHING
        `.pipe(Effect.orDie);
      });

      const lock = Effect.fn("ComplaintRepo.lock")(function* (complaintNo: number) {
        const [row] = yield* sql`
          SELECT customer_code AS "customerCode", order_no AS "orderNo",
                 despatch_no AS "despatchNo"
          FROM complaints WHERE id = ${complaintNo} FOR UPDATE
        `.pipe(Effect.flatMap(decodeAbout), Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "Complaint", key: String(complaintNo) });
        return row;
      });

      const create = Effect.fn("ComplaintRepo.create")(
        function* (input: CreateComplaintInput) {
          yield* references.check("reasonCode", "complaint_reason", input.reasonCode);
          yield* checkRaisedOn(input.raisedOn);
          const { customerCode, returnNo } = input;
          const customers =
            yield* sql`SELECT 1 AS id FROM customers WHERE code = ${customerCode}`.pipe(
              Effect.flatMap(decodeIds),
              Effect.orDie,
            );
          if (customers.length === 0) {
            return yield* new NotFound({ entity: "Customer", key: customerCode });
          }
          const returned =
            returnNo === undefined ? null : yield* target("return", returnNo, customerCode);
          const about: About = {
            customerCode,
            orderNo: input.orderNo ?? null,
            despatchNo: input.despatchNo ?? returned?.despatchNo ?? null,
          };
          yield* checkAbout(about);
          const by = yield* actorId;
          const [row] = yield* sql`
            INSERT INTO complaints ${sql.insert({
              customer_code: customerCode,
              order_no: about.orderNo,
              despatch_no: about.despatchNo,
              reason_code: input.reasonCode,
              notes: input.notes?.trim() ?? "",
              raised_on: input.raisedOn ?? businessDate(),
              created_by: by,
            })} RETURNING id
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          const complaintNo = row!.id;
          if (returnNo !== undefined) {
            yield* addLink({ complaintNo, kind: "return", no: returnNo }, about);
          }
          return yield* get(complaintNo);
        },
        (effect) => effect.pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die)),
      );

      const update = Effect.fn("ComplaintRepo.update")(
        function* (input: UpdateComplaintInput) {
          const { complaintNo, status } = input;
          const now = yield* lock(complaintNo);
          const before = yield* get(complaintNo);
          yield* refuseChanged({ entity: "Complaint", key: String(complaintNo) }, input, before);
          // A retired reason stays on the complaints that have it.
          if (input.reasonCode !== undefined && input.reasonCode !== before.reasonCode) {
            yield* references.check("reasonCode", "complaint_reason", input.reasonCode);
          }
          yield* checkRaisedOn(input.raisedOn);
          const about: About = {
            customerCode: now.customerCode,
            orderNo: input.orderNo === undefined ? now.orderNo : input.orderNo,
            despatchNo: input.despatchNo === undefined ? now.despatchNo : input.despatchNo,
          };
          if (about.orderNo !== now.orderNo || about.despatchNo !== now.despatchNo) {
            yield* checkAbout(about);
            if (before.links.some((l) => l.kind === "order" && l.no === about.orderNo)) {
              return yield* new ValidationFailed({
                message: `Order ${about.orderNo} is linked as the redo: unlink it first`,
              });
            }
          }
          const by = yield* actorId;
          const statusChange =
            status === undefined || status === before.status
              ? {}
              : status === "closed"
                ? { status, closed_at: new Date(), closed_by: by }
                : { status, closed_at: null, closed_by: null };
          yield* sql`
            UPDATE complaints SET ${sql.update({
              order_no: about.orderNo,
              despatch_no: about.despatchNo,
              reason_code: input.reasonCode ?? before.reasonCode,
              notes: input.notes?.trim() ?? before.notes,
              raised_on: input.raisedOn ?? before.raisedOn,
              outcome: input.outcome?.trim() ?? before.outcome,
              updated_at: new Date(),
              ...statusChange,
            })} WHERE id = ${complaintNo}
          `.pipe(Effect.orDie);
          return yield* get(complaintNo);
        },
        (effect) => effect.pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die)),
      );

      const link = Effect.fn("ComplaintRepo.link")(
        function* (input: LinkComplaintInput) {
          yield* addLink(input, yield* lock(input.complaintNo));
          return yield* get(input.complaintNo);
        },
        (effect) => effect.pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die)),
      );

      const unlink = Effect.fn("ComplaintRepo.unlink")(function* (
        complaintNo: number,
        linkId: number,
      ) {
        yield* sql`
          DELETE FROM complaint_links WHERE id = ${linkId} AND complaint_id = ${complaintNo}
        `.pipe(Effect.orDie);
        return yield* get(complaintNo);
      });

      return ComplaintRepo.of({ create, update, list, get, link, unlink });
    }),
  );
}
