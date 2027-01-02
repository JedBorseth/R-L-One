import {
  businessDate,
  CustomerRequest,
  type CustomerRequestFilter,
  MAX_OPEN_PORTAL_REQUESTS,
  PortalItem,
  PortalRequestsView,
  PortalRequestView,
  type RequestOrderInput,
  type RequestQuoteInput,
  StatusLinkInvalid,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { runAfterCommit } from "../shared/afterCommit.ts";
import { atOnce } from "../shared/atOnce.ts";
import type { PageBounds } from "../shared/Paging.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowAs, rowsAs, rowsOf } from "../shared/rows.ts";
import { given, oneOr } from "../shared/sqlParts.ts";
import { openLink } from "../status-links/openLink.ts";
import { RequestNotices } from "./RequestNotices.ts";

/** The most items the customer's page offers to repeat. */
const MAX_ITEMS = 200;
/** The most requests the customer's page lists. */
const MAX_LISTED = 100;
/** The most requests a staff list returns. */
const MAX_STAFF_LIST = 500;

const readItems = rowsAs(PortalItem);
const readViews = rowsAs(PortalRequestView);
const readRequests = rowsAs(CustomerRequest);
const readIds = rowsOf({ id: Schema.Int });
const readCount = rowAs(Schema.Struct({ n: Schema.Int }));
const readLocked = rowsOf({ status: Schema.String });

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

/** Text as stored: trimmed. Lengths are already capped by the contract and the table. */
const clean = (text: string | undefined) => (text ?? "").trim();

/** What a decision stores on the request. */
interface Outcome {
  readonly quoteNo?: number;
  readonly orderNo?: number;
  readonly reply?: string | undefined;
}

/**
 * Customer quote and order requests (OrderlineBOX PCKt022/PCKt023). Customers reach them only
 * through a live customer-wide status link that allows requests, and only ever for that link's
 * customer: every read and write is filtered by the customer the token resolves to.
 */
export class PortalRequestRepo extends Context.Service<PortalRequestRepo>()(
  "rl-one/portal-requests/PortalRequestRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const notices = yield* RequestNotices;

      /** The link behind `token`; one neutral failure for anything that isn't a live one. */
      const grant = Effect.fn("PortalRequestRepo.grant")(function* (token: string) {
        const link = yield* openLink(sql, token);
        if (!link.allowRequests || link.orderNo !== null) return yield* new StatusLinkInvalid();
        return link;
      });

      const views = (customerCode: string, id?: number) =>
        sql`
          ${sql.literal(viewSelect)}
          WHERE r.customer_code = ${customerCode}
            ${id === undefined ? sql`` : sql`AND r.id = ${id}`}
          ORDER BY r.created_at DESC, r.id DESC
          LIMIT ${MAX_LISTED}
        `.pipe(readViews);

      const portal = Effect.fn("PortalRequestRepo.portal")(function* (token: string) {
        const link = yield* grant(token);
        const [items, requests] = yield* atOnce([
          sql`
            SELECT s.item_no AS "specNo", v.description, v.customer_ref AS "customerRef",
                   o.ordered_on::text AS "lastOrderedOn"
            ${sql.literal(itemsFrom)}
            WHERE s.customer_code = ${link.customerCode} AND NOT s.archived
              AND o.ordered_on IS NOT NULL
            ORDER BY o.ordered_on DESC, s.item_no
            LIMIT ${MAX_ITEMS}
          `.pipe(readItems),
          views(link.customerCode),
        ]);
        return new PortalRequestsView({ items, requests });
      });

      const countNew = (customerCode?: string) =>
        sql`
          SELECT count(*)::int AS n FROM portal_requests
          WHERE status = 'new'
            ${customerCode === undefined ? sql`` : sql`AND customer_code = ${customerCode}`}
        `.pipe(
          readCount,
          Effect.map(({ n }) => n),
        );

      /** Refuses another request while too many wait for staff. */
      const checkRoom = Effect.fn("PortalRequestRepo.checkRoom")(function* (customerCode: string) {
        if ((yield* countNew(customerCode)) >= MAX_OPEN_PORTAL_REQUESTS) {
          return yield* invalid(
            "You have too many requests waiting. Please wait for us to answer them, or contact your representative.",
          );
        }
      });

      /** Saves a request with the `columns` of its kind and tells the staff who answer it. */
      const save = Effect.fn("PortalRequestRepo.save")(function* (
        { id: linkId, customerCode }: { readonly id: number; readonly customerCode: string },
        input: RequestQuoteInput | RequestOrderInput,
        columns: Record<string, unknown>,
      ) {
        yield* checkRoom(customerCode);
        const [row] = yield* sql`
          INSERT INTO portal_requests ${sql.insert({
            customer_code: customerCode,
            status_link_id: linkId,
            contact_name: clean(input.contactName),
            contact_email: clean(input.contactEmail),
            contact_phone: clean(input.contactPhone),
            notes: clean(input.notes),
            ...columns,
          })}
          RETURNING id
        `.pipe(readIds);
        const [request] = yield* views(customerCode, row!.id);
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
        const description = clean(input.description);
        if (clean(input.contactName) === "" || description === "") {
          return yield* invalid("Give your name and what it is");
        }
        return yield* save(link, input, {
          kind: "quote",
          customer_ref: clean(input.customerRef),
          description,
          style: clean(input.style),
          board_grade: clean(input.boardGrade),
          dimensions: clean(input.dimensions),
          colours: clean(input.colours),
          closure: clean(input.closure),
          quantities: [...input.quantities],
        });
      });

      const requestOrder = Effect.fn("PortalRequestRepo.requestOrder")(function* (
        input: RequestOrderInput,
      ) {
        const link = yield* grant(input.token);
        if (clean(input.contactName) === "") return yield* invalid("Give your name");
        if (input.wantedOn < businessDate()) {
          return yield* invalid("The date you want it by has passed");
        }
        // Only an item of the link's own customer that it has ordered before.
        const spec = yield* sql`
          SELECT s.id ${sql.literal(itemsFrom)}
          WHERE s.customer_code = ${link.customerCode} AND s.item_no = ${input.specNo}
            AND NOT s.archived AND o.ordered_on IS NOT NULL
        `.pipe(readIds, oneOr(invalid("That item can't be ordered here")));
        return yield* save(link, input, {
          kind: "order",
          spec_id: spec.id,
          quantity: input.quantity,
          customer_po: clean(input.customerPo),
          wanted_on: input.wantedOn,
        });
      });

      const list = Effect.fn("PortalRequestRepo.list")(function* (
        filter: CustomerRequestFilter & PageBounds,
      ) {
        const where = given(
          sql`true`,
          filter.kind && sql`r.kind = ${filter.kind}`,
          filter.status && sql`r.status = ${filter.status}`,
          filter.customerCode && sql`r.customer_code = ${filter.customerCode}`,
        );
        return yield* sql`
          ${sql.literal(requestSelect)}
          WHERE ${sql.and(where)}
          ORDER BY r.created_at DESC, r.id DESC
          LIMIT ${filter.limit ?? MAX_STAFF_LIST} OFFSET ${filter.offset ?? 0}
        `.pipe(readRequests);
      });

      const get = Effect.fn("PortalRequestRepo.get")(function* (id: number) {
        return yield* sql`${sql.literal(requestSelect)} WHERE r.id = ${id}`.pipe(
          readRequests,
          oneOr(notFound("CustomerRequest", id)),
        );
      });

      /**
       * Locks a new request for a decision (inside the caller's transaction), or fails: not
       * found, or already decided.
       */
      const lockNew = Effect.fn("PortalRequestRepo.lockNew")(function* (id: number) {
        const { status } = yield* sql`
          SELECT status FROM portal_requests WHERE id = ${id} FOR UPDATE
        `.pipe(readLocked, oneOr(notFound("CustomerRequest", id)));
        if (status !== "new") {
          return yield* invalidState("CustomerRequest", id, `the request was already ${status}`);
        }
        return yield* get(id);
      });

      /** Records the decision on a request `lockNew` returned. */
      const decide = Effect.fn("PortalRequestRepo.decide")(function* (
        id: number,
        status: "accepted" | "declined",
        outcome: Outcome,
      ) {
        yield* sql`
          UPDATE portal_requests
          SET status = ${status}, decided_at = now(), decided_by = ${yield* actorId},
              reply = ${clean(outcome.reply)}, quote_no = ${outcome.quoteNo ?? null},
              order_no = ${outcome.orderNo ?? null}
          WHERE id = ${id}
        `.pipe(Effect.orDie);
        yield* notices.decided(id);
        return yield* get(id).pipe(Effect.orDie);
      });

      /** A customer's call has no sign-in, so nothing else runs it in a transaction. */
      const saved = <A, E>(call: Effect.Effect<A, E>) => call.pipe(atomic(sql), runAfterCommit);

      return {
        portal,
        requestQuote: (input: RequestQuoteInput) => saved(requestQuote(input)),
        requestOrder: (input: RequestOrderInput) => saved(requestOrder(input)),
        list,
        get,
        lockNew,
        decide,
        /** Requests waiting for staff, for the dashboard. */
        countNew: () => countNew(),
      };
    }),
  },
) {
  static readonly layer = Layer.effect(PortalRequestRepo, PortalRequestRepo.make).pipe(
    Layer.provide(RequestNotices.layer),
  );
}
