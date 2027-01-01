import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  ATTACHMENT_KINDS,
  type AttachmentKind,
  COMMENT_KIND_PERMISSIONS,
  type CommentKind,
  canViewAttachments,
  HISTORY_KIND_PERMISSIONS,
} from "@rl-one/domain";
import { useNavigate, useSearch } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useEffect, useRef } from "react";
import { Panel } from "@/components/app/page";
import { RecordFiles } from "@/components/app/record-files";
import { CommentThread, useLocationHash } from "@/components/comments/comment-thread";
import { RecordHistory } from "@/components/history/history-sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { WatchButton } from "@/components/watching/watch-button";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { recordTabCountsQuery } from "@/rpc/record-tabs";

/** One of a record page's own tabs. */
export interface RecordTab {
  /** What `?tab=` calls it; not documents, comments, history or notes. */
  readonly value: string;
  readonly label: string;
  /** How much it holds: more than 0 tints the tab. Left out for a tab that isn't a list. */
  readonly count?: number | undefined;
  /** Puts it after Documents instead of before. */
  readonly afterDocuments?: boolean | undefined;
  readonly content: ReactNode;
  /** Keeps it, out of sight, while another tab is open: it holds typing found nowhere else. */
  readonly keep?: boolean | undefined;
}

/** True when the address's `#` asks for the comments: `comments`, or `comment-12`. */
const linksToComments = (hash: string) => /^#?comments?(-\d+)?$/.test(hash);

/**
 * Opens a tab of the record page the user is on. The tab goes in the address in place of the
 * last one, so Back leaves the record, and Back from another page returns to the tab; any
 * `#comment-12` goes with it.
 */
export function useOpenRecordTab() {
  const navigate = useNavigate();
  return (tab: string | undefined) =>
    void navigate({
      to: ".",
      search: ((prev: Record<string, unknown>) => ({ ...prev, tab })) as never,
      hash: "",
      replace: true,
      resetScroll: false,
    });
}

const keepsFiles = (kind: CommentKind): kind is CommentKind & AttachmentKind =>
  (ATTACHMENT_KINDS as ReadonlyArray<string>).includes(kind);

/**
 * The tabs of a record page (docs/ui.md), under its header: the record's own (`tabs`, the
 * first being its main content), then its Documents, Comments, History and Notes. A tab with
 * something in it is tinted and shows how much; only the open tab's content is loaded. Tabs
 * the user may not see are left out. Beside them, whatever tab is open, is the button that
 * watches the record. A link to a comment (`#comment-12`, as a notification
 * opens) opens Comments. The page's route takes `?tab=` (`recordTab` in `lib/search-params.ts`).
 */
