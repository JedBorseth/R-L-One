import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

/**
 * The one address RL One sends email as (owner's rule: "Everything sends as
 * orders@rlpackaging.ca, never anything else"). A constant: never read from a request, a
 * setting or the signed-in user. The Entra app may send only as this shared mailbox, so any
 * other sender would be refused anyway (docs/email.md).
 */
export const MAIL_FROM = "orders@rlpackaging.ca";

/** Staging emails only addresses at this domain, so it can never email a customer. */
export const STAFF_MAIL_DOMAIN = "rlpackaging.ca";

/** Why nothing went out on a site without the mail keys (`alchemy dev`, CI, browser tests). */
export const NOT_SET_UP = "Not sent: email isn't set up here";

/** Why staging held back an address. */
export const STAGING_ONLY = `This test site emails only @${STAFF_MAIL_DOMAIN} addresses`;

/** A file sent with an email (a proof of delivery's signed copy, a PDF). */
export interface MailAttachment {
  /** The file name the recipient sees ("proof-of-delivery-1234.jpg"). */
  readonly name: string;
  /** Its MIME type ("image/jpeg", "application/pdf"). */
  readonly contentType: string;
  readonly content: Uint8Array;
}

/**
 * The most an email's attachments may come to once base64-encoded for Graph (3 MB): `sendMail`
 * takes attachments inline only in a request under 4 MB, so larger ones are refused here
 * rather than by Microsoft.
 */
export const MAX_ATTACHMENTS_BYTES = 3 * 1024 * 1024;

/** The length of `bytes` in base64. */
const base64Length = (bytes: number) => Math.ceil(bytes / 3) * 4;

/** Whether `attachments` fit in one email ({@link MAX_ATTACHMENTS_BYTES}). */
export const attachmentsFit = (attachments: ReadonlyArray<MailAttachment>) =>
  attachments.reduce((sum, a) => sum + base64Length(a.content.byteLength), 0) <=
  MAX_ATTACHMENTS_BYTES;

/** Base64 of `bytes`, in chunks so a large file doesn't overflow the call stack. */
export const toBase64 = (bytes: Uint8Array): string => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
};

/** An email to send: plain text, with any files attached. */
export interface MailMessage {
  readonly to: ReadonlyArray<string>;
  /** Copied: the member of staff who pressed send, never anyone a request names. */
  readonly cc?: ReadonlyArray<string>;
  /** Where replies go instead of {@link MAIL_FROM}: the same member of staff. */
  readonly replyTo?: string;
  readonly subject: string;
  readonly text: string;
  readonly attachments?: ReadonlyArray<MailAttachment>;
}

/**
 * What became of a message that did not fail: `sent` to `sentTo` (Microsoft accepted it), or
 * `logged` with nothing sent. `withheld` are addresses staging held back; `detail` says why
 * anything was not sent, and is empty when it went to everyone.
 */
export interface MailResult {
  readonly outcome: "sent" | "logged";
  readonly sentTo: ReadonlyArray<string>;
  readonly withheld: ReadonlyArray<string>;
  readonly detail: string;
}

/** Microsoft refused the message or couldn't be reached: nothing was sent. */
export class MailFailed extends Schema.TaggedError<MailFailed>()("MailFailed", {
  message: Schema.String,
}) {}

export interface MailerService {
  /** Sends `message` from {@link MAIL_FROM}. */
  readonly send: (message: MailMessage) => Effect.Effect<MailResult, MailFailed>;
}

/** The mailer of a site without the mail keys: it logs the message and sends nothing. */
export const loggingMailer: MailerService = {
  send: Effect.fn("Mailer.log")(function* (message: MailMessage) {
    const files = message.attachments?.map((a) => a.name) ?? [];
    yield* Effect.logInfo(
      `Email not sent (no mail keys here). From ${MAIL_FROM} to ${message.to.join(", ")}: ${message.subject}${files.length > 0 ? ` (attached: ${files.join(", ")})` : ""}`,
    );
    return { outcome: "logged", sentTo: [], withheld: [], detail: NOT_SET_UP } as const;
  }),
};

/**
 * Where email goes. A reference that only logs by default (tests, `alchemy dev`, the browser
 * tests): the backend worker provides the Microsoft Graph mailer where it was deployed with
 * the mail keys (`mailerFromConfig`).
 */
export const Mailer = Context.Reference<MailerService>("rl-one/mail/Mailer", {
  defaultValue: () => loggingMailer,
});

/** The "RL-One Emails" Entra app's app-only credentials (never the sign-in app's). */
export interface MailKeys {
  readonly tenantId: string;
  readonly clientId: string;
  readonly clientSecret: Redacted.Redacted<string>;
}

const GRAPH_SCOPE = "https://graph.microsoft.com/.default";
const tokenUrl = (tenantId: string) =>
  `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`;
