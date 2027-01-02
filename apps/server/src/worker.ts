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
 * UTC: after the Bank of Canada publishes the day's rate (by 16:30 Eastern). On weekends and
 * holidays it fetches the last business day's again, which only updates its fetch time.
 */
const FX_REFRESH_CRON = "15 22 * * *";

/**
 * Once a day (UTC), so the connection never reaches the 100 days unused after which Intuit drops it
 * (docs/quickbooks.md).
 */
const QUICKBOOKS_KEEP_ALIVE_CRON = "40 10 * * *";

/**
 * UTC: 7am in Vancouver in winter and 8am in summer. Monday's run also brings the weekend's. The
 * days are named because numbers cannot be right everywhere: Cloudflare counts 1 as Sunday, the
 * parser behind `alchemy dev` counts 1 as Monday.
 */
const MORNING_REMINDERS_CRON = "0 15 * * MON-FRI";

/**
 * UTC: 08:10 is just after midnight in Vancouver, winter and summer. The second run is for a first
 * one that failed; with nothing left to do it does nothing.
 */
const DUE_PRICES_CRON = "10 8,13 * * *";

/**
 * The backend: an Effect RPC server on a Cloudflare Worker, with Postgres through Hyperdrive and
 * file content in an R2 bucket. It has no public URL; the web app reaches it over a private service
 * binding.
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
    // Keys are read here, in init, so a deploy binds them to the worker.
    const quickBooksApp = yield* quickBooksAppFromConfig;
    // Built once per isolate, so its token is reused until shortly before it expires
    // (docs/email.md).
    const mailer = yield* mailerFromConfig;
    const analytics = yield* analyticsFromConfig;

    // Built once per isolate, not on every request. This is safe on Workers because the layers hold
    // no per-request state, and the SqlClient only opens its pool when a statement runs, against
    // the Scope it runs in (`@alchemy.run/sql` keys it on that), so no socket outlives the request
    // that opened it. The RPC server gives each call a Scope: calls sent together don't share a
    // pool. The Scope here is never closed: workerd has no teardown hook, and these layers register
    // no finalizers.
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

    // Each runs on the scheduled event's own Scope, as a request does, with the same
    // isolate-built services. A failure is logged, never thrown, and the next run tries again.
    const orLog = (what: string) =>
      Effect.catchCause((cause) => Effect.logError(`${what} failed`, cause));

    // docs/quoting.md, "Rates and settings".
    yield* Cloudflare.Workers.cron(FX_REFRESH_CRON, () =>
      FxRateRepo.use((fx) => fx.refresh(null)).pipe(
        Effect.catchTag("ValidationFailed", (error) =>
          Effect.logWarning(`Daily Bank of Canada rate not saved: ${error.message}`),
        ),
        orLog("Daily Bank of Canada fetch"),
        Effect.provideContext(services),
      ),
    );

    // docs/quoting.md, "Prices with a date to come".
    yield* Cloudflare.Workers.cron(DUE_PRICES_CRON, () =>
      DuePrices.use((prices) => prices.apply()).pipe(
        Effect.flatMap((done) =>
          Effect.logInfo(
            `Prices started: ${done.books} books, ${done.increases} increases, ${done.supplierChanges} supplier price changes, ${done.rates} rate changes`,
          ),
        ),
        orLog("Starting prices"),
        Effect.provideContext(services),
      ),
    );

    // Failures are kept on the connection too, for Setup > QuickBooks to show.
    yield* Cloudflare.Workers.cron(QUICKBOOKS_KEEP_ALIVE_CRON, () =>
      QuickBooksRepo.use((quickBooks) => quickBooks.keepAlive).pipe(
        orLog("QuickBooks keep-alive"),
        Effect.provideContext(services),
      ),
    );

    // docs/notifications.md, "Follow-ups", "Quote approvals", "Quote requests" and "Supplier
    // quote requests". A due date is reminded once and a waiting quote once a day, so a retried
    // run sends nothing twice. One failing doesn't stop the others.
    const sends = (what: string) => (sent: Effect.Effect<{ readonly reminded: number }>) =>
      sent.pipe(
        Effect.flatMap(({ reminded }) => Effect.logInfo(`${what} reminders sent: ${reminded}`)),
        orLog(`${what} reminders`),
      );
    yield* Cloudflare.Workers.cron(MORNING_REMINDERS_CRON, () =>
      Effect.gen(function* () {
        yield* (yield* TaskNotices).remindDue().pipe(sends("Follow-up"));
        yield* (yield* ApprovalNotices).remindWaiting.pipe(sends("Quote approval"));
        yield* (yield* QuoteRequestNotices).remindDue().pipe(sends("Quote request"));
        yield* (yield* SupplierRequestNotices).remindDue().pipe(sends("Supplier reply"));
      }).pipe(Effect.provideContext(services)),
    );

    // The RPC server itself stays per request: it forks into the request's Scope and must not
    // outlive it. File storage is made per request too, as the bucket binding is read from the
    // running request's environment, and given both to the server and to the request it handles:
    // handlers run in a context built from both.
    return Effect.gen(function* () {
      const files = FileStorage.r2((yield* bucket.raw) as unknown as R2Bucket);
      // Runs once the answer has gone out, so nobody waits for it. The request gives `waitUntil`
      // its context.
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
        return yield* yield* RpcServer.toHttpEffect(RlOneRpcs, { disableFatalDefects: true }).pipe(
          Effect.provideService(
            RpcSerialization.RpcSerialization,
            serializationFor(request.headers["content-type"]),
          ),
          Effect.provideService(FileStorage, files),
          Effect.provideService(Background, background),
          analytics ? Effect.provideService(Analytics, analytics) : (effect) => effect,
        );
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
