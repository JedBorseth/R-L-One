import {
  CurrentUser,
  NotFound,
  ROLES,
  type SendStaffAlertInput,
  STAFF_ALERT_IMAGES_MAX_BYTES,
  StaffAlert,
  type StaffAlertImageType,
  type StaffUser,
  SYSTEM_SENDER,
  staffAlertRecipients,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { forgetOnError, keepBytes, readBytes } from "../files/FileStorage.ts";
import { looksLike } from "../files/fileTypes.ts";
import { NotificationRepo } from "./NotificationRepo.ts";
import { staffWhere } from "./recipients.ts";

const decodeAlerts = Schema.decodeUnknownEffect(Schema.Array(StaffAlert));
const decodeImages = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      fileName: Schema.String,
      contentType: Schema.String,
      storageKey: Schema.NullOr(Schema.String),
      content: Schema.NullOr(Schema.Uint8Array),
    }),
  ),
);

/** How many alerts the list shows. */
const LISTED = 100;

/** A picture of an alert, read whole: they are small (`STAFF_ALERT_IMAGES_MAX_BYTES`). */
export interface StaffAlertImage {
  readonly fileName: string;
  readonly contentType: StaffAlertImageType;
  readonly data: Uint8Array;
}

/** Alerts an admin sends to everyone, or to some of them (docs/notifications.md, "Alerts"). */
export class StaffAlerts extends Context.Service<
  StaffAlerts,
  {
    /** The latest alerts, newest first, with who each went to and who has yet to read it. */
    readonly list: Effect.Effect<ReadonlyArray<StaffAlert>>;
    /**
     * To everyone with a staff role whose account isn't disabled, or to the roles and people
     * picked (`staffAlertRecipients`). Whoever sends it gets it only when they are among them.
     */
    readonly send: (
      input: SendStaffAlertInput,
    ) => Effect.Effect<StaffAlert, ValidationFailed, CurrentUser>;
    /**
     * Picture `id` of an alert, for someone the alert was sent to or an admin
     * (`users.manage`); for anyone else it isn't there.
     */
    readonly openImage: (id: number) => Effect.Effect<StaffAlertImage, NotFound, CurrentUser>;
  }
