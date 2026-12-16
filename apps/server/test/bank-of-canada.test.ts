import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import { BankOfCanada, VALET_USDCAD_URL } from "../src/quoting/BankOfCanada.ts";

/** The live client over a `fetch` that answers `body` with `status`, recording the URLs. */
const bankAnswering = (body: string, status = 200) => {
  const urls: Array<string> = [];
  const fetch = ((input: RequestInfo | URL) => {
    urls.push(input instanceof Request ? input.url : String(input));
    return Promise.resolve(
      new Response(body, { status, headers: { "content-type": "application/json" } }),
    );
  }) as typeof globalThis.fetch;
  const layer = BankOfCanada.layer.pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
  );
  return {
    urls,
    latest: BankOfCanada.use((bank) => bank.latestUsdCad).pipe(Effect.provide(layer)),
  };
};

const valet = (observations: unknown) =>
  JSON.stringify({ terms: {}, seriesDetail: {}, observations });

describe("Bank of Canada", () => {
  it.effect("reads the latest USD/CAD rate from the Valet API", () =>
    Effect.gen(function* () {
      const bank = bankAnswering(valet([{ d: "2026-12-16", FXUSDCAD: { v: "1.4470" } }]));
      expect(yield* bank.latest).toEqual({ rateDate: "2026-12-16", rate: 1.447 });
      expect(bank.urls).toEqual([VALET_USDCAD_URL]);
    }),
  );

  it.effect("fails with a plain message when there is no rate to read", () =>
    Effect.gen(function* () {
      for (const answer of [
        bankAnswering(valet([])),
        bankAnswering(valet([{ d: "2026-12-16", FXUSDCAD: { v: "n/a" } }])),
        bankAnswering(valet([{ d: "2026-12-16", FXUSDCAD: { v: "0" } }])),
        bankAnswering("<html>maintenance</html>"),
        bankAnswering("{}", 404),
      ]) {
        const error = yield* answer.latest.pipe(Effect.flip);
        expect(error._tag).toBe("BankOfCanadaUnavailable");
        expect(error.message).toMatch(/^Couldn't reach the Bank of Canada: /);
      }
    }),
  );
});
