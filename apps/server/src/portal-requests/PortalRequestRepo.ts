import {
  businessDate,
  type CurrentUser,
  CustomerRequest,
  type CustomerRequestFilter,
  InvalidState,
  MAX_OPEN_PORTAL_REQUESTS,
  NotFound,
  PortalItem,
  PortalRequestsView,
  PortalRequestView,
  type RequestOrderInput,
  type RequestQuoteInput,
  StatusLinkInvalid,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { runAfterCommit } from "../shared/afterCommit.ts";
import type { PageBounds } from "../shared/Paging.ts";
import { hashToken, isTokenShaped } from "../status-links/token.ts";
import { RequestNotices } from "./RequestNotices.ts";

/** The most items the customer's page offers to repeat. */
const MAX_ITEMS = 200;
/** The most requests the customer's page lists. */
const MAX_LISTED = 100;
/** The most requests a staff list returns. */
const MAX_STAFF_LIST = 500;

/** The link a token opens, if it is a live customer-wide link that takes requests. */
const decodeGrant = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, customerCode: Schema.String })),
);
const decodeItems = Schema.decodeUnknownEffect(Schema.Array(PortalItem));
const decodeViews = Schema.decodeUnknownEffect(Schema.Array(PortalRequestView));
const decodeRequests = Schema.decodeUnknownEffect(Schema.Array(CustomerRequest));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeCount = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ n: Schema.Int })));
const decodeLocked = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ status: Schema.String })),
);

/**
 * The customer's items they can ask to repeat (`s` specs of the customer): not archived, with
 * an approved or live version, and ordered before. No prices.
 */
const itemsFrom = `
  FROM specs s
  CROSS JOIN LATERAL (
    SELECT * FROM spec_versions o
    WHERE o.spec_id = s.id AND o.status IN ('approved', 'live')
    ORDER BY o.version_no DESC LIMIT 1
  ) v
  CROSS JOIN LATERAL (
    SELECT max(so.order_date) AS ordered_on
    FROM sales_order_lines l
    JOIN sales_orders so ON so.order_no = l.order_no
    JOIN parts p ON p.id = l.part_id
    JOIN spec_versions pv ON pv.id = p.spec_version_id
    WHERE pv.spec_id = s.id AND so.customer_code = s.customer_code AND l.status <> 'cancelled'
  ) o`;

/** The description of an order request's item (`r`): its newest version's. */
const ITEM_DESCRIPTION = `coalesce((SELECT v.description FROM spec_versions v
                                    WHERE v.spec_id = r.spec_id
                                    ORDER BY v.version_no DESC LIMIT 1), '')`;

/** A request as its customer sees it (`r`): nothing of the staff side but the reply. */
const viewSelect = `
  SELECT r.id, r.kind, r.status, r.created_at AS "createdAt",
         CASE WHEN r.kind = 'quote' THEN r.description ELSE ${ITEM_DESCRIPTION} END AS summary,
         CASE WHEN r.kind = 'quote' THEN to_json(r.quantities) ELSE json_build_array(r.quantity)
         END AS quantities,
         r.customer_po AS "customerPo", r.wanted_on::text AS "wantedOn", r.reply,
         r.quote_no AS "quoteNo", r.order_no AS "orderNo"
  FROM portal_requests r`;

