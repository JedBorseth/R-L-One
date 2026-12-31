import { useAtomSet } from "@effect/atom-react";
import {
  ROLE_DEFINITIONS,
  ROLES,
  type Role,
  STAFF_ALERT_IMAGES_MAX_BYTES,
  STAFF_ALERT_MAX_IMAGES,
  STAFF_ALERT_MAX_LENGTH,
  type StaffAlert,
  type StaffAlertAudience,
  type StaffAlertFrom,
  type StaffAlertImageType,
  type StaffMember,
  SYSTEM_SENDER,
  staffAlertImageUrl,
  staffAlertRecipients,
} from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { ImagePlusIcon, MegaphoneIcon, XIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmButton } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { FloorAlertsNotice } from "@/components/setup/floor-alerts-notice";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { dateTime, formatInteger } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import { shrinkImage } from "@/lib/shrink-image";
import { staffMembersAtom } from "@/rpc/access";
import {
  notificationsKey,
  sendStaffAlertMutation,
  staffAlertsKey,
  staffAlertsQuery,
} from "@/rpc/notifications";

/** Where an admin tells everybody, or some people, something (docs/notifications.md, "Alerts"). */
export const Route = createFileRoute("/_staff/setup/alerts")({ component: AlertsPage });

const people = (count: number) => `${formatInteger(count)} ${count === 1 ? "person" : "people"}`;
const pictures = (count: number) =>
  `${formatInteger(count)} ${count === 1 ? "picture" : "pictures"}`;

const IMAGE_TYPES: ReadonlyArray<StaffAlertImageType> = ["image/jpeg", "image/png", "image/webp"];
const isImageType = (type: string): type is StaffAlertImageType =>
  (IMAGE_TYPES as ReadonlyArray<string>).includes(type);
/** A picture shows a few hundred pixels wide on the bell: this is plenty, and stays small. */
const SHRINK = { longestSide: 1600, keepBelowBytes: 400 * 1024 };

/** A picture chosen to go with the alert, shrunk and ready to send. */
interface Picture {
  readonly key: string;
  readonly fileName: string;
  readonly contentType: StaffAlertImageType;
  readonly data: Uint8Array;
  /** An address for its thumbnail, in this tab only. */
  readonly preview: string;
}

/** Who may get an alert: everyone with a role whose account isn't disabled. */
type Staff = Pick<StaffMember, "id" | "name" | "email" | "roles">;
const nameOf = (person: Staff) => person.name || person.email;

function AlertsPage() {
  return (
    <Page
      title="Staff alerts"
      description="Tell everybody who uses RL One something, or only the roles and people you pick. It shows on their bell until they read it, and on the phones and computers where they turned notifications on."
    >
      <FloorAlertsNotice />
      <Section title="New alert">
        <QueryView atom={staffMembersAtom}>
          {(members) => (
            <SendForm
              staff={members
                .filter((member) => member.roles.length > 0 && member.status !== "disabled")
                .toSorted((a, b) => nameOf(a).localeCompare(nameOf(b)))}
            />
          )}
        </QueryView>
      </Section>
      <Section title="Sent">
        <QueryView atom={staffAlertsQuery}>{(alerts) => <SentTable alerts={alerts} />}</QueryView>
      </Section>
    </Page>
  );
}

