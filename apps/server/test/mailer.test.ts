import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";
import {
  graphMailer,
  loggingMailer,
  MAIL_FROM,
  type MailMessage,
  NOT_SET_UP,
} from "../src/mail/Mailer.ts";

const KEYS = {
  tenantId: "zz-tenant",
  clientId: "zz-client",
  clientSecret: Redacted.make("zz-secret"),
};
const TOKEN_URL = "https://login.microsoftonline.com/zz-tenant/oauth2/v2.0/token";
const SEND_URL = "https://graph.microsoft.com/v1.0/users/orders@rlpackaging.ca/sendMail";

interface Seen {
  readonly url: string;
  readonly authorization: string | null;
  readonly body: string;
}

/**
 * The Graph mailer over a `fetch` that plays Microsoft: each token request gets a new token for
 * an hour, and each `sendMail` answers the next status in `sendStatuses` (202 once they run
 * out). Records every request.
 */
const microsoft = (sendStatuses: Array<number> = [], sendBody = "") => {
  const seen: Array<Seen> = [];
  let tokens = 0;
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const body = await request.text();
    seen.push({ url: request.url, authorization: request.headers.get("authorization"), body });
    if (request.url === TOKEN_URL) {
      tokens += 1;
      return new Response(
        JSON.stringify({ access_token: `zz-token-${tokens}`, expires_in: 3600 }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      );
    }
    const status = sendStatuses.shift() ?? 202;
    return new Response(status === 202 ? null : sendBody, {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof globalThis.fetch;
  const layer = FetchHttpClient.layer.pipe(
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
  );
  return {
    seen,
    sends: () => seen.filter((s) => s.url === SEND_URL),
    tokenRequests: () => seen.filter((s) => s.url === TOKEN_URL),
    mailer: (production: boolean) => graphMailer(KEYS, { production }).pipe(Effect.provide(layer)),
  };
};

const message = (to: ReadonlyArray<string>): MailMessage => ({
  to,
  subject: "Quote ZZ1",
  text: "ZZ quote text",
});

describe("Mailer", () => {
  it.effect("attaches files inline, and refuses attachments too big for one request", () =>
    Effect.gen(function* () {
      const ms = microsoft();
      const mailer = yield* ms.mailer(true);
      const copy = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
      yield* mailer.send({
        ...message(["zz.buyer@example.com"]),
        attachments: [
          { name: "proof-of-delivery-BOL-1.jpg", contentType: "image/jpeg", content: copy },
        ],
      });
      expect(JSON.parse(ms.sends()[0]!.body).message.attachments).toEqual([
        {
          "@odata.type": "#microsoft.graph.fileAttachment",
          name: "proof-of-delivery-BOL-1.jpg",
          contentType: "image/jpeg",
          contentBytes: btoa(String.fromCharCode(...copy)),
        },
      ]);

      const big = yield* mailer
        .send({
          ...message(["zz.buyer@example.com"]),
          attachments: [
            { name: "big.pdf", contentType: "application/pdf", content: new Uint8Array(3_000_000) },
          ],
        })
        .pipe(Effect.flip);
      expect(big.message).toContain("too big");
      expect(ms.sends()).toHaveLength(1);
    }),
  );

  it.effect("sends as orders@ through Graph to anyone on production, reusing its token", () =>
    Effect.gen(function* () {
      const ms = microsoft();
      const mailer = yield* ms.mailer(true);
      const first = yield* mailer.send(message(["zz.buyer@example.com"]));
      yield* mailer.send(message(["zz.other@example.com"]));

      expect(first).toEqual({
        outcome: "sent",
        sentTo: ["zz.buyer@example.com"],
        withheld: [],
        detail: "",
      });
      expect(MAIL_FROM).toBe("orders@rlpackaging.ca");
      expect(ms.tokenRequests()).toHaveLength(1);
      const token = new URLSearchParams(ms.tokenRequests()[0]!.body);
      expect(Object.fromEntries(token)).toEqual({
        client_id: "zz-client",
        client_secret: "zz-secret",
        scope: "https://graph.microsoft.com/.default",
        grant_type: "client_credentials",
      });
      expect(ms.sends()).toHaveLength(2);
      expect(ms.sends().map((s) => s.authorization)).toEqual([
        "Bearer zz-token-1",
        "Bearer zz-token-1",
      ]);
      expect(JSON.parse(ms.sends()[0]!.body)).toEqual({
        message: {
          subject: "Quote ZZ1",
          body: { contentType: "Text", content: "ZZ quote text" },
          toRecipients: [{ emailAddress: { address: "zz.buyer@example.com" } }],
        },
        saveToSentItems: true,
      });
    }),
  );

  it.effect("fetches a new token shortly before the old one expires", () =>
    Effect.gen(function* () {
      const ms = microsoft();
      const mailer = yield* ms.mailer(true);
      yield* mailer.send(message(["zz@example.com"]));
      yield* TestClock.adjust("50 minutes");
      yield* mailer.send(message(["zz@example.com"]));
      expect(ms.tokenRequests()).toHaveLength(1);
      yield* TestClock.adjust("6 minutes");
      yield* mailer.send(message(["zz@example.com"]));
      expect(ms.tokenRequests()).toHaveLength(2);
      expect(ms.sends().at(-1)!.authorization).toBe("Bearer zz-token-2");
    }),
  );

  it.effect("on staging, emails only @rlpackaging.ca addresses and logs the rest", () =>
    Effect.gen(function* () {
      const ms = microsoft();
      const mailer = yield* ms.mailer(false);

      const mixed = yield* mailer.send(
        message([
          "zz.buyer@example.com",
          "ZZ.Staff@RLPackaging.ca",
          "zz@rlpackaging.ca.example.com",
        ]),
      );
      expect(mixed.outcome).toBe("sent");
      expect(mixed.sentTo).toEqual(["ZZ.Staff@RLPackaging.ca"]);
      expect(mixed.withheld).toEqual(["zz.buyer@example.com", "zz@rlpackaging.ca.example.com"]);
      expect(mixed.detail).toContain("zz.buyer@example.com");
      expect(JSON.parse(ms.sends()[0]!.body).message.toRecipients).toEqual([
        { emailAddress: { address: "ZZ.Staff@RLPackaging.ca" } },
      ]);

      // Nobody of ours: nothing goes to Microsoft at all.
      const before = ms.seen.length;
      const customer = yield* mailer.send(message(["zz.buyer@example.com"]));
      expect(customer).toMatchObject({
        outcome: "logged",
        sentTo: [],
        withheld: ["zz.buyer@example.com"],
      });
      expect(customer.detail).toMatch(/^Not sent: /);
      expect(ms.seen.length).toBe(before);
    }),
  );

  it.effect("copies and replies to the sender, and on staging copies only staff", () =>
    Effect.gen(function* () {
      const ms = microsoft();
      const production = yield* ms.mailer(true);
      const staging = yield* ms.mailer(false);
      const address = (value: string) => [{ emailAddress: { address: value } }];
      yield* production.send({
        ...message(["zz.buyer@example.com"]),
        cc: ["zz.rep@rlpackaging.ca"],
        replyTo: "zz.rep@rlpackaging.ca",
      });
      expect(JSON.parse(ms.sends()[0]!.body).message).toMatchObject({
        toRecipients: address("zz.buyer@example.com"),
        ccRecipients: address("zz.rep@rlpackaging.ca"),
        replyTo: address("zz.rep@rlpackaging.ca"),
      });

      const held = yield* staging.send({
        ...message(["zz.staff@rlpackaging.ca"]),
        cc: ["zz.outside@example.com"],
      });
      expect(held.withheld).toEqual(["zz.outside@example.com"]);
      expect(JSON.parse(ms.sends()[1]!.body).message).not.toHaveProperty("ccRecipients");
    }),
  );

  it.effect("fails with Microsoft's reason when it refuses", () =>
    Effect.gen(function* () {
      const ms = microsoft(
        [403],
        JSON.stringify({ error: { code: "ErrorAccessDenied", message: "Access is denied." } }),
      );
      const mailer = yield* ms.mailer(true);
      const error = yield* mailer.send(message(["zz@example.com"])).pipe(Effect.flip);
      expect(error._tag).toBe("MailFailed");
      expect(error.message).toBe(
        "Microsoft refused to send the email (403: ErrorAccessDenied: Access is denied.)",
      );
    }),
  );

  it.effect("signs in again once when Microsoft no longer takes the token", () =>
    Effect.gen(function* () {
      const ms = microsoft([401, 202]);
      const mailer = yield* ms.mailer(true);
      const result = yield* mailer.send(message(["zz@example.com"]));
      expect(result.outcome).toBe("sent");
      expect(ms.tokenRequests()).toHaveLength(2);
      expect(ms.sends().map((s) => s.authorization)).toEqual([
        "Bearer zz-token-1",
        "Bearer zz-token-2",
      ]);
    }),
  );

  it.effect("without the mail keys, logs the message and sends nothing", () =>
    Effect.gen(function* () {
      const result = yield* loggingMailer.send(message(["zz@example.com"]));
      expect(result).toEqual({ outcome: "logged", sentTo: [], withheld: [], detail: NOT_SET_UP });
    }),
  );
});