/** A request as staff see it (`r`). */
const requestSelect = `
  SELECT r.id, r.kind, r.status, r.customer_code AS "customerCode", c.name AS "customerName",
         c.credit_status AS "creditStatus", sl.token_hint AS "statusLinkHint",
         r.created_at AS "createdAt", r.contact_name AS "contactName",
         r.contact_email AS "contactEmail", r.contact_phone AS "contactPhone",
         r.customer_ref AS "customerRef", r.notes, r.description, r.style,
         r.board_grade AS "boardGrade", r.dimensions, r.colours, r.closure,
         CASE WHEN r.kind = 'quote' THEN to_json(r.quantities) ELSE json_build_array(r.quantity)
         END AS quantities, s.item_no AS "specNo",
         CASE WHEN r.kind = 'order' THEN ${ITEM_DESCRIPTION} ELSE '' END AS "itemDescription",
         r.customer_po AS "customerPo", r.wanted_on::text AS "wantedOn", r.reply,
         r.quote_no AS "quoteNo", r.order_no AS "orderNo", r.decided_at AS "decidedAt",
         coalesce(nullif(du.name, ''), du.email) AS "decidedBy"
  FROM portal_requests r
  JOIN customers c ON c.code = r.customer_code
  JOIN status_links sl ON sl.id = r.status_link_id
  LEFT JOIN specs s ON s.id = r.spec_id
  LEFT JOIN auth_user du ON du.id = r.decided_by`;

const invalid = new StatusLinkInvalid();

/** Text as stored: trimmed. Lengths are already capped by the contract and the table. */
const clean = (text: string | undefined) => (text ?? "").trim();

/** What a decision stores on the request. */
export interface Outcome {
  readonly quoteNo?: number;
  readonly orderNo?: number;
  readonly reply?: string | undefined;
}

/**
 * Customer quote and order requests (OrderlineBOX PCKt022/PCKt023). Customers reach them only
 * through a live customer-wide status link that allows requests, and only ever for that link's
 * customer: every read and write is filtered by the customer the token resolves to.
 */
export class PortalRequestRepo extends Context.Service<
  PortalRequestRepo,
  {
    readonly portal: (token: string) => Effect.Effect<PortalRequestsView, StatusLinkInvalid>;
    readonly requestQuote: (
      input: RequestQuoteInput,
    ) => Effect.Effect<PortalRequestView, StatusLinkInvalid | ValidationFailed>;
    readonly requestOrder: (
      input: RequestOrderInput,
    ) => Effect.Effect<PortalRequestView, StatusLinkInvalid | ValidationFailed>;
    readonly list: (
      filter: CustomerRequestFilter & PageBounds,
    ) => Effect.Effect<ReadonlyArray<CustomerRequest>>;
    readonly get: (id: number) => Effect.Effect<CustomerRequest, NotFound>;
    /**
     * Locks a new request for a decision (inside the caller's transaction), or fails: not
     * found, or already decided.
     */
    readonly lockNew: (id: number) => Effect.Effect<CustomerRequest, NotFound | InvalidState>;
    /** Records the decision on a request `lockNew` returned. */
    readonly decide: (
      id: number,
      status: "accepted" | "declined",
      outcome: Outcome,
    ) => Effect.Effect<CustomerRequest, never, CurrentUser>;
    /** Requests waiting for staff, for the dashboard. */
    readonly countNew: () => Effect.Effect<number>;
  }