const SEND_MAIL_URL = `https://graph.microsoft.com/v1.0/users/${MAIL_FROM}/sendMail`;
/** A token is fetched again this long before Microsoft says it expires. */
const TOKEN_MARGIN_MS = 5 * 60 * 1000;

const TokenResponse = Schema.Struct({
  access_token: Schema.String,
  /** Seconds: about an hour. */
  expires_in: Schema.Number,
});

const Recipient = Schema.Struct({
  emailAddress: Schema.Struct({ address: Schema.String }),
});

const recipient = (address: string): typeof Recipient.Type => ({ emailAddress: { address } });

/** A file attached inline (https://learn.microsoft.com/graph/api/resources/fileattachment). */
const FileAttachment = Schema.Struct({
  "@odata.type": Schema.Literals(["#microsoft.graph.fileAttachment"]),
  name: Schema.String,
  contentType: Schema.String,
  /** The file, base64. */
  contentBytes: Schema.String,
});

/** Graph's `sendMail` body (https://learn.microsoft.com/graph/api/user-sendmail). */
export const GraphSendMail = Schema.Struct({
  message: Schema.Struct({
    subject: Schema.String,
    body: Schema.Struct({ contentType: Schema.Literals(["Text"]), content: Schema.String }),
    toRecipients: Schema.Array(Recipient),
    ccRecipients: Schema.optionalKey(Schema.Array(Recipient)),
    replyTo: Schema.optionalKey(Schema.Array(Recipient)),
    attachments: Schema.optionalKey(Schema.Array(FileAttachment)),
  }),
  saveToSentItems: Schema.Boolean,
});

/** How Microsoft explains a refusal, both on the token endpoint and on Graph. */
const GraphError = Schema.Struct({
  error: Schema.Union([
    Schema.String,
    Schema.Struct({ code: Schema.String, message: Schema.optionalKey(Schema.String) }),
  ]),
  error_description: Schema.optionalKey(Schema.String),
});
const decodeGraphError = Schema.decodeUnknownOption(Schema.fromJsonString(GraphError));

/** Microsoft's reason for refusing, from the body of a non-2xx answer. */
const reasonOf = (body: string): string =>
  Option.match(decodeGraphError(body), {
    onNone: () => "",
    onSome: (e) =>
      typeof e.error === "string"
        ? (e.error_description?.split("\n")[0]?.trim() ?? e.error)
        : [e.error.code, e.error.message].filter(Boolean).join(": "),
  });

/** Whether staging may email `address`: one of ours. */
export const isStaffAddress = (address: string) =>
  address.trim().toLowerCase().endsWith(`@${STAFF_MAIL_DOMAIN}`);

interface CachedToken {
  readonly token: string;
  readonly expiresAt: number;
}

/**
 * The mailer that sends through Microsoft Graph as {@link MAIL_FROM}, with the app-only
 * (client credentials) token kept until shortly before it expires. On production it sends
 * to everyone addressed; anywhere else (staging) only to @rlpackaging.ca addresses, logging
 * the rest, so staging can never email a customer.
 */
