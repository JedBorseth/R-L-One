import * as Cloudflare from "@alchemy.run/cloudflare";
import * as SQL from "@alchemy.run/sql/Postgres";
import { RlOneRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Layer from "effect/Layer";
import { RpcSerialization, RpcServer } from "effect/rpc";
import * as Scope from "effect/Scope";
import { DatabasePlacement, Hyperdrive } from "../../../infra/database.ts";
import { Files } from "../../../infra/files.ts";
import { staticResourceName } from "../../../infra/names.ts";
import { attachmentRoutes, isAttachmentRoute } from "./attachments/routes.ts";
import { HYPERDRIVE_CLIENT } from "./databaseClient.ts";
import { FileStorage } from "./files/FileStorage.ts";
import { RpcHandlers } from "./handlers.ts";
import { EmailLinks, emailedFileRoute, isEmailedFileRoute } from "./mail/EmailLinks.ts";
import { Mailer, mailerFromConfig } from "./mail/Mailer.ts";
import { alertImageRoutes, isAlertImageRoute } from "./notifications/alertImageRoutes.ts";
import { StaffAlerts } from "./notifications/StaffAlerts.ts";
import { TaskNotices } from "./notifications/TaskNotices.ts";
import { SupplierRequestNotices } from "./purchasing/SupplierRequestNotices.ts";
import { QuickBooksApp, quickBooksAppFromConfig } from "./quickbooks/QuickBooksApp.ts";
import { QuickBooksRepo } from "./quickbooks/QuickBooksRepo.ts";
import { isQuickBooksRoute, quickBooksRoutes } from "./quickbooks/routes.ts";
import { QuoteRequestNotices } from "./quote-requests/QuoteRequestNotices.ts";
import { ApprovalNotices } from "./quoting/ApprovalNotices.ts";
import { DuePrices } from "./quoting/DuePrices.ts";
import { FxRateRepo } from "./quoting/FxRateRepo.ts";
import { serializationFor } from "./RpcWire.ts";
import { Analytics, analyticsFromConfig } from "./shared/Analytics.ts";
import { Background } from "./shared/afterCommit.ts";

/**
 * When the backend fetches the Bank of Canada's USD/CAD rate (UTC): every day at 22:15, after
 * the bank publishes the day's rate (by 16:30 Eastern, 21:30 UTC in winter). On weekends and
 * holidays it fetches the last business day's rate again, which only updates its fetch time.
 */
const FX_REFRESH_CRON = "15 22 * * *";

/**
 * When the backend renews the QuickBooks Online connection (UTC), once a day, so it never
 * reaches the 100 days unused after which Intuit drops it (docs/quickbooks.md).
 */
const QUICKBOOKS_KEEP_ALIVE_CRON = "40 10 * * *";

/**
 * When everyone is reminded of the CRM follow-ups that have fallen due, approvers of the quotes
 * waiting for them, and whoever quotes of the quote requests due (UTC): working days at 15:00, 7am in Vancouver in winter and 8am in summer. Monday's run also brings the weekend's.
 *
 * The days are named because numbers cannot be right everywhere: Cloudflare counts 1 as Sunday,
 * while the parser behind `alchemy dev` (Effect's `Cron`) counts 1 as Monday.
 */
const MORNING_REMINDERS_CRON = "0 15 * * MON-FRI";

/**
 * When prices with a date to come are put in on their day (UTC): 08:10 is just after midnight in
 * Vancouver, winter and summer. The second run, before the office opens, is for a first one that
 * failed; with nothing left to do it does nothing.
 */
const DUE_PRICES_CRON = "10 8,13 * * *";

/**
 * The backend: an Effect RPC server on a Cloudflare Worker, talking to
 * Postgres through Hyperdrive with `@effect/sql-pg` and keeping file content
 * in an R2 bucket. It has no public URL; the web app reaches it over a private
 * service binding. Besides RPC it streams file content (`/files/…`,
 * `attachments/routes.ts`), sends the pictures of alerts (`notifications/alertImageRoutes.ts`), opens the
 * files emails link to (`mail/EmailLinks.ts`) and answers Intuit's QuickBooks callback
 * (`quickbooks/routes.ts`). Cron Triggers fetch the Bank of Canada's USD/CAD rate each day
 * (`FX_REFRESH_CRON`), put in prices on their day (`DUE_PRICES_CRON`), renew the QuickBooks connection (`QUICKBOOKS_KEEP_ALIVE_CRON`) and
 * remind staff of their follow-ups and waiting approvals each working morning (`MORNING_REMINDERS_CRON`). Email
 * goes out from orders@rlpackaging.ca through Microsoft Graph (`mail/Mailer.ts`).
 */
export default class Backend extends Cloudflare.Workers.RpcWorker<Backend>()(
  "Backend",
  {
    main: import.meta.filename,
    ...staticResourceName("backend"),
    workersDev: false,
    placement: DatabasePlacement,
    schema: RlOneRpcs,
  },
  Effect.gen(function* () {
    const hd = yield* Cloudflare.Hyperdrive.Connect(Hyperdrive);
    const SqlLive = SQL.PostgresLayer({ url: hd.connectionString, ...HYPERDRIVE_CLIENT });
    const bucket = yield* Cloudflare.R2.ReadWriteBucket(yield* Files);
    // The Intuit app's keys: read here, in init, so a deploy binds them to the worker.
    const quickBooksApp = yield* quickBooksAppFromConfig;
    // The "RL-One Emails" Entra app's keys and the stage, read here for the same reason: the
    // mailer sends as orders@ through Microsoft Graph, to anyone on production and only to
    // @rlpackaging.ca on staging; without the keys it logs and sends nothing (docs/email.md).
    // Built once per isolate, so its token is reused until shortly before it expires.
    const mailer = yield* mailerFromConfig;
    // Usage analytics (docs/analytics.md): PostHog on production, the one deploy with a key.
    const analytics = yield* analyticsFromConfig;

    // Build every handler group, service and the SqlClient once per isolate,
    // not on every request: the returned Effect runs for each request, and an
    // `Effect.provide(layer)` there rebuilt them all each time. This is safe on
    // Workers because the layers hold no per-request state, and the SqlClient
    // only opens its pool when a statement runs, once per request and against
    // that request's Scope (`@alchemy.run/sql` keys it on the execution
    // Scope), so no socket outlives the request that opened it. The Scope here
    // is never closed, like Alchemy's own isolate-lifetime scope: workerd has
    // no teardown hook, and these layers register no finalizers.
    const services = yield* Layer.buildWithScope(
      Layer.mergeAll(
        RpcHandlers,
        FxRateRepo.layerLive,
        DuePrices.live,
        QuickBooksRepo.layerLive,
        TaskNotices.layer,
        ApprovalNotices.layer,
        // For the pictures of alerts, which the file routes send.
        StaffAlerts.layer,
        EmailLinks.layer,
        QuoteRequestNotices.layer,
        SupplierRequestNotices.layer,
        Layer.succeed(QuickBooksApp, quickBooksApp),
        Layer.succeed(Mailer, mailer),
      ).pipe(Layer.provide(SqlLive)),
      yield* Scope.make(),
    );

    // The daily Bank of Canada fetch (docs/quoting.md, "Rates and settings"). It runs on the
    // scheduled event's own Scope, as a request does, with the same isolate-built services.
    // A failure is logged and the next day tries again; it never reaches the Worker.
    yield* Cloudflare.Workers.cron(FX_REFRESH_CRON, () =>
      Effect.gen(function* () {
        const fx = yield* FxRateRepo;
        yield* fx.refresh(null);
      }).pipe(
        Effect.catchTag("ValidationFailed", (error) =>
          Effect.logWarning(`Daily Bank of Canada rate not saved: ${error.message}`),
        ),
        Effect.catchCause((cause) => Effect.logError("Daily Bank of Canada fetch failed", cause)),
        Effect.provideContext(services),
      ),
    );

    // Prices saved ahead start on their day (docs/quoting.md, "Prices with a date to come").
    yield* Cloudflare.Workers.cron(DUE_PRICES_CRON, () =>
      Effect.gen(function* () {
        const prices = yield* DuePrices;
        const done = yield* prices.apply();
        yield* Effect.logInfo(
          `Prices started: ${done.books} books, ${done.increases} increases, ${done.supplierChanges} supplier price changes, ${done.rates} rate changes`,
        );
      }).pipe(
        Effect.catchCause((cause) => Effect.logError("Starting prices failed", cause)),
        Effect.provideContext(services),
      ),
    );

    // Renews the QuickBooks connection's tokens. Failures are kept on the connection (Setup >
    // QuickBooks shows them) and logged; the next day tries again.
    yield* Cloudflare.Workers.cron(QUICKBOOKS_KEEP_ALIVE_CRON, () =>
      Effect.gen(function* () {
        const quickBooks = yield* QuickBooksRepo;
        yield* quickBooks.keepAlive;
      }).pipe(
        Effect.catchCause((cause) => Effect.logError("QuickBooks keep-alive failed", cause)),
        Effect.provideContext(services),
      ),
    );

    // The morning reminders (docs/notifications.md, "Follow-ups", "Quote approvals",
    // "Quote requests" and "Supplier quote requests"). A follow-up's or a request's due date is reminded once and a waiting
    // quote once a day, so a retried run sends nothing twice. One failing doesn't stop the
    // others; it waits for the next day.
    yield* Cloudflare.Workers.cron(MORNING_REMINDERS_CRON, () =>
      Effect.gen(function* () {
        const followUps = yield* TaskNotices;
        yield* followUps.remindDue().pipe(
          Effect.flatMap(({ reminded }) => Effect.logInfo(`Follow-up reminders sent: ${reminded}`)),
          Effect.catchCause((cause) => Effect.logError("Follow-up reminders failed", cause)),
        );
        const approvals = yield* ApprovalNotices;
        yield* approvals.remindWaiting.pipe(
          Effect.flatMap(({ reminded }) =>
            Effect.logInfo(`Quote approval reminders sent: ${reminded}`),
          ),
          Effect.catchCause((cause) => Effect.logError("Quote approval reminders failed", cause)),
        );
        const requests = yield* QuoteRequestNotices;
        yield* requests.remindDue().pipe(
          Effect.flatMap(({ reminded }) =>
            Effect.logInfo(`Quote request reminders sent: ${reminded}`),
          ),
          Effect.catchCause((cause) => Effect.logError("Quote request reminders failed", cause)),
        );
        const replies = yield* SupplierRequestNotices;
        yield* replies.remindDue().pipe(
          Effect.flatMap(({ reminded }) =>
            Effect.logInfo(`Supplier reply reminders sent: ${reminded}`),
          ),
          Effect.catchCause((cause) => Effect.logError("Supplier reply reminders failed", cause)),
        );
      }).pipe(Effect.provideContext(services)),
    );

    // The RPC server itself stays per request: it forks into the request's
    // Scope and must not outlive it, and is only built for an RPC request. File
    // storage is made per request too, as the bucket binding is read from the
    // running request's environment, and given both to the server and to the
    // request it handles: handlers run in a context built from both.
    return Effect.gen(function* () {
      const files = FileStorage.r2((yield* bucket.raw) as unknown as R2Bucket);
      // Work a save leaves for afterwards (pushes to people's browsers) runs once the answer
      // has gone out, so nobody waits for it. The request gives `waitUntil` its context.
      const background = (job: Effect.Effect<void>) =>
        Cloudflare.waitUntil(job) as Effect.Effect<void>;
      return Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const url = new URL(request.url, "http://backend");
        if (isAttachmentRoute(url)) return yield* attachmentRoutes(request, url);
        if (isAlertImageRoute(url)) return yield* alertImageRoutes(request, url);
        if (isEmailedFileRoute(url)) return yield* emailedFileRoute(request, url);
        if (isQuickBooksRoute(url)) return yield* quickBooksRoutes(request, url);
        // A call that fails unexpectedly answers only for itself: by default one defect
        // would end every other call in the same request, and the browser's in-flight calls.
        const rpc = yield* RpcServer.toHttpEffect(RlOneRpcs, { disableFatalDefects: true }).pipe(
          Effect.provideService(
            RpcSerialization.RpcSerialization,
            serializationFor(request.headers["content-type"]),
          ),
          Effect.provideService(FileStorage, files),
          Effect.provideService(Background, background),
          analytics ? Effect.provideService(Analytics, analytics) : (effect) => effect,
        );
        return yield* rpc;
      }).pipe(
        Effect.provideService(FileStorage, files),
        Effect.provideService(Background, background),
        Effect.provideContext(services),
      );
    }).pipe(Effect.provideContext(services));
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Cloudflare.Workers.CronEventSourceLive,
        Cloudflare.Hyperdrive.ConnectBinding,
        Cloudflare.R2.ReadWriteBucketBinding,
      ),
    ),
  ),
) {}