>()("rl-one/portal-requests/PortalRequestRepo") {
  static readonly layer = Layer.effect(
    PortalRequestRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const notices = yield* RequestNotices;

      /** The link behind `token`; one neutral failure for anything that isn't a live one. */
      const grant = Effect.fn("PortalRequestRepo.grant")(function* (token: string) {
        if (!isTokenShaped(token)) return yield* invalid;
        const tokenHash = yield* hashToken(token);
        const [link] = yield* sql`
          SELECT id, customer_code AS "customerCode" FROM status_links
          WHERE token_hash = ${tokenHash} AND revoked_at IS NULL AND allow_requests
            AND order_no IS NULL AND (expires_on IS NULL OR expires_on >= current_date)
        `.pipe(Effect.flatMap(decodeGrant), Effect.orDie);
        if (!link) return yield* invalid;
        return link;
      });

      const views = (customerCode: string, id?: number) =>
        sql`
          ${sql.literal(viewSelect)}
          WHERE r.customer_code = ${customerCode}
            ${id === undefined ? sql`` : sql`AND r.id = ${id}`}
          ORDER BY r.created_at DESC, r.id DESC
          LIMIT ${MAX_LISTED}
        `.pipe(Effect.flatMap(decodeViews), Effect.orDie);

      const portal = Effect.fn("PortalRequestRepo.portal")(function* (token: string) {
        const link = yield* grant(token);
        const [items, requests] = yield* Effect.all(
          [
            sql`
              SELECT s.item_no AS "specNo", v.description, v.customer_ref AS "customerRef",
                     o.ordered_on::text AS "lastOrderedOn"
              ${sql.literal(itemsFrom)}
              WHERE s.customer_code = ${link.customerCode} AND NOT s.archived
                AND o.ordered_on IS NOT NULL
              ORDER BY o.ordered_on DESC, s.item_no
              LIMIT ${MAX_ITEMS}
            `.pipe(Effect.flatMap(decodeItems), Effect.orDie),
            views(link.customerCode),
          ],
          { concurrency: "unbounded" },
        );
        return new PortalRequestsView({ items, requests });
      });

      /** Refuses another request while too many wait for staff. */
      const checkRoom = Effect.fn("PortalRequestRepo.checkRoom")(function* (customerCode: string) {
        const [row] = yield* sql`
          SELECT count(*)::int AS n FROM portal_requests
          WHERE customer_code = ${customerCode} AND status = 'new'
        `.pipe(Effect.flatMap(decodeCount), Effect.orDie);
        if ((row?.n ?? 0) >= MAX_OPEN_PORTAL_REQUESTS) {
          return yield* new ValidationFailed({
            message:
              "You have too many requests waiting. Please wait for us to answer them, or contact your representative.",
          });
        }
      });

      /** The request just made, once the staff who answer it are told. */
      const created = Effect.fn("PortalRequestRepo.created")(function* (
        customerCode: string,
        id: number,
      ) {
        const [request] = yield* views(customerCode, id);
        // In a savepoint: a problem telling staff never loses the customer's request.
        yield* notices.sent(customerCode, request!).pipe(
          sql.withTransaction,
          Effect.catchCause((cause) => Effect.logError("Staff not told of a request", cause)),
        );
        return request!;
      });

      const requestQuote = Effect.fn("PortalRequestRepo.requestQuote")(function* (
        input: RequestQuoteInput,
      ) {
        const link = yield* grant(input.token);
        const contactName = clean(input.contactName);
        const description = clean(input.description);
        if (contactName === "" || description === "") {
          return yield* new ValidationFailed({ message: "Give your name and what it is" });
        }
        yield* checkRoom(link.customerCode);
        const [row] = yield* sql`
          INSERT INTO portal_requests (kind, customer_code, status_link_id, contact_name,
                                       contact_email, contact_phone, customer_ref, notes,
                                       description, style, board_grade, dimensions, colours,
                                       closure, quantities)
          VALUES ('quote', ${link.customerCode}, ${link.id}, ${contactName},
                  ${clean(input.contactEmail)}, ${clean(input.contactPhone)},
                  ${clean(input.customerRef)}, ${clean(input.notes)}, ${description},
                  ${clean(input.style)}, ${clean(input.boardGrade)}, ${clean(input.dimensions)},
                  ${clean(input.colours)}, ${clean(input.closure)},
                  ${[...input.quantities]}::integer[])
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        return yield* created(link.customerCode, row!.id);
      });

      const requestOrder = Effect.fn("PortalRequestRepo.requestOrder")(function* (
        input: RequestOrderInput,
      ) {
        const link = yield* grant(input.token);
        const contactName = clean(input.contactName);
        if (contactName === "") return yield* new ValidationFailed({ message: "Give your name" });
        if (input.wantedOn < businessDate()) {
          return yield* new ValidationFailed({ message: "The date you want it by has passed" });
        }
        // Only an item of the link's own customer that it has ordered before.
        const [spec] = yield* sql`
          SELECT s.id ${sql.literal(itemsFrom)}
          WHERE s.customer_code = ${link.customerCode} AND s.item_no = ${input.specNo}
            AND NOT s.archived AND o.ordered_on IS NOT NULL
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        if (!spec) {
          return yield* new ValidationFailed({ message: "That item can't be ordered here" });
        }
        yield* checkRoom(link.customerCode);
        const [row] = yield* sql`
          INSERT INTO portal_requests (kind, customer_code, status_link_id, contact_name,
                                       contact_email, contact_phone, notes, spec_id, quantity,
                                       customer_po, wanted_on)
          VALUES ('order', ${link.customerCode}, ${link.id}, ${contactName},
                  ${clean(input.contactEmail)}, ${clean(input.contactPhone)},
                  ${clean(input.notes)}, ${spec.id}, ${input.quantity},
                  ${clean(input.customerPo)}, ${input.wantedOn})
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        return yield* created(link.customerCode, row!.id);
      });

      const list = Effect.fn("PortalRequestRepo.list")(function* (
        filter: CustomerRequestFilter & PageBounds,
      ) {
        const where = [
          ...(filter.kind === undefined ? [] : [sql`r.kind = ${filter.kind}`]),
          ...(filter.status === undefined ? [] : [sql`r.status = ${filter.status}`]),
          ...(filter.customerCode === undefined
            ? []
            : [sql`r.customer_code = ${filter.customerCode}`]),
        ];
        return yield* sql`
          ${sql.literal(requestSelect)}
          ${where.length > 0 ? sql`WHERE ${sql.and(where)}` : sql``}
          ORDER BY r.created_at DESC, r.id DESC
          LIMIT ${filter.limit ?? MAX_STAFF_LIST} OFFSET ${filter.offset ?? 0}
        `.pipe(Effect.flatMap(decodeRequests), Effect.orDie);
      });

      const get = Effect.fn("PortalRequestRepo.get")(function* (id: number) {
        const [request] = yield* sql`${sql.literal(requestSelect)} WHERE r.id = ${id}`.pipe(
          Effect.flatMap(decodeRequests),
          Effect.orDie,
        );
        if (!request) return yield* new NotFound({ entity: "CustomerRequest", key: String(id) });
        return request;
      });

      const lockNew = Effect.fn("PortalRequestRepo.lockNew")(function* (id: number) {
        const [row] = yield* sql`
          SELECT status FROM portal_requests WHERE id = ${id} FOR UPDATE
        `.pipe(Effect.flatMap(decodeLocked), Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "CustomerRequest", key: String(id) });
        if (row.status !== "new") {
          return yield* new InvalidState({
            entity: "CustomerRequest",
            key: String(id),
            message: `the request was already ${row.status}`,
          });
        }
        return yield* get(id);
      });

      const decide = Effect.fn("PortalRequestRepo.decide")(function* (
        id: number,
        status: "accepted" | "declined",
        outcome: Outcome,
      ) {
        const by = yield* actorId;
        yield* sql`
          UPDATE portal_requests
          SET status = ${status}, decided_at = now(), decided_by = ${by},
              reply = ${clean(outcome.reply)}, quote_no = ${outcome.quoteNo ?? null},
              order_no = ${outcome.orderNo ?? null}
          WHERE id = ${id}
        `.pipe(Effect.orDie);
        yield* notices.decided(id);
        return yield* get(id).pipe(Effect.orDie);
      });

      const countNew = Effect.fn("PortalRequestRepo.countNew")(function* () {
        const [row] = yield* sql`
          SELECT count(*)::int AS n FROM portal_requests WHERE status = 'new'
        `.pipe(Effect.flatMap(decodeCount), Effect.orDie);
        return row?.n ?? 0;
      });

      /** A customer's call has no sign-in, so nothing else runs it in a transaction. */
      const saved = <A, E>(call: Effect.Effect<A, E>) =>
        call.pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die), runAfterCommit);

      return PortalRequestRepo.of({
        portal,
        requestQuote: (input) => saved(requestQuote(input)),
        requestOrder: (input) => saved(requestOrder(input)),
        list,
        get,
        lockNew,
        decide,
        countNew,
      });
    }),
  ).pipe(Layer.provide(RequestNotices.layer));
}