export const graphMailer = Effect.fn("Mailer.graph")(function* (
  keys: MailKeys,
  options: { readonly production: boolean },
) {
  const client = (yield* HttpClient.HttpClient).pipe(
    HttpClient.mapRequest(HttpClientRequest.acceptJson),
  );
  const cache = yield* Ref.make<CachedToken | null>(null);

  const unreachable = (what: string) => (error: { readonly message: string }) =>
    new MailFailed({ message: `Couldn't reach Microsoft to ${what}: ${error.message}` });

  const refused = (what: string, response: HttpClientResponse.HttpClientResponse) =>
    Effect.gen(function* () {
      const body = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
      const reason = reasonOf(body);
      return yield* new MailFailed({
        message: `Microsoft refused to ${what} (${response.status}${reason ? `: ${reason}` : ""})`,
      });
    });

  const fetchToken = Effect.gen(function* () {
    const response = yield* client
      .execute(
        HttpClientRequest.post(tokenUrl(keys.tenantId)).pipe(
          HttpClientRequest.bodyUrlParams({
            client_id: keys.clientId,
            client_secret: Redacted.value(keys.clientSecret),
            scope: GRAPH_SCOPE,
            grant_type: "client_credentials",
          }),
        ),
      )
      .pipe(Effect.timeout("20 seconds"), Effect.mapError(unreachable("sign in for email")));
    if (response.status < 200 || response.status >= 300) {
      return yield* refused("sign in for email", response);
    }
    const token = yield* HttpClientResponse.schemaBodyJson(TokenResponse)(response).pipe(
      Effect.mapError(
        (error) =>
          new MailFailed({
            message: `Microsoft's sign-in answer wasn't what RL One expected: ${error.message}`,
          }),
      ),
    );
    const now = yield* Clock.currentTimeMillis;
    const cached: CachedToken = {
      token: token.access_token,
      expiresAt: now + token.expires_in * 1000,
    };
    yield* Ref.set(cache, cached);
    return cached.token;
  });

  /** The cached token while it has more than a few minutes left, else a fresh one. */
  const accessToken = Effect.gen(function* () {
    const cached = yield* Ref.get(cache);
    const now = yield* Clock.currentTimeMillis;
    if (cached !== null && cached.expiresAt - TOKEN_MARGIN_MS > now) return cached.token;
    return yield* fetchToken;
  });

  const post = (token: string, body: typeof GraphSendMail.Type) =>
    HttpClientRequest.post(SEND_MAIL_URL).pipe(
      HttpClientRequest.bearerToken(token),
      HttpClientRequest.schemaBodyJson(GraphSendMail)(body),
      Effect.mapError(() => new MailFailed({ message: "Couldn't write the email for Microsoft" })),
      Effect.flatMap((request) =>
        client
          .execute(request)
          .pipe(Effect.timeout("20 seconds"), Effect.mapError(unreachable("send the email"))),
      ),
    );

  const send = Effect.fn("Mailer.send")(function* (message: MailMessage) {
    const sentTo = options.production ? [...message.to] : message.to.filter(isStaffAddress);
    const cc = (message.cc ?? []).filter((a) => options.production || isStaffAddress(a));
    const withheld = options.production
      ? []
      : [...message.to, ...(message.cc ?? [])].filter((a) => !isStaffAddress(a));
    if (withheld.length > 0) {
      yield* Effect.logWarning(
        `Staging: not emailing ${withheld.join(", ")} (${message.subject}): ${STAGING_ONLY}`,
      );
    }
    if (sentTo.length === 0) {
      return {
        outcome: "logged",
        sentTo: [],
        withheld,
        detail: `Not sent: ${STAGING_ONLY.toLowerCase()}`,
      } as const;
    }
    const attachments = message.attachments ?? [];
    if (!attachmentsFit(attachments)) {
      return yield* new MailFailed({
        message: `The attachments are too big to email (over ${MAX_ATTACHMENTS_BYTES / 1024 / 1024} MB)`,
      });
    }
    const body: typeof GraphSendMail.Type = {
      message: {
        subject: message.subject,
        body: { contentType: "Text", content: message.text },
        toRecipients: sentTo.map(recipient),
        ...(cc.length > 0 ? { ccRecipients: cc.map(recipient) } : {}),
        ...(message.replyTo === undefined ? {} : { replyTo: [recipient(message.replyTo)] }),
        ...(attachments.length > 0
          ? {
              attachments: attachments.map((a) => ({
                "@odata.type": "#microsoft.graph.fileAttachment" as const,
                name: a.name,
                contentType: a.contentType,
                contentBytes: toBase64(a.content),
              })),
            }
          : {}),
      },
      saveToSentItems: true,
    };
    let response = yield* post(yield* accessToken, body);
    // A token Microsoft no longer takes (revoked, or the clock drifted): once more, freshly.
    if (response.status === 401) {
      yield* Ref.set(cache, null);
      response = yield* post(yield* fetchToken, body);
    }
    if (response.status < 200 || response.status >= 300) {
      return yield* refused("send the email", response);
    }
    return {
      outcome: "sent",
      sentTo,
      withheld,
      detail: withheld.length > 0 ? `Not sent to ${withheld.join(", ")}: ${STAGING_ONLY}` : "",
    } as const;
  });

  return { send } satisfies MailerService;
});

/**
 * The mailer this deploy was given: Microsoft Graph when `MAIL_CLIENT_ID`,
 * `MICROSOFT_TENANT_ID` and `MAIL_CLIENT_SECRET` are all set, sending to anyone only on
 * production (`ALCHEMY_STAGE` is `prod`); otherwise the logging mailer. Read in the backend's
 * init, so a deploy binds the values to the worker (GitHub variables and secret in CI).
 */
export const mailerFromConfig = Effect.gen(function* () {
  const text = (name: string) =>
    Config.option(Config.String(name)).pipe(
      Effect.map((value) => Option.getOrUndefined(value)?.trim() || undefined),
    );
  const clientId = yield* text("MAIL_CLIENT_ID");
  const tenantId = yield* text("MICROSOFT_TENANT_ID");
  const clientSecret = yield* Config.option(Config.Redacted("MAIL_CLIENT_SECRET"));
  const stage = yield* text("ALCHEMY_STAGE");
  if (
    clientId === undefined ||
    tenantId === undefined ||
    Option.isNone(clientSecret) ||
    Redacted.value(clientSecret.value).trim() === ""
  ) {
    return loggingMailer;
  }
  return yield* graphMailer(
    { clientId, tenantId, clientSecret: clientSecret.value },
    { production: stage === "prod" },
  );
}).pipe(Effect.provide(FetchHttpClient.layer), Effect.orDie);
