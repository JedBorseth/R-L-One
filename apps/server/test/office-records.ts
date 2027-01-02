import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  loggingMailer,
  Mailer,
  type MailerService,
  MailFailed,
  type MailMessage,
} from "../src/mail/Mailer.ts";

/** What tests of invoices, emails and the office's lists need first, as `records.ts` is for the rest. */

/** A mailer with no network: each test says what it does, and `reset` after the test puts it back. */
export const standInMailer = () => {
  let mailer: MailerService = loggingMailer;
  return {
    layer: Layer.succeed(Mailer, {
      send: (message: MailMessage) => Effect.suspend(() => mailer.send(message)),
    }),
    /** From now on it takes every message, and keeps it in the list this gives. */
    capturing: () => {
      const sent: Array<MailMessage> = [];
      mailer = {
        send: (message) =>
          Effect.sync(() => {
            sent.push(message);
            return { outcome: "sent", sentTo: [...message.to], withheld: [], detail: "" } as const;
          }),
      };
      return sent;
    },
    /** From now on every message fails. */
    failing: (message: string) => {
      mailer = { send: () => Effect.fail(new MailFailed({ message })) };
    },
    reset: Effect.ensuring(
      Effect.sync(() => {
        mailer = loggingMailer;
      }),
    ),
  };
};
