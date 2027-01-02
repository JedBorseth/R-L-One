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

/** CA$ per US$, published each business day by about 16:30 Eastern. */
export const VALET_USDCAD_URL =
  "https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?recent=1";

export interface BankRate {
  readonly rateDate: IsoDate;
  readonly rate: number;
}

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

export class BankOfCanada extends Context.Service<BankOfCanada>()("rl-one/quoting/BankOfCanada", {
  make: Effect.gen(function* () {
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

    return { latestUsdCad };
  }),
}) {
  static readonly layer = Layer.effect(BankOfCanada, BankOfCanada.make);

  static readonly layerLive = BankOfCanada.layer.pipe(Layer.provide(FetchHttpClient.layer));

  /** For tests: answers with `latest` (wrap it in `Effect.suspend` to vary it). */
  static readonly layerTest = (latest: Effect.Effect<BankRate, BankOfCanadaUnavailable>) =>
    Layer.succeed(BankOfCanada, BankOfCanada.of({ latestUsdCad: latest }));
}
