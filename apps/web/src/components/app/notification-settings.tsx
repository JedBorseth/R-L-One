import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  alwaysOnBell,
  channelsFor,
  isOutsideOnly,
  NOTIFICATION_KINDS,
  type NotificationChannels,
  type NotificationKind,
  type NotificationSettings,
  type NotificationSettingsPatch,
  type WatchedRecord,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { StarIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useMyRepCode } from "@/components/customers/rep-label";
import { QueryView } from "@/components/query-view";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatInteger } from "@/lib/format";
import {
  notificationSettingsKey,
  notificationSettingsQuery,
  setNotificationSettingsMutation,
} from "@/rpc/notifications";
import { setRecordWatchMutation, watchedRecordsQuery, watchesKey } from "@/rpc/watching";
import {
  type NotificationSettingsTab,
  showNotificationSettings,
  useNotificationSettingsTab,
} from "./notification-settings-store";

const KINDS: { readonly [Kind in NotificationKind]: { label: string; hint: string } } = {
  mention: {
    label: "Mentions",
    hint: "Someone types @ and your name. Always on in the bell, so you never miss being asked something.",
  },
  reply: {
    label: "Replies",
    hint: "New comments where you've commented or been mentioned.",
  },
  watched: {
    label: "Comments on records you watch",
    hint: "Every new comment, even where you haven't joined in.",
  },
  change: {
    label: "Changes to records you watch",
    hint: "A quote sent, approved, won or lost; an order confirmed, made, shipped, delivered or cancelled; a job started or done; an item approved; and the like.",
  },
  assigned: {
    label: "Work given to you",
    hint: "Someone else gives you a CRM task or a quote request to price.",
  },
  due: {
    label: "Follow-ups and prices due",
    hint: "A reminder each working morning of your CRM tasks due, and one when the price for a quote request is.",
  },
  problem: {
    label: "Problems",
    hint: "A tablet reports a problem of a kind you are set to hear about, or a delivery to a customer of yours, or of an order you entered, goes wrong.",
  },
  approval: {
    label: "Approvals and requests for your role",
    hint: "A quote waits for your approval (and again each working morning until it's answered); yours is approved, sent back or rejected; or someone asks for a step only your role can do, such as approving an item or receiving goods.",
  },
  newJob: {
    label: "New jobs",
    hint: "Someone raises a job. For staff with the Production / Planning role.",
  },
  request: {
    label: "Customer and quote requests",
    hint: "One of your customers asks for a quote or a repeat order from their status page (sales staff with no rep code hear of every customer's); a quote request nobody has yet, for staff who quote; one you logged is quoted or closed; and a design request you are on changes or moves.",
  },
  alert: {
    label: "Staff alerts",
    hint: "An admin tells everybody, or you among some, something. Always on in the bell.",
  },
};

/** The news somebody from outside the company can get: the design requests, and an admin's alert. */
const OUTSIDE_KINDS: Partial<typeof KINDS> = {
  request: {
    label: "Design requests",
    hint: "R&L Packaging sends you a request, changes one or moves it along.",
  },
  mention: { label: "Mentions", hint: "Someone mentions you in a comment." },
  reply: { label: "Comments", hint: "Someone comments on a design request." },
  alert: KINDS.alert,
};

/**
 * What the signed-in user is notified about, and the records they watch
 * (docs/notifications.md). Opened with `showNotificationSettings`, from the bell, the user menu
 * or ⌘K. Each switch saves as it is clicked.
 */
