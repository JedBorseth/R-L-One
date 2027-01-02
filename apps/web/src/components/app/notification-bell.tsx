import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type Notification, READ_NOTIFICATION_DAYS, staffAlertImageUrl } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  BadgeCheckIcon,
  BellIcon,
  BellRingIcon,
  CalendarClockIcon,
  CheckCheckIcon,
  InboxIcon,
  MegaphoneIcon,
  SettingsIcon,
  SmartphoneIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { describeExit } from "@/lib/errors";
import { dateTime, initials, timeAgo } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import {
  currentSubscription,
  isInstalledApp,
  type PushAvailability,
  pushAvailability,
  setAppBadge,
  subscribeBrowser,
  unsubscribeBrowser,
} from "@/lib/push";
import { cn } from "@/lib/utils";
import {
  getPushSetupLookup,
  markNotificationsReadMutation,
  notificationsKey,
  notificationsQuery,
  sendTestPushMutation,
  subscribePushMutation,
  unsubscribePushMutation,
} from "@/rpc/notifications";
import {
  showNotificationSettings,
  useNotificationSettingsTab,
} from "./notification-settings-store";

const NotificationSettingsDialog = openedLater(() =>
  import("./notification-settings").then((m) => m.NotificationSettingsDialog),
);

/** "Angela Smith mentioned you on Quote 1234 · ZZ Boxes". */
const headline = (n: Notification) => {
  const who = n.actorName ?? "Someone";
  switch (n.kind) {
    case "mention":
      return { who, what: "mentioned you on", where: n.recordLabel };
    case "reply":
    case "watched":
      return { who, what: "commented on", where: n.recordLabel };
    case "change":
      return { who, what: "updated", where: n.recordLabel };
    case "assigned":
      return {
        who,
        what: n.recordKind === "quoteRequest" ? "gave you" : "gave you a follow-up on",
        where: n.recordLabel,
      };
    case "due":
      return n.recordKind === "quoteRequest"
        ? { who: "Price due", what: "for", where: n.recordLabel }
        : n.recordKind === "supplierRequest"
          ? { who: "Reply due", what: "on", where: n.recordLabel }
          : { who: "Follow-up due", what: "on", where: n.recordLabel };
    case "problem":
      return { who: "Problem reported", what: "on", where: n.recordLabel };
    case "approval":
      return n.recordKind === "quote" || n.recordKind === "spec"
        ? { who: "Approval", what: "of", where: n.recordLabel }
        : { who, what: "needs you on", where: n.recordLabel };
    case "newJob":
      return { who, what: "raised", where: n.recordLabel };
    case "request":
      // A quote for a request they logged has its prices.
      if (n.recordKind === "quote") return { who, what: "priced", where: n.recordLabel };
      return n.recordKind === "quoteRequest" ||
        n.recordKind === "designRequest" ||
        n.recordKind === "supplierRequest"
        ? { who, what: "has news on", where: n.recordLabel }
        : { who: "New request", what: "from", where: n.recordLabel };
    case "alert":
      return { who: "Alert", what: "from", where: n.recordLabel };
  }
};

/**
 * The bell at the top right (docs/notifications.md): how many notifications are unread, and
 * the latest of them. Clicking one marks it read and opens the record at the comment; a read
 * one leaves the list `READ_NOTIFICATION_DAYS` later. The gear opens what they are notified
 * about; below the list, notifications can be turned on for this device. A notification that arrives while
 * RL One is open also shows as a toast. A staff alert has no page: clicking it only marks
 * it read, and its toast stays until it is closed.
 */
export function NotificationBell() {
  const settings = useNotificationSettingsTab();
  return (
    <>
      <Bell />
      <NotificationSettingsDialog mode={settings} />
    </>
  );
}