function SendForm({ staff }: { readonly staff: ReadonlyArray<Staff> }) {
  const { user } = useAccess();
  const myName = user.name || user.email;
  const send = useAtomSet(sendStaffAlertMutation, { mode: "promiseExit" });
  const [message, setMessage] = useState("");
  const [from, setFrom] = useState<StaffAlertFrom>("me");
  const [everyone, setEveryone] = useState(true);
  const [roles, setRoles] = useState<ReadonlyArray<Role>>([]);
  const [userIds, setUserIds] = useState<ReadonlyArray<string>>([]);
  const [chosen, setChosen] = useState<ReadonlyArray<Picture>>([]);
  const [pictureError, setPictureError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const text = message.trim();

  // The thumbnails' addresses are freed when the form goes.
  const previews = useRef(new Set<string>());
  useEffect(
    () => () => {
      for (const url of previews.current) URL.revokeObjectURL(url);
    },
    [],
  );

  const to: StaffAlertAudience | undefined = everyone ? undefined : { roles, userIds };
  const recipients = useMemo(
    () => staffAlertRecipients(staff, everyone ? undefined : { roles, userIds }),
    [staff, everyone, roles, userIds],
  );
  // Only the roles somebody holds are worth offering.
  const held = ROLES.filter((role) => staff.some((person) => person.roles.includes(role)));

  const toggle = <T,>(list: ReadonlyArray<T>, item: T, on: boolean) =>
    on ? [...list.filter((other) => other !== item), item] : list.filter((other) => other !== item);

  const addPictures = async (files: ReadonlyArray<File>) => {
    setPictureError(null);
    const added: Array<Picture> = [];
    for (const file of files) {
      if (!isImageType(file.type)) {
        setPictureError(`${file.name} isn't a picture RL One can send: use a JPEG, PNG or WebP.`);
        continue;
      }
      const shrunk = await shrinkImage(file, SHRINK);
      const preview = URL.createObjectURL(shrunk.blob);
      previews.current.add(preview);
      added.push({
        key: crypto.randomUUID(),
        fileName: shrunk.name.slice(0, 200),
        contentType: isImageType(shrunk.type) ? shrunk.type : file.type,
        data: new Uint8Array(await shrunk.blob.arrayBuffer()),
        preview,
      });
    }
    if (chosen.length + added.length > STAFF_ALERT_MAX_IMAGES) {
      setPictureError(`An alert can carry at most ${pictures(STAFF_ALERT_MAX_IMAGES)}.`);
    }
    setChosen((before) => [...before, ...added].slice(0, STAFF_ALERT_MAX_IMAGES));
  };

  const size = chosen.reduce((total, picture) => total + picture.data.byteLength, 0);
  const tooBig = size > STAFF_ALERT_IMAGES_MAX_BYTES;

  const submit = async () => {
    const exit = await send({
      payload: {
        message: text,
        from,
        ...(to === undefined ? {} : { to }),
        ...(chosen.length === 0
          ? {}
          : {
              images: chosen.map(({ fileName, contentType, data }) => ({
                fileName,
                contentType,
                data,
              })),
            }),
      },
      reactivityKeys: [staffAlertsKey, notificationsKey],
    });
    if (Exit.isSuccess(exit)) {
      setMessage("");
      setChosen([]);
      setEveryone(true);
      setRoles([]);
      setUserIds([]);
      toast.success(`Sent to ${people(exit.value.sentTo)}`);
    }
    return exit;
  };

  return (
    <div className="grid max-w-2xl gap-5">
      <Field>
        <FieldLabel htmlFor="alert-message">Message</FieldLabel>
        <Textarea
          id="alert-message"
          value={message}
          maxLength={STAFF_ALERT_MAX_LENGTH}
          rows={4}
          placeholder="e.g. The office closes at noon on Friday."
          onChange={(event) => setMessage(event.target.value)}
        />
        <FieldDescription>
          {formatInteger(message.length)} of {formatInteger(STAFF_ALERT_MAX_LENGTH)} characters
        </FieldDescription>
      </Field>

      <div>
        <p className="mb-2 text-sm font-medium">Pictures</p>
        {chosen.length > 0 && (
          <ul aria-label="Pictures to send" className="mb-2 flex flex-wrap gap-2">
            {chosen.map((picture) => (
              <li key={picture.key} className="relative">
                <img
                  src={picture.preview}
                  alt={picture.fileName}
                  className="size-24 rounded-md border object-cover"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  className="absolute top-1 right-1 size-6"
                  aria-label={`Remove ${picture.fileName}`}
                  onClick={() => {
                    setPictureError(null);
                    setChosen((before) => before.filter((other) => other.key !== picture.key));
                  }}
                >
                  <XIcon />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <input
          ref={fileInput}
          type="file"
          accept={IMAGE_TYPES.join(",")}
          multiple
          className="sr-only"
          aria-label="Add pictures"
          tabIndex={-1}
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            // Cleared, so choosing the same file again after removing it is still a change.
            event.target.value = "";
            void addPictures(files);
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={chosen.length >= STAFF_ALERT_MAX_IMAGES}
          onClick={() => fileInput.current?.click()}
        >
          <ImagePlusIcon />
          Add pictures
        </Button>
        <p className="text-muted-foreground mt-2 text-sm">
          Up to {pictures(STAFF_ALERT_MAX_IMAGES)}, shown under the message on the bell. Only the
          people the alert goes to can open them.
        </p>
        {(pictureError !== null || tooBig) && (
          <p role="alert" className="text-destructive mt-1 text-sm">
            {tooBig
              ? `These pictures are too big to send together (${(size / 1024 / 1024).toFixed(1)} MB of ${STAFF_ALERT_IMAGES_MAX_BYTES / 1024 / 1024} MB): remove one.`
              : pictureError}
          </p>
        )}
      </div>

      <fieldset>
        <legend className="mb-2 text-sm font-medium">From</legend>
        <RadioGroup value={from} onValueChange={(next) => setFrom(next as StaffAlertFrom)}>
          <div className="flex items-center gap-2">
            <RadioGroupItem id="alert-from-me" value="me" />
            <Label htmlFor="alert-from-me">{myName}</Label>
          </div>
          <div className="flex items-center gap-2">
            <RadioGroupItem id="alert-from-system" value="system" />
            <Label htmlFor="alert-from-system">{SYSTEM_SENDER}</Label>
          </div>
        </RadioGroup>
        <p className="text-muted-foreground mt-2 text-sm">
          From {SYSTEM_SENDER}, your name isn't shown. Admins can still see below who sent it.
        </p>
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-sm font-medium">To</legend>
        <RadioGroup
          value={everyone ? "everyone" : "some"}
          onValueChange={(next) => setEveryone(next === "everyone")}
        >
          <div className="flex items-center gap-2">
            <RadioGroupItem id="alert-to-everyone" value="everyone" />
            <Label htmlFor="alert-to-everyone">
              Everyone{" "}
              <span className="text-muted-foreground font-normal">
                ({people(staffAlertRecipients(staff, undefined).length)})
              </span>
            </Label>
          </div>
          <div className="flex items-center gap-2">
            <RadioGroupItem id="alert-to-some" value="some" />
            <Label htmlFor="alert-to-some">Only the roles and people I pick</Label>
          </div>
        </RadioGroup>
        {!everyone && (
          <div className="mt-3 grid gap-4 rounded-md border p-3">
            <fieldset>
              <legend className="mb-2 text-sm font-medium">Roles</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {held.map((role) => (
                  <div key={role} className="flex items-center gap-2">
                    <Checkbox
                      id={`alert-role-${role}`}
                      checked={roles.includes(role)}
                      onCheckedChange={(on) => setRoles(toggle(roles, role, on === true))}
                    />
                    <Label htmlFor={`alert-role-${role}`} className="font-normal">
                      {ROLE_DEFINITIONS[role].label}{" "}
                      <span className="text-muted-foreground">
                        (
                        {formatInteger(
                          staff.filter((person) => person.roles.includes(role)).length,
                        )}
                        )
                      </span>
                    </Label>
                  </div>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="mb-2 text-sm font-medium">People</legend>
              <div className="grid max-h-64 gap-2 overflow-y-auto sm:grid-cols-2">
                {staff.map((person) => (
                  <div key={person.id} className="flex items-center gap-2">
                    <Checkbox
                      id={`alert-person-${person.id}`}
                      checked={userIds.includes(person.id)}
                      onCheckedChange={(on) => setUserIds(toggle(userIds, person.id, on === true))}
                    />
                    <Label htmlFor={`alert-person-${person.id}`} className="font-normal">
                      {nameOf(person)}
                    </Label>
                  </div>
                ))}
              </div>
            </fieldset>
          </div>
        )}
        <div className="mt-3">
          <p className="text-sm font-medium" aria-live="polite">
            {recipients.length === 0
              ? "Nobody gets it yet: pick a role or a person."
              : `Goes to ${people(recipients.length)}`}
          </p>
          {recipients.length > 0 && (
            <ul aria-label="Who gets it" className="text-muted-foreground mt-1 text-sm">
              {recipients.map((person, index) => (
                <li key={person.id} className="inline">
                  {nameOf(person)}
                  {index < recipients.length - 1 ? ", " : ""}
                </li>
              ))}
            </ul>
          )}
          {everyone && (
            <p className="text-muted-foreground mt-1 text-sm">
              Everyone with a role whose account isn't disabled. Someone outside the company gets it
              only when you pick them or their role.
              {user.staging &&
                " On staging that counts the test logins too. The real RL One has none."}
            </p>
          )}
        </div>
      </fieldset>

      <div>
        <ConfirmButton
          disabled={text === "" || recipients.length === 0 || tooBig}
          title={
            everyone
              ? "Send this alert to everyone?"
              : `Send this alert to ${people(recipients.length)}?`
          }
          description={
            <>
              <span className="text-foreground mb-2 block break-words whitespace-pre-wrap">
                {text}
              </span>
              <span className="block">
                From {from === "system" ? SYSTEM_SENDER : myName}
                {chosen.length > 0 ? `, with ${pictures(chosen.length)}` : ""}. It can't be taken
                back.
              </span>
              <span className="mt-2 block">
                To {people(recipients.length)}: {recipients.map(nameOf).join(", ")}.
              </span>
            </>
          }
          confirmLabel={everyone ? "Send to everyone" : `Send to ${people(recipients.length)}`}
          destructive={false}
          onConfirm={submit}
        >
          <MegaphoneIcon />
          Send alert
        </ConfirmButton>
      </div>
    </div>
  );
}

/** Who an alert was for, in words: "Everyone", or the roles and how many people were picked. */
const audience = (alert: StaffAlert) => {
  if (alert.toEveryone) return "Everyone";
  const parts = [
    ...alert.toRoles.map((role) => ROLE_DEFINITIONS[role].label),
    ...(alert.toPeople > 0 ? [`${people(alert.toPeople)} picked`] : []),
  ];
  return parts.join(", ");
};

function SentTable({ alerts }: { readonly alerts: ReadonlyArray<StaffAlert> }) {
  const [shown, setShown] = useState<StaffAlert | null>(null);
  const columns: ReadonlyArray<Column<StaffAlert>> = [
    { header: "Sent", cell: (a) => dateTime(a.sentAt), sort: (a) => a.sentAt },
    {
      header: "Message",
      cell: (a) => (
        <>
          <span className="whitespace-pre-wrap">{a.message}</span>
          {a.images.length > 0 && (
            <span className="mt-1 flex flex-wrap gap-1">
              {a.images.map((id, index) => (
                <a key={id} href={staffAlertImageUrl(id)} target="_blank" rel="noreferrer">
                  <img
                    src={staffAlertImageUrl(id)}
                    alt={`Sent with the alert, ${index + 1}`}
                    loading="lazy"
                    className="size-12 rounded border object-cover"
                  />
                </a>
              ))}
            </span>
          )}
        </>
      ),
      wrap: true,
      keep: true,
    },
    {
      header: "From",
      cell: (a) => (a.from === "system" ? SYSTEM_SENDER : a.sentBy),
      sort: (a) => (a.from === "system" ? SYSTEM_SENDER : a.sentBy),
    },
    { header: "Sent by", cell: (a) => a.sentBy, sort: (a) => a.sentBy, priority: 2 },
    { header: "To", cell: audience, sort: audience, wrap: true, priority: 1 },
    {
      header: "Read by",
      cell: (a) => (
        <Button
          variant="link"
          size="sm"
          className="h-auto p-0"
          aria-label={`Who got the alert sent ${dateTime(a.sentAt)}`}
          onClick={() => setShown(a)}
        >
          {formatInteger(a.sentTo - a.unread)} of {formatInteger(a.sentTo)}
        </Button>
      ),
      sort: (a) => a.sentTo - a.unread,
      keep: true,
    },
  ];
  return (
    <>
      <DataTable
        rows={alerts}
        columns={columns}
        rowKey={(a) => a.id}
        empty="No alerts have been sent."
      />
      <Dialog open={shown !== null} onOpenChange={(open) => !open && setShown(null)}>
        {shown && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Who got it</DialogTitle>
              <DialogDescription>
                Sent {endOn(dateTime(shown.sentAt))} To: {audience(shown)} ({people(shown.sentTo)}).
              </DialogDescription>
            </DialogHeader>
            <ul aria-label="Who got it" className="max-h-80 divide-y overflow-y-auto text-sm">
              {shown.recipients.map((person, index) => (
                // Two people can share a name; the list never reorders while it is open.
                <li key={index} className="flex items-center justify-between gap-3 py-1.5">
                  <span>{person.name}</span>
                  <span className={person.read ? "text-muted-foreground" : "font-medium"}>
                    {person.read ? "Read" : "Not read yet"}
                  </span>
                </li>
              ))}
            </ul>
            {shown.recipients.length < shown.sentTo && (
              <p className="text-muted-foreground text-sm">
                {people(shown.sentTo - shown.recipients.length)} more got it before RL One kept
                their names.
              </p>
            )}
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}