export function RecordTabs({
  kind,
  recordKey,
  tabs,
  documents,
  history,
  notes,
  wrapOnPhone = false,
}: {
  readonly kind: CommentKind;
  /** The record as its page names it (a code, an item number or a document number). */
  readonly recordKey: string | number;
  readonly tabs: ReadonlyArray<RecordTab>;
  /** Panels of the record's own to show on Documents above its files. */
  readonly documents?: ReactNode;
  /** Panels of the record's own to show on History above its changes. */
  readonly history?: ReactNode;
  /** The notes typed on the record, and how many there are; left out when it keeps none. */
  readonly notes?: { readonly count: number; readonly content: ReactNode } | undefined;
  /** On a phone, closer tabs that wrap instead of a row that scrolls: for a record with few. */
  readonly wrapOnPhone?: boolean;
}) {
  const key = String(recordKey);
  const { can } = useAccess();
  const openTab = useOpenRecordTab();
  const search = useSearch({ strict: false }) as { readonly tab?: string };
  const hash = useLocationHash();
  const countsQuery = recordTabCountsQuery(kind, key);
  const countsResult = useAtomValue(countsQuery);
  const refreshCounts = useAtomRefresh(countsQuery);
  const counts = AsyncResult.isSuccess(countsResult) ? countsResult.value : undefined;

  const all: ReadonlyArray<RecordTab> = [
    ...tabs.filter((t) => !t.afterDocuments),
    ...(keepsFiles(kind) && canViewAttachments(kind, can)
      ? [
          {
            value: "documents",
            label: "Documents",
            count: counts?.documents ?? undefined,
            content: (
              <>
                {documents}
                <RecordFiles kind={kind} recordKey={key} onUploaded={refreshCounts} />
              </>
            ),
          },
        ]
      : []),
    ...tabs.filter((t) => t.afterDocuments),
    ...(can(COMMENT_KIND_PERMISSIONS[kind])
      ? [
          {
            value: "comments",
            label: "Comments",
            count: counts?.comments ?? undefined,
            content: (
              <Panel
                title="Comments"
                description="Type @ to mention someone; they'll be notified."
                className="w-full max-w-3xl"
              >
                <CommentThread kind={kind} recordKey={key} watchButton={false} />
              </Panel>
            ),
          },
        ]
      : []),
    ...(can(HISTORY_KIND_PERMISSIONS[kind])
      ? [
          {
            value: "history",
            label: "History",
            content: (
              <>
                {history}
                <Panel
                  title="History"
                  description="Who changed what, newest first"
                  className="w-full max-w-3xl"
                >
                  <RecordHistory kind={kind} recordKey={key} />
                </Panel>
              </>
            ),
          },
        ]
      : []),
    ...(notes
      ? [{ value: "notes", label: "Notes", count: notes.count, content: notes.content }]
      : []),
  ];
  const first = all[0]?.value;
  const wanted = linksToComments(hash) ? "comments" : search.tab;
  const open = all.some((t) => t.value === wanted) ? wanted : first;

  // A phone shows only the first few tabs: bring the open one into view, without moving the page.
  // The counts widen the tabs as they arrive, and the Watch button beside them narrows the row,
  // so it is looked at again then.
  const widths = all.map((t) => t.count ?? "").join();
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = row.current;
    if (!box) return;
    const showOpenTab = () => {
      const tab = box.querySelector<HTMLElement>(`[data-tab="${open}"]`);
      if (!tab) return;
      const outer = box.getBoundingClientRect();
      const at = tab.getBoundingClientRect();
      if (at.left < outer.left) box.scrollLeft += at.left - outer.left;
      else if (at.right > outer.right) box.scrollLeft += at.right - outer.right;
    };
    showOpenTab();
    const resized = new ResizeObserver(showOpenTab);
    resized.observe(box);
    return () => resized.disconnect();
  }, [open, widths]);

  // On a customer or supplier the tabs sit under its figures, off a phone's first screen: a link
  // to a tab goes down to it. A link to a comment scrolls to the comment itself.
  const linked = useRef(open !== first && !linksToComments(hash));
  useEffect(() => {
    if (!linked.current || !row.current) return;
    linked.current = false;
    if (row.current.getBoundingClientRect().top > window.innerHeight / 2) {
      row.current.scrollIntoView({ block: "start" });
    }
  }, []);

  if (open === undefined) return null;
  return (
    <Tabs
      value={open}
      onValueChange={(tab) => openTab(tab === first ? undefined : tab)}
      className="min-w-0 gap-6"
    >
      <div className="flex items-center gap-2 border-b">
        <div
          ref={row}
          className="-ml-1 min-w-0 flex-1 scroll-mt-16 overflow-x-auto overflow-y-hidden px-1 [scrollbar-width:none] sm:overflow-visible"
        >
          {/*
            Every tab in view: on a phone the row scrolls, wider it wraps onto another line, in
            compact view too, as nothing on an office screen scrolls sideways.
          */}
          <TabsList
            variant="line"
            aria-label="Parts of this record"
            className={cn(
              "h-11 gap-1 p-0 py-1 compact:h-9 sm:h-auto! sm:flex-wrap sm:justify-start sm:gap-y-2 sm:*:h-9! compact:gap-y-1 compact:*:h-5!",
              wrapOnPhone &&
                "max-sm:h-auto! max-sm:flex-wrap max-sm:justify-start max-sm:gap-x-0 max-sm:*:h-9! max-sm:*:px-1.5 max-sm:*:text-[13px]",
            )}
          >
            {all.map((tab) => (
              <RecordTabTrigger key={tab.value} tab={tab} />
            ))}
          </TabsList>
        </div>
        {can(COMMENT_KIND_PERMISSIONS[kind]) && (
          <WatchButton kind={kind} recordKey={key} iconOnPhone />
        )}
      </div>
      {all.map((tab) => (
        <TabsContent
          key={tab.value}
          value={tab.value}
          data-tab-panel={tab.value}
          {...(tab.keep && { forceMount: true, hidden: tab.value !== open })}
          className="flex min-w-0 flex-col gap-6"
        >
          {tab.content}
        </TabsContent>
      ))}
    </Tabs>
  );
}

function RecordTabTrigger({ tab }: { readonly tab: RecordTab }) {
  const filled = tab.count !== undefined && tab.count > 0;
  const count = filled ? formatInteger(tab.count) : "";
  return (
    <TabsTrigger
      value={tab.value}
      data-tab={tab.value}
      data-filled={filled || undefined}
      aria-label={filled ? `${tab.label}, ${count}` : tab.label}
      className={cn(
        "flex-none px-2.5 group-data-[orientation=horizontal]/tabs:after:bottom-[-5px]",
        // The line variant clears its tabs' backgrounds, so the tint has to say so as loudly.
        filled &&
          "text-brand-ink hover:text-brand-ink data-[state=active]:text-brand-ink group-data-[variant=line]/tabs-list:bg-brand-soft group-data-[variant=line]/tabs-list:data-[state=active]:bg-brand-soft",
        filled &&
          "dark:text-brand-ink dark:hover:text-brand-ink dark:data-[state=active]:text-brand-ink dark:group-data-[variant=line]/tabs-list:data-[state=active]:bg-brand-soft",
      )}
    >
      {tab.label}
      {filled && <span className="text-[11px] font-semibold tabular">{count}</span>}
    </TabsTrigger>
  );
}