function Bell() {
  const result = useAtomValue(notificationsQuery);
  const page = AsyncResult.getOrElse(result, () => undefined);
  const unread = page?.unread ?? 0;
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const markRead = useAtomSet(markNotificationsReadMutation, { mode: "promiseExit" });

  const openOne = (n: Notification) => {
    if (n.readAt === null) {
      void markRead({ payload: { ids: [n.id] }, reactivityKeys: [notificationsKey] });
    }
    if (n.path === "") return;
    setOpen(false);
    void navigate({ href: n.path });
  };

  useEffect(() => setAppBadge(unread), [unread]);
  useArrivalToasts(page?.notifications, openOne);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="text-muted-foreground relative size-8"
          aria-label={unread > 0 ? `Notifications (${unread} unread)` : "Notifications"}
        >
          {unread > 0 ? <BellRingIcon /> : <BellIcon />}
          {unread > 0 && (
            <span
              aria-hidden
              className="bg-destructive absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[0.625rem] leading-none font-semibold text-white tabular-nums"
            >
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="flex max-h-[min(36rem,calc(100vh-5rem))] w-[min(24rem,calc(100vw-1.5rem))] flex-col p-0"
      >
        <div className="flex items-center justify-between gap-2 border-b px-4 py-2.5">
          <h2 className="text-sm font-semibold">Notifications</h2>
          <div className="-mr-2 flex items-center gap-0.5">
            {unread > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground h-7"
                onClick={() => void markRead({ payload: {}, reactivityKeys: [notificationsKey] })}
              >
                <CheckCheckIcon />
                Mark all read
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground size-7"
              aria-label="Notification settings"
              title="Notification settings"
              onClick={() => {
                setOpen(false);
                showNotificationSettings("settings");
              }}
            >
              <SettingsIcon />
            </Button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {page === undefined ? (
            <div className="grid gap-2 p-3">
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
            </div>
          ) : page.notifications.length === 0 ? (
            <div className="text-muted-foreground flex flex-col items-center gap-1 px-6 py-10 text-center text-sm">
              <BellIcon className="size-5" />
              <p className="text-foreground font-medium">You're all caught up</p>
              <p className="text-xs">
                When someone mentions you in a comment, replies where you've commented, changes a
                record you watch, gives you a follow-up or submits a quote for your approval, and
                when your follow-ups are due, it shows here. Read notifications clear after{" "}
                {READ_NOTIFICATION_DAYS} days; the comments stay on their records.
              </p>
            </div>
          ) : (
            <ul aria-label="Notifications" className="divide-y">
              {page.notifications.map((n) => {
                const { who, what, where } = headline(n);
                return (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => openOne(n)}
                      className={cn(
                        "hover:bg-muted/60 flex w-full gap-3 px-4 py-3 text-left transition-colors",
                        n.readAt === null && "bg-info-soft/40",
                      )}
                    >
                      <span
                        aria-hidden
                        className="bg-muted text-muted-foreground mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-[0.7rem] font-semibold"
                      >
                        {n.kind === "due" ? (
                          <CalendarClockIcon className="size-3.5" />
                        ) : n.kind === "problem" ? (
                          <TriangleAlertIcon className="size-3.5" />
                        ) : n.kind === "approval" ? (
                          <BadgeCheckIcon className="size-3.5" />
                        ) : n.kind === "request" ? (
                          <InboxIcon className="size-3.5" />
                        ) : n.kind === "alert" ? (
                          <MegaphoneIcon className="size-3.5" />
                        ) : (
                          initials(who)
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm">
                          <span className="font-medium">{who}</span> {what}{" "}
                          <span className="font-medium">{where}</span>
                        </span>
                        <span
                          className={cn(
                            "text-xs",
                            n.kind === "alert"
                              ? "block break-words whitespace-pre-wrap"
                              : "text-muted-foreground line-clamp-2",
                          )}
                        >
                          {n.excerpt}
                        </span>
                        <time
                          className="text-muted-foreground mt-0.5 block text-[0.7rem]"
                          dateTime={n.createdAt.toISOString()}
                          title={dateTime(n.createdAt)}
                        >
                          {timeAgo(n.createdAt)}
                        </time>
                      </span>
                      {n.readAt === null && (
                        <span
                          className="bg-primary mt-2 size-2 shrink-0 rounded-full"
                          role="img"
                          aria-label="Unread"
                        />
                      )}
                    </button>
                    {n.images.length > 0 && (
                      // Outside the button: each opens full size, without marking the alert read.
                      <div className="flex flex-wrap gap-2 px-4 pb-3 pl-14">
                        {n.images.map((id, index) => (
                          <a
                            key={id}
                            href={staffAlertImageUrl(id)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <img
                              src={staffAlertImageUrl(id)}
                              alt={`Sent with the alert, ${index + 1}`}
                              loading="lazy"
                              className="max-h-40 max-w-full rounded-md border object-contain"
                            />
                          </a>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <PushSettings />
      </PopoverContent>
    </Popover>
  );
}

const toastId = (n: Notification) => `notification-${n.id}`;

/**
 * Toasts each notification that arrives while RL One is open (live updates bring it in),
 * not those already there when the page loaded.
 */
function useArrivalToasts(
  notifications: ReadonlyArray<Notification> | undefined,
  open: (n: Notification) => void,
) {
  const newest = useRef<number | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    if (notifications === undefined) return;
    // Read in the bell, or on another device: its toast has done its job.
    for (const n of notifications) if (n.readAt !== null) toast.dismiss(toastId(n));
    const top = notifications[0]?.id ?? 0;
    if (newest.current === null) {
      newest.current = top;
      return;
    }
    const since = newest.current;
    newest.current = Math.max(since, top);
    for (const n of notifications.filter((x) => x.id > since && x.readAt === null).reverse()) {
      const { who, what, where } = headline(n);
      toast(`${who} ${what} ${where}`, {
        id: toastId(n),
        description:
          n.images.length === 0
            ? n.excerpt
            : `${n.excerpt} (${n.images.length === 1 ? "A picture is" : `${n.images.length} pictures are`} on the bell.)`,
        action: {
          label: n.path === "" ? "Mark read" : "Open",
          onClick: () => openRef.current(n),
        },
        ...(n.kind === "alert" ? { duration: Number.POSITIVE_INFINITY, closeButton: true } : {}),
      });
    }
  }, [notifications]);
}

/** The switch that sends this user's notifications to this device as well. */
function PushSettings() {
  const [availability] = useState<PushAvailability>(pushAvailability);
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const getSetup = useAtomSet(getPushSetupLookup, { mode: "promiseExit" });
  const subscribe = useAtomSet(subscribePushMutation, { mode: "promiseExit" });
  const unsubscribe = useAtomSet(unsubscribePushMutation, { mode: "promiseExit" });
  const sendTest = useAtomSet(sendTestPushMutation, { mode: "promiseExit" });

  useEffect(() => {
    if (availability !== "available") return;
    void currentSubscription().then((s) =>
      setOn(s !== null && window.Notification.permission === "granted"),
    );
  }, [availability]);

  if (availability === "unsupported") return null;
  if (availability === "install-first") {
    return (
      <div className="text-muted-foreground flex gap-2 border-t px-4 py-3 text-xs">
        <SmartphoneIcon className="mt-0.5 size-4 shrink-0" />
        <p>
          To get notifications on this iPhone or iPad, add RL One to your Home Screen: tap Share,
          then <span className="text-foreground font-medium">Add to Home Screen</span>, and open it
          from there.
        </p>
      </div>
    );
  }

  const turnOn = async () => {
    const setup = await getSetup({ payload: undefined });
    if (Exit.isFailure(setup)) {
      toast.error(describeExit(setup) ?? "Could not turn on notifications");
      return;
    }
    const result = await subscribeBrowser(setup.value.publicKey);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    const saved = await subscribe({ payload: result.subscription });
    if (Exit.isFailure(saved)) {
      toast.error(describeExit(saved) ?? "Could not turn on notifications");
      return;
    }
    setOn(true);
    const test = await sendTest({ payload: { endpoint: result.subscription.endpoint } });
    if (Exit.isSuccess(test) && !test.value.delivered) {
      toast.warning("Notifications are on, but the test didn't arrive. Try again later.");
    }
  };

  const turnOff = async () => {
    const endpoint = await unsubscribeBrowser();
    if (endpoint) await unsubscribe({ payload: { endpoint } });
    setOn(false);
  };

  const toggle = async (next: boolean) => {
    setBusy(true);
    try {
      await (next ? turnOn() : turnOff());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not change notifications");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-center justify-between gap-3 border-t px-4 py-3">
      <label htmlFor="push-switch" className="min-w-0 text-xs">
        <span className="text-foreground block font-medium">
          Notify me on this {isInstalledApp() ? "device" : "browser"}
        </span>
        <span className="text-muted-foreground">
          Even when RL One is closed. Each phone or computer is set separately.
        </span>
      </label>
      <Switch
        id="push-switch"
        checked={on === true}
        disabled={busy || on === null}
        onCheckedChange={(next) => void toggle(next)}
      />
    </div>
  );
}
