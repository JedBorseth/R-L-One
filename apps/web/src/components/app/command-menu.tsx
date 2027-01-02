import { useAtomValue } from "@effect/atom-react";
import type { GlobalSearchInput, GlobalSearchResult, SearchHit, SearchKind } from "@rl-one/domain";
import { useLocation, useMatch, useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { BookOpenIcon, LoaderCircleIcon } from "lucide-react";
import { type KeyboardEvent, memo, type ReactNode, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { answersInTitle, searchHelp, useHelpIndex } from "@/components/help/help-pages";
import { showHelp } from "@/components/help/help-store";
import { StatusBadge } from "@/components/status-badge";
import {
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import { useSidebar } from "@/components/ui/sidebar";
import { useSettled } from "@/hooks/use-settled";
import { setPreviewRole } from "@/lib/access";
import { useCountEmptySearch } from "@/lib/analytics";
import { useCompactView } from "@/lib/compact-view";
import { celebrate } from "@/lib/confetti";
import { formatDate } from "@/lib/format";
import { useTheme } from "@/lib/theme";
import { globalSearchAtom } from "@/rpc/search";
import type { SessionUser } from "@/server/session";
import { type AppAction, appActionsFor } from "./app-actions";
import {
  groupByKind,
  isSearchable,
  matchAppActions,
  matchCreates,
  matchScreens,
  meantBy,
  parseSearch,
} from "./command-search";
import { allowedCreateCommands, type CreateCommand, type CreateDialogId } from "./create-commands";
import { CreateDialog } from "./create-dialogs";
import {
  appActionId,
  createId,
  habitsFirst,
  habitsIn,
  MAX_MOST_USED,
  readMenuUsage,
  recordUse,
  screenId,
} from "./menu-usage";
import { type NavItem, visibleNavSections } from "./nav";
import { showNotificationSettings } from "./notification-settings-store";
import { Code } from "./page";
import { openableRecents, type RecentRecord, readRecents, rememberRecord } from "./recent-records";
import { recordKinds } from "./record-kinds";
import { SaveMarathon } from "./save-marathon";

const noSearch = Atom.make(AsyncResult.initial<GlobalSearchResult, never>());

/**
 * The records matching the typed text, looked up once typing pauses. While a newer search is
 * on its way the last results stay on screen, marked `pending`: they answer other text, so
 * the menu dims them and won't open them.
 */
function useRecordSearch(wanted: GlobalSearchInput | null) {
  const settled = useSettled(wanted, 120);
  const result = useAtomValue(settled ? globalSearchAtom(settled) : noSearch);
  const [shown, setShown] = useState<{ key: string; value: GlobalSearchResult } | null>(null);

  const key = wanted && JSON.stringify(wanted);
  const settledKey = settled && JSON.stringify(settled);
  const found = Option.getOrUndefined(AsyncResult.value(result));
  const answered = key !== null && key === settledKey;
  const failed = answered && !found && AsyncResult.isFailure(result) && !result.waiting;
  if (key === null || failed) {
    if (shown !== null) setShown(null);
  } else if (answered && found && (shown?.key !== key || shown.value !== found)) {
    setShown({ key, value: found });
  }

  return {
    hits: shown?.value.hits ?? [],
    approximate: shown?.value.approximate ?? false,
    /** Tells one search's rows from the next's. */
    searchKey: shown?.key ?? "",
    pending: key !== null && shown?.key !== key && !failed,
    failed,
  };
}

/** A record's date. A sales order has two: the day it was ordered, and when what is left is next due. */
const dateNote = (
  kind: SearchKind,
  { date, dueOn }: Partial<Pick<SearchHit, "date" | "dueOn">>,
): string => {
  if (!date) return "";
  if (kind === "order") {
    return `Ordered ${formatDate(date)}${dueOn ? ` · Due ${formatDate(dueOn)}` : ""}`;
  }
  return kind === "job" ? `Due ${formatDate(date)}` : formatDate(date);
};

/** A record on two lines: number, name and status over what else tells it apart. */
function RecordRow({
  record,
  value,
  disabled = false,
  onSelect,
}: {
  readonly record: RecentRecord & Partial<Pick<SearchHit, "date" | "dueOn" | "status">>;
  readonly value: string;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
}) {
  const { icon: Icon, statusKind } = recordKinds[record.kind];
  return (
    <CommandItem value={value} disabled={disabled} onSelect={onSelect} className="py-2!">
      <Icon />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          {record.number && <Code className="max-w-1/2 shrink-0 truncate">{record.number}</Code>}
          <span className="truncate">{record.title}</span>
        </div>
        {(record.subtitle || record.date) && (
          <div className="text-muted-foreground flex gap-2 text-xs">
            {record.subtitle && <span className="truncate">{record.subtitle}</span>}
            {record.date && <span className="shrink-0">{dateNote(record.kind, record)}</span>}
          </div>
        )}
      </div>
      {record.status && <StatusBadge status={record.status} kind={statusKind} />}
    </CommandItem>
  );
}

const copyLink = async () => {
  try {
    await navigator.clipboard.writeText(window.location.href);
    toast.success("Link copied");
  } catch {
    toast.error("Couldn't copy: your browser blocked the clipboard");
  }
};

function useAppAction(onSignOut: () => void, onSave: () => void) {
  const { setPreference } = useTheme();
  const { toggleSidebar } = useSidebar();
  const { compact, setCompact } = useCompactView();
  return ({ run }: AppAction) => {
    switch (run.do) {
      case "theme":
        return setPreference(run.preference);
      case "toggle-sidebar":
        return toggleSidebar();
      case "toggle-compact":
        return setCompact(!compact);
      case "notification-settings":
        return showNotificationSettings("settings");
      case "help":
        return showHelp({ at: "screen" });
      case "copy-link":
        return void copyLink();
      case "celebrate":
        return void celebrate(run.celebration);
      case "preview":
        return setPreviewRole(run.role);
      case "save":
        return onSave();
      case "sign-out":
        return onSignOut();
    }
  };
}

/** Rows under a heading; nothing when there are none. */
function Group({
  heading,
  rows,
}: {
  readonly heading: string;
  readonly rows: ReadonlyArray<ReactNode>;
}) {
  return rows.length > 0 && <CommandGroup heading={heading}>{rows}</CommandGroup>;
}

/** A create form to open, and the customer to start it for. */
interface CreateRequest {
  readonly id: CreateDialogId;
  readonly customerCode: string | undefined;
}

/**
 * The menu inside the open dialog, so closing it forgets what was typed. Opened empty, it starts
 * with what this user uses most (`menu-usage.ts`); those rows leave their own groups.
 *
 * The highlight is cmdk's own, and these rules keep Enter predictable:
 *
 * - Typing highlights the first row. Screens, then "New …" actions, are listed above every
 *   record, so results coming in later take the highlight only when nothing has it.
 * - Results for other text than what is typed are disabled. An Enter pressed then is kept: once
 *   the right ones arrive it opens the record it was meant for (`meantBy`). Another key, a click
 *   or more typing takes it back. Each search's rows have their own keys: cmdk gives the
 *   highlight to rows that mount, not to ones that stop being disabled.
 * - Help pages and the app's own actions (theme, sign out) come after the records and wait for
 *   them, or one could take the highlight from the first record. An action typed in full
 *   ("logout") is certain, so it goes with the "New …" actions.
 */
const CommandMenuBody = memo(function CommandMenuBody({
  user,
  onClose,
  onCreate,
  onSave,
  onSignOut,
}: {
  readonly user: SessionUser;
  readonly onClose: () => void;
  readonly onCreate: (request: CreateRequest) => void;
  readonly onSave: () => void;
  readonly onSignOut: () => void;
}) {
  const navigate = useNavigate();
  const runAppAction = useAppAction(onSignOut, onSave);
  // The customer whose page is behind the menu.
  const customerCode = useMatch({
    from: "/_staff/customers/$code",
    shouldThrow: false,
    select: (match) => match.params.code,
  });
  const [search, setSearch] = useState("");
  const [recents] = useState(() => openableRecents(readRecents(user.id), user.permissions));
  // Read once, like the recents, so nothing moves while the menu is open.
  const [habits] = useState(() => habitsIn(readMenuUsage(user.id), Date.now()));
  const pathname = useLocation({ select: (location) => location.pathname });
  const [openedOn] = useState(pathname);

  const { typed, query, kinds } = parseSearch(search);
  const { hits, approximate, searchKey, pending, failed } = useRecordSearch(
    isSearchable(query) ? { query, ...(kinds ? { kinds } : {}) } : null,
  );
  /** What was typed when Enter was pressed ahead of its results. */
  const [early, setEarly] = useState<string | null>(null);
  const waiting = early !== null && early === search && pending;
  const sections = visibleNavSections(user);
  const allScreens = sections.flatMap((section) => section.items);
  const creates = allowedCreateCommands(user.permissions);
  const appActions = appActionsFor(user);
  // Of equally good matches, the one used most comes first.
  const screens = matchScreens(typed, habitsFirst(allScreens, habits, screenId));
  const matchedCreates = matchCreates(typed, habitsFirst(creates, habits, createId));
  const matchedApp = matchAppActions(typed, habitsFirst(appActions, habits, appActionId));
  const groups = approximate
    ? [["Similar names", hits] as const]
    : groupByKind(hits).map(([kind, found]) => [recordKinds[kind].heading, found] as const);

  const run = (action: () => void) => {
    onClose();
    action();
  };
  const openRecord = (record: RecentRecord) =>
    run(() => {
      rememberRecord(user.id, record);
      void recordKinds[record.kind].open(navigate, record);
    });
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (["Control", "Meta", "Shift", "Alt"].includes(event.key)) return;
    if (event.key !== "Enter") return setEarly(null);
    const row = event.currentTarget
      .closest("[cmdk-root]")
      ?.querySelector('[cmdk-item][aria-selected="true"]:not([aria-disabled="true"])');
    if (pending && !row && !event.repeat) setEarly(search);
  };
  useEffect(() => {
    if (early === null) return;
    const takeBack = () => setEarly(null);
    window.addEventListener("pointerdown", takeBack, true);
    return () => window.removeEventListener("pointerdown", takeBack, true);
  }, [early]);
  useEffect(() => {
    if (early === null || waiting) return;
    setEarly(null);
    const meant = early === search && !failed && !approximate ? meantBy(query, hits) : undefined;
    if (meant) openRecord(meant);
  });
  const screenRow = (item: NavItem) => (
    <CommandItem
      key={item.to}
      value={screenId(item)}
      onSelect={() => run(() => void navigate({ to: item.to }))}
    >
      <item.icon />
      {item.title}
    </CommandItem>
  );

  const createRow = (command: CreateCommand) => {
    const { opens, takesCustomer } = command;
    const customer = takesCustomer ? customerCode : undefined;
    return (
      <CommandItem
        key={command.title}
        value={createId(command)}
        onSelect={() =>
          run(() => {
            recordUse(user.id, createId(command));
            if ("dialog" in opens) onCreate({ id: opens.dialog, customerCode: customer });
            else void navigate({ to: opens.page, search: customer ? { customer } : {} });
          })
        }
      >
        <command.icon />
        {command.title}
        {customer && <span className="text-muted-foreground">for {customer}</span>}
      </CommandItem>
    );
  };
  const appRow = (action: AppAction) => (
    <CommandItem
      key={action.title}
      value={appActionId(action)}
      onSelect={() =>
        run(() => {
          // Never favourites: opening the menu and pressing Enter must not sign anyone out or
          // reload the page as another role, nor throw confetti.
          if (!["sign-out", "preview", "celebrate", "save"].includes(action.run.do)) {
            recordUse(user.id, appActionId(action));
          }
          runAppAction(action);
        })
      }
    >
      <action.icon />
      {action.title}
      {action.shortcut && <CommandShortcut aria-hidden>{action.shortcut}</CommandShortcut>}
    </CommandItem>
  );

  // This user's favourites, but for the screen they are already on.
  const mostUsed = habits
    .flatMap((id) => {
      const screen = allScreens.find((item) => screenId(item) === id);
      if (screen) return screen.to === openedOn ? [] : [{ id, row: screenRow(screen) }];
      const create = creates.find((command) => createId(command) === id);
      if (create) return [{ id, row: createRow(create) }];
      const action = appActions.find((a) => appActionId(a) === id);
      return action ? [{ id, row: appRow(action) }] : [];
    })
    .slice(0, MAX_MOST_USED);
  /** The entries of one of the groups below "Most used", without those listed there. */
  const others = <E,>(entries: ReadonlyArray<E>, idOf: (entry: E) => string) =>
    entries.filter((entry) => !mostUsed.some(({ id }) => id === idOf(entry)));
  const appRows =
    typed === ""
      ? others(appActions, appActionId).filter((action) => !action.searchOnly)
      : pending
        ? []
        : matchedApp.others;

  const helpIndex = useHelpIndex(typed.length >= 3);
  // By everything typed: in "return goods to a supplier" the first word is no prefix.
  const helpFound =
    pending || typed.length < 3 || typeof helpIndex !== "object"
      ? []
      : searchHelp(helpIndex.value, typed, 4);

  // A task named in full comes before the records that only share a word with it.
  const helpFirst = helpFound[0] !== undefined && answersInTitle(helpFound[0], typed);
  const helpGroup = (
    <Group
      heading="Help"
      rows={helpFound.map(({ path, title }) => (
        <CommandItem
          key={path}
          value={`help ${path}`}
          onSelect={() => run(() => showHelp({ at: "page", path }))}
        >
          <BookOpenIcon />
          {title}
        </CommandItem>
      ))}
    />
  );

  const nothingListed =
    typed !== "" &&
    [screens, matchedCreates, matchedApp.named, hits, helpFound, appRows].every(
      (rows) => rows.length === 0,
    );
  useCountEmptySearch("command menu", nothingListed && !pending && !failed && isSearchable(query));
  const message = failed
    ? "Couldn't search records. Screens and actions still work."
    : !nothingListed
      ? null
      : pending
        ? "Searching records…"
        : isSearchable(query)
          ? "Nothing matches."
          : "Keep typing to search records.";

  return (
    <>
      <CommandInput
        placeholder="Search screens, actions, orders, customers…"
        // The longest query the server takes.
        maxLength={100}
        value={search}
        onValueChange={setSearch}
        onKeyDown={onKeyDown}
      />
      <CommandList className="max-h-[min(60dvh,28rem)]">
        {typed === "" ? (
          <>
            <Group heading="Most used" rows={mostUsed.map(({ row }) => row)} />
            <Group
              heading="Recent"
              rows={recents.map((record) => (
                <RecordRow
                  key={`${record.kind} ${record.key}`}
                  value={`recent ${record.kind} ${record.key}`}
                  record={record}
                  onSelect={() => openRecord(record)}
                />
              ))}
            />
            <Group heading="Actions" rows={others(creates, createId).map(createRow)} />
            {sections.map(({ label, items }) => (
              <Group key={label} heading={label} rows={others(items, screenId).map(screenRow)} />
            ))}
          </>
        ) : (
          <>
            <Group heading="Screens" rows={screens.map(screenRow)} />
            <Group
              heading="Actions"
              rows={[...matchedCreates.map(createRow), ...matchedApp.named.map(appRow)]}
            />
            {helpFirst && helpGroup}
            {groups.map(([heading, found]) => (
              <Group
                key={heading}
                heading={heading}
                rows={found.map((hit) => (
                  <RecordRow
                    key={`${searchKey} ${hit.kind} ${hit.key}`}
                    value={`${hit.kind} ${hit.key}`}
                    record={hit}
                    disabled={pending}
                    onSelect={() => openRecord(hit)}
                  />
                ))}
              />
            ))}
          </>
        )}
        <Group heading="RL One" rows={appRows.map(appRow)} />
        {!helpFirst && helpGroup}
      </CommandList>
      <div
        role="status"
        className="text-muted-foreground text-center text-sm not-empty:px-3 not-empty:py-6"
      >
        {message}
      </div>
      <div className="text-muted-foreground flex h-8 shrink-0 items-center gap-2 border-t px-3 text-xs">
        <span className="truncate" aria-live="polite">
          {waiting ? (
            "Opens as soon as it is found"
          ) : kinds ? (
            <>
              Only{" "}
              <span className="text-foreground font-medium">
                {kinds.map((kind) => recordKinds[kind].heading.toLowerCase()).join(" and ")}
              </span>
            </>
          ) : (
            "Find one kind: “inv 1042”, “po 88”, “customer acme”"
          )}
        </span>
        {pending && <LoaderCircleIcon aria-hidden className="ml-auto size-3.5 animate-spin" />}
      </div>
    </>
  );
});

/** The ⌘K dialog: go to a screen, find a record, start a new one, or run one of the app's actions. */
export default function CommandMenuDialog({
  open,
  onOpenChange,
  user,
  onSignOut,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Only what this user's permissions open is listed. */
  readonly user: SessionUser;
  readonly onSignOut: () => void;
}) {
  // The last form asked for stays mounted while it closes, so it can animate out.
  const [creating, setCreating] = useState<CreateRequest | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  // Stable, so the memoised list doesn't redraw every row while the dialog animates closed.
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  const create = useCallback((request: CreateRequest) => {
    setCreating(request);
    setCreateOpen(true);
  }, []);
  const save = useCallback(() => setSaving(true), []);
  return (
    <>
      <CommandDialog
        open={open}
        onOpenChange={onOpenChange}
        title="Jump to"
        description="Search screens, actions, and records by number, name or reference"
        // Filtered and ordered in `command-search.ts`: cmdk's scorer matches scattered letters.
        shouldFilter={false}
        // Held from the top, so the input stays put as results change the height.
        className="top-[10dvh] translate-y-0"
      >
        <CommandMenuBody
          user={user}
          onClose={close}
          onCreate={create}
          onSave={save}
          onSignOut={onSignOut}
        />
      </CommandDialog>
      <SaveMarathon open={saving} onOpenChange={setSaving} />
      {creating && (
        <CreateDialog
          id={creating.id}
          customerCode={creating.customerCode}
          open={createOpen}
          onOpenChange={setCreateOpen}
        />
      )}
    </>
  );
}
