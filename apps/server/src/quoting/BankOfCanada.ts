import { IsoDate } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

/**
 * The Bank of Canada's latest daily average US dollar rate, from its Valet API (series
 * FXUSDCAD: Canadian dollars per US dollar). The bank publishes each business day's rate by
 * about 16:30 Eastern.
 */
export const VALET_USDCAD_URL =
  "https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?recent=1";

/** One business day's rate as the bank published it. */
export interface BankRate {
  readonly rateDate: IsoDate;
  /** CA$ per US$. */
  readonly rate: number;
}

/** The bank could not be reached, or sent nothing RL One can read as a rate. */
export class BankOfCanadaUnavailable extends Schema.TaggedError<BankOfCanadaUnavailable>()(
  "BankOfCanadaUnavailable",
  { message: Schema.String },
) {}

/** `{"observations": [{"d": "2026-12-16", "FXUSDCAD": {"v": "1.4470"}}]}`; the rate is a string. */
const ValetObservations = Schema.Struct({
  observations: Schema.Array(
    Schema.Struct({
      d: IsoDate,
      FXUSDCAD: Schema.Struct({
        v: Schema.FiniteFromString.pipe(Schema.check(Schema.isGreaterThan(0))),
      }),
    }),
  ),
});

export class BankOfCanada extends Context.Service<
  BankOfCanada,
  {
    /** The latest published USD/CAD rate. */
    readonly latestUsdCad: Effect.Effect<BankRate, BankOfCanadaUnavailable>;
  }
>()("rl-one/quoting/BankOfCanada") {
  /** Over any `HttpClient`. */
  static readonly layer = Layer.effect(
    BankOfCanada,
    Effect.gen(function* () {
      const client = (yield* HttpClient.HttpClient).pipe(
        HttpClient.mapRequest(HttpClientRequest.acceptJson),
        HttpClient.filterStatusOk,
        HttpClient.retryTransient({ schedule: Schedule.exponential("500 millis"), times: 2 }),
      );
      const unreachable = (detail: string) =>
        new BankOfCanadaUnavailable({ message: `Couldn't reach the Bank of Canada: ${detail}` });

      const latestUsdCad = Effect.gen(function* () {
        const response = yield* client.get(VALET_USDCAD_URL).pipe(
          Effect.timeout("15 seconds"),
          Effect.mapError((error) => unreachable(error.message)),
        );
        const body = yield* HttpClientResponse.schemaBodyJson(ValetObservations)(response).pipe(
          Effect.mapError((error) =>
            unreachable(`its answer is not a USD/CAD rate (${error.message})`),
          ),
        );
        const latest = body.observations.toSorted((a, b) => b.d.localeCompare(a.d))[0];
        if (latest === undefined) return yield* unreachable("it sent no USD/CAD rate");
        return { rateDate: latest.d, rate: latest.FXUSDCAD.v } satisfies BankRate;
      }).pipe(Effect.withSpan("BankOfCanada.latestUsdCad"));

      return BankOfCanada.of({ latestUsdCad });
    }),
  );

  /** Over the runtime's `fetch` (Workers and Node alike). */
  static readonly layerLive = BankOfCanada.layer.pipe(Layer.provide(FetchHttpClient.layer));

  /** For tests: answers with `latest` (wrap it in `Effect.suspend` to vary it). */
  static readonly layerTest = (latest: Effect.Effect<BankRate, BankOfCanadaUnavailable>) =>
    Layer.succeed(BankOfCanada, BankOfCanada.of({ latestUsdCad: latest }));
}