export function NotificationSettingsDialog() {
  const tab = useNotificationSettingsTab();
  return (
    <Dialog open={tab !== null} onOpenChange={(open) => !open && showNotificationSettings(null)}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Notification settings</DialogTitle>
          <DialogDescription>What RL One tells you about. Only you see these.</DialogDescription>
        </DialogHeader>
        {tab && (
          <Tabs
            value={tab}
            onValueChange={(next) => showNotificationSettings(next as NotificationSettingsTab)}
            className="min-w-0 gap-4"
          >
            <TabsList className="w-full">
              <TabsTrigger value="settings">Notify me about</TabsTrigger>
              <WatchingTabTrigger />
            </TabsList>
            <TabsContent value="settings">
              <QueryView atom={notificationSettingsQuery}>
                {(saved) => <SettingsForm saved={saved} />}
              </QueryView>
            </TabsContent>
            <TabsContent value="watching">
              <WatchingList />
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  );
}

function SettingsForm({ saved }: { readonly saved: NotificationSettings }) {
  const save = useAtomSet(setNotificationSettingsMutation, { mode: "promiseExit" });
  // What was clicked shows at once, and goes back if it could not be saved.
  const [clicked, setClicked] = useState<NotificationSettingsPatch>({});
  const settings: NotificationSettings = { ...saved, ...clicked };
  const linked = !!useMyRepCode();
  const outside = isOutsideOnly(useAccess().user.permissions);
  const kinds: Partial<typeof KINDS> = outside ? OUTSIDE_KINDS : KINDS;

  const change = async (patch: NotificationSettingsPatch) => {
    const before = clicked;
    setClicked((all) => ({ ...all, ...patch }));
    const exit = await save({ payload: patch, reactivityKeys: [notificationSettingsKey] });
    if (Exit.isFailure(exit)) {
      setClicked(before);
      toast.error(describeExit(exit) ?? "Could not save. Try again.");
    }
  };

  return (
    <div className="grid gap-5">
      <div>
        <div
          aria-hidden
          className="text-muted-foreground flex justify-end gap-4 pb-1 text-xs font-medium"
        >
          <span className="w-10 text-center">Bell</span>
          <span className="w-10 text-center">Push</span>
        </div>
        <ul className="divide-y border-y">
          {NOTIFICATION_KINDS.map((kind) => {
            const shown = kinds[kind];
            if (shown === undefined) return null;
            const { label, hint } = shown;
            const channels = channelsFor(settings, kind);
            const set = (next: Partial<NotificationChannels>) =>
              void change({ [kind]: { ...settings[kind], ...next } });
            return (
              <li key={kind} className="flex items-center gap-4 py-3 compact:py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{label}</p>
                  <p className="text-muted-foreground text-xs">{hint}</p>
                </div>
                <span className="flex w-10 shrink-0 justify-center">
                  <Switch
                    aria-label={`${label}: bell`}
                    checked={channels.bell}
                    disabled={alwaysOnBell(kind)}
                    onCheckedChange={(bell) => set({ bell })}
                  />
                </span>
                <span className="flex w-10 shrink-0 justify-center">
                  <Switch
                    aria-label={`${label}: push`}
                    checked={channels.push}
                    disabled={!channels.bell}
                    onCheckedChange={(push) => set({ push })}
                  />
                </span>
              </li>
            );
          })}
        </ul>
        <p className="text-muted-foreground pt-2 text-xs">
          Push goes to each phone and computer where you turned on Notify me, at the bottom of the
          bell. It needs the bell on.
        </p>
      </div>
      {!outside && (
        <fieldset className="grid gap-3 compact:gap-2">
          <legend className="mb-2 text-sm font-semibold">
            Watch records automatically when I…
          </legend>
          <AutoWatch
            id="auto-watch-create"
            label="Create a quote, sales order or item"
            checked={settings.autoWatchCreate}
            onChange={(autoWatchCreate) => void change({ autoWatchCreate })}
          />
          <AutoWatch
            id="auto-watch-comment"
            label="Comment on a record"
            checked={settings.autoWatchComment}
            onChange={(autoWatchComment) => void change({ autoWatchComment })}
          />
          {linked && (
            <AutoWatch
              id="auto-watch-customers"
              label="Get a new sales order from one of my customers"
              checked={settings.autoWatchCustomers}
              onChange={(autoWatchCustomers) => void change({ autoWatchCustomers })}
            />
          )}
          <p className="text-muted-foreground text-xs">
            A record you stopped watching stays stopped until you watch it again yourself.
          </p>
        </fieldset>
      )}
    </div>
  );
}

function AutoWatch({
  id,
  label,
  checked,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <label htmlFor={id} className="text-sm">
        {label}
      </label>
      <span className="flex w-10 shrink-0 justify-center">
        <Switch id={id} checked={checked} onCheckedChange={onChange} />
      </span>
    </div>
  );
}

function WatchingTabTrigger() {
  const watched = AsyncResult.getOrElse(useAtomValue(watchedRecordsQuery), () => undefined);
  return (
    <TabsTrigger value="watching">
      Watching{watched && watched.total > 0 ? ` (${formatInteger(watched.total)})` : ""}
    </TabsTrigger>
  );
}

function WatchingList() {
  return (
    <QueryView atom={watchedRecordsQuery}>
      {({ records, total }) =>
        records.length === 0 ? (
          <div className="text-muted-foreground flex flex-col items-center gap-1 rounded-md border border-dashed px-4 py-8 text-center text-sm">
            <StarIcon className="size-5" />
            <p className="text-foreground font-medium">You aren't watching anything</p>
            <p className="text-xs">
              Click Watch beside a record's tabs or comments, or the star on an order in a list, to
              hear about its new comments and key changes.
            </p>
          </div>
        ) : (
          <>
            <ul aria-label="Records you watch" className="divide-y border-y">
              {records.map((record) => (
                <WatchedRow key={`${record.kind}:${record.key}`} record={record} />
              ))}
            </ul>
            {total > records.length && (
              <p className="text-muted-foreground pt-2 text-xs">
                The latest {formatInteger(records.length)} of {formatInteger(total)}.
              </p>
            )}
          </>
        )
      }
    </QueryView>
  );
}

function WatchedRow({ record }: { readonly record: WatchedRecord }) {
  const save = useAtomSet(setRecordWatchMutation, { mode: "promiseExit" });
  const [stopping, setStopping] = useState(false);
  const stop = async () => {
    setStopping(true);
    const exit = await save({
      payload: { kind: record.kind, key: record.key, watching: false },
      reactivityKeys: [watchesKey],
    });
    if (Exit.isSuccess(exit)) return;
    setStopping(false);
    toast.error(describeExit(exit) ?? "Could not save. Try again.");
  };
  return (
    <li className="flex items-center gap-2 py-1.5 compact:py-0.5">
      <Link
        to={record.path}
        className="min-w-0 flex-1 truncate text-sm font-medium hover:underline"
        onClick={() => showNotificationSettings(null)}
      >
        {record.label}
      </Link>
      <Button
        variant="ghost"
        size="sm"
        className="text-muted-foreground h-7 shrink-0"
        aria-label={`Stop watching ${record.label}`}
        disabled={stopping}
        onClick={() => void stop()}
      >
        <XIcon />
        Stop
      </Button>
    </li>
  );
}