>()("rl-one/notifications/StaffAlerts") {
  static readonly layer = Layer.effect(
    StaffAlerts,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const notifications = yield* NotificationRepo;

      const load = (where: Statement.Fragment) =>
        sql`
          SELECT a.id, a.message, CASE WHEN a.from_system THEN 'system' ELSE 'me' END AS "from",
                 coalesce(nullif(u.name, ''), u.email) AS "sentBy", a.sent_at AS "sentAt",
                 a.to_everyone AS "toEveryone", a.to_roles AS "toRoles",
                 a.to_people AS "toPeople", a.sent_to AS "sentTo",
                 (SELECT count(*)::int FROM notifications n
                  WHERE n.kind = 'alert' AND n.read_at IS NULL
                    AND n.record_key = a.id::text) AS unread,
                 (SELECT coalesce(json_agg(json_build_object('name', x.name, 'read', x.read)
                                           ORDER BY lower(x.name), x.id), '[]'::json)
                  FROM (SELECT ru.id, coalesce(nullif(ru.name, ''), ru.email) AS name,
                               NOT EXISTS (SELECT 1 FROM notifications n
                                           WHERE n.kind = 'alert' AND n.read_at IS NULL
                                             AND n.record_key = a.id::text
                                             AND n.user_id = r.user_id) AS read
                        FROM staff_alert_recipients r
                        JOIN auth_user ru ON ru.id = r.user_id
                        WHERE r.alert_id = a.id) x) AS recipients,
                 (SELECT coalesce(array_agg(i.id ORDER BY i.position), '{}')
                  FROM staff_alert_images i WHERE i.alert_id = a.id) AS images
          FROM staff_alerts a
          JOIN auth_user u ON u.id = a.sent_by
          WHERE ${where}
          ORDER BY a.id DESC
          LIMIT ${LISTED}
        `.pipe(Effect.flatMap(decodeAlerts), Effect.orDie);

      const senderName = (user: StaffUser, from: SendStaffAlertInput["from"]) =>
        from === "system" ? SYSTEM_SENDER : user.name || user.email;

      /** Refuses pictures that are empty, not what they say they are, or too big together. */
      const checkImages = Effect.fn("StaffAlerts.checkImages")(function* (
        images: NonNullable<SendStaffAlertInput["images"]>,
      ) {
        for (const image of images) {
          if (image.data.byteLength === 0 || !looksLike(image.contentType, image.data)) {
            return yield* new ValidationFailed({
              message: `${image.fileName.trim() || "A picture"} is not the JPEG, PNG or WebP picture it says it is`,
            });
          }
        }
        const size = images.reduce((total, image) => total + image.data.byteLength, 0);
        if (size > STAFF_ALERT_IMAGES_MAX_BYTES) {
          return yield* new ValidationFailed({
            message: `The pictures are ${(size / 1024 / 1024).toFixed(1)} MB together; an alert can carry at most ${STAFF_ALERT_IMAGES_MAX_BYTES / 1024 / 1024} MB`,
          });
        }
      });

      const send = Effect.fn("StaffAlerts.send")(function* ({
        message,
        from,
        to,
        images = [],
      }: SendStaffAlertInput) {
        const user = yield* CurrentUser;
        yield* checkImages(images);
        const staff = yield* staffWhere(
          sql,
          sql`EXISTS (SELECT 1 FROM staff_roles sr WHERE sr.user_id = u.id)`,
        );
        const recipients = staffAlertRecipients(staff, to);
        if (recipients.length === 0) {
          return yield* new ValidationFailed({
            message: "Nobody would get this alert: pick a role somebody holds, or a person",
          });
        }
        // Kept as picked, in the order the roles are listed everywhere else.
        const toRoles = ROLES.filter((role) => to?.roles.includes(role));
        const toPeople = staff.filter((person) => to?.userIds.includes(person.id)).length;
        const [row] = yield* sql<{ id: number }>`
          INSERT INTO staff_alerts (message, from_system, sent_by, sent_to, to_everyone,
                                    to_roles, to_people)
          VALUES (${message}, ${from === "system"}, ${user.id}, ${recipients.length},
                  ${to === undefined}, ${toRoles}::text[], ${toPeople})
          RETURNING id
        `.pipe(Effect.orDie);
        const id = row!.id;
        yield* sql`
          INSERT INTO staff_alert_recipients (alert_id, user_id)
          SELECT ${id}::int, unnest(${recipients.map((person) => person.id)}::text[])
        `.pipe(Effect.orDie);
        for (const [position, image] of images.entries()) {
          const kept = yield* keepBytes("alerts", image.data);
          yield* sql`
            INSERT INTO staff_alert_images (alert_id, position, file_name, content_type,
                                            size_bytes, content, storage_key)
            VALUES (${id}, ${position}, ${image.fileName.trim() || `picture-${position + 1}`},
                    ${image.contentType}, ${image.data.byteLength}, ${kept.content},
                    ${kept.storage_key})
          `.pipe(Effect.orDie, forgetOnError(kept));
        }
        const name = senderName(user, from);
        yield* notifications.notify(
          recipients.map((person) => ({
            userId: person.id,
            kind: "alert",
            actorId: from === "system" ? null : user.id,
            actorName: name,
            recordKind: "alert",
            recordKey: String(id),
            recordLabel: name,
            // It has no page: the bell shows all of it.
            path: "",
            commentId: null,
            excerpt: message,
          })),
        );
        return (yield* load(sql`a.id = ${id}`))[0]!;
      });

      const openImage = Effect.fn("StaffAlerts.openImage")(function* (id: number) {
        const user = yield* CurrentUser;
        const [image] = yield* sql`
          SELECT i.file_name AS "fileName", i.content_type AS "contentType",
                 i.storage_key AS "storageKey", i.content
          FROM staff_alert_images i
          WHERE i.id = ${id}
            AND (${user.can("users.manage")}::boolean
                 OR EXISTS (SELECT 1 FROM staff_alert_recipients r
                            WHERE r.alert_id = i.alert_id AND r.user_id = ${user.id}))
        `.pipe(Effect.flatMap(decodeImages), Effect.orDie);
        const data = image ? yield* readBytes(image) : undefined;
        if (!image || !data) {
          return yield* new NotFound({ entity: "AlertPicture", key: String(id) });
        }
        return {
          fileName: image.fileName,
          contentType: image.contentType as StaffAlertImageType,
          data,
        } satisfies StaffAlertImage;
      });

      return { list: load(sql`true`), send, openImage };
    }),
  ).pipe(Layer.provide(NotificationRepo.layer));
}
