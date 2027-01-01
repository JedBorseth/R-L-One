import { useAtomValue } from "@effect/atom-react";
import {
  type ChangeHistoryEntry,
  type FieldChange,
  HISTORY_AREA_TABLES,
  HISTORY_KIND_PERMISSIONS,
  HISTORY_ROOT_TABLES,
  type HistoryArea,
  type HistoryKind,
  historyFieldLabel,
  historyTableLabel,
  unitChoice,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowRightIcon, HistoryIcon } from "lucide-react";
import { useState } from "react";
import { EmptyMessage } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { dateTime, formatDate } from "@/lib/format";
import { type HistorySource, historyAtom } from "@/rpc/history";

/**
 * "History" on a quote's page: who changed it and its lines, when, and each field before
 * and after (docs/change-history.md). Hidden from staff who can't open the record. Other
 * records show the same list on their History tab (`components/app/record-tabs.tsx`).
 */
export function HistoryButton({
  kind,
  recordKey,
  title,
}: {
  readonly kind: HistoryKind;
  /** The record as its page names it (a code, item number or document number). */
  readonly recordKey: string | number;
  /** The record's name, for the sheet's heading ("Order 1234"). */
  readonly title: string;
}) {
  const { can } = useAccess();
  if (!can(HISTORY_KIND_PERMISSIONS[kind])) return null;
  return <HistorySheet source={{ kind, key: String(recordKey) }} title={title} />;
}

/**
 * "History" on a Setup screen or a shared board: every change to what it sets, removed rows
 * included. Hidden from staff who can't open the screen.
 */
export function AreaHistoryButton({
  area,
  title,
  label,
}: {
  readonly area: HistoryArea;
  /** The screen's name, for the sheet's heading ("Machines"). */
  readonly title: string;
  /** What the button says, on a screen that already has a History of its own. */
  readonly label?: string;
}) {
  const { can } = useAccess();
  if (!can(HISTORY_AREA_TABLES[area].permission)) return null;
  return <HistorySheet source={{ area }} title={title} label={label} />;
}

function HistorySheet({
  source,
  title,
  label = "History",
}: {
  readonly source: HistorySource;
  readonly title: string;
  readonly label?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="outline" size="sm">
          <HistoryIcon />
          {label}
        </Button>
      </SheetTrigger>
      <SheetContent
        className="w-full gap-0 sm:max-w-xl"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <SheetHeader className="border-b px-6 py-5">
          <SheetTitle>{label}</SheetTitle>
          <SheetDescription>{title}: who changed what, newest first.</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          {open && <HistoryPage source={source} before={undefined} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** A record's changes, newest first, a page at a time. */
export function RecordHistory({
  kind,
  recordKey,
}: {
  readonly kind: HistoryKind;
  readonly recordKey: string;
}) {
  return <HistoryPage source={{ kind, key: recordKey }} before={undefined} />;
}

function HistoryPage({
  source,
  before,
}: {
  readonly source: HistorySource;
  readonly before: number | undefined;
}) {
  const result = useAtomValue(historyAtom(source, before));
  const [older, setOlder] = useState(false);
  return AsyncResult.builder(result)
    .onInitial(() => (
      <div className="grid gap-3">
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
      </div>
    ))
    .onFailure((cause) => <p className="text-destructive text-sm">{describeCause(cause)}</p>)
    .onSuccess((page) => {
      if (page.entries.length === 0 && before === undefined) {
        return (
          <EmptyMessage
            icon={HistoryIcon}
            title="No changes recorded"
            description="Changes made from now on show here."
          />
        );
      }
      return (
        <>
          <ol className="grid gap-3">
            {page.entries.map((entry) => (
              <HistoryEntry
                key={entry.id}
                entry={entry}
                rootTable={"kind" in source ? HISTORY_ROOT_TABLES[source.kind] : null}
              />
            ))}
          </ol>
          {page.nextBefore !== null &&
            (older ? (
              <div className="mt-3">
                <HistoryPage source={source} before={page.nextBefore} />
              </div>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                className="mt-3 w-full"
                onClick={() => setOlder(true)}
              >
                Show older changes
              </Button>
            ))}
        </>
      );
    })
    .render();
}

const verbs = { insert: "Added", update: "Changed", delete: "Removed" } as const;

/**
 * "Changed order", "Added line 3", "Removed contact Smith"; a line or job moved to another item
 * (`changeOrderLineItem`) reads "Switched line 3 from ZZ100 to ZZ100.1".
 */
const summary = (entry: ChangeHistoryEntry, rootTable: string | null) => {
  const own = entry.table === rootTable;
  // "Order line", but "BOL" and "PO line" as they are.
  const thing = historyTableLabel(entry.table).replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase());
  // A Setup list's row made before its name was kept goes by its code, never a row number.
  const id = /^(\d+|true)$/.test(entry.recordId) ? "" : entry.recordId;
  const name = entry.label ?? (rootTable === null ? id : "");
  const item = entry.fields.find((f) => f.field === "part_id");
  if (entry.action === "update" && item && !item.hidden && item.before && item.after) {
    const what = own ? "" : ` ${thing}${name ? ` ${name}` : ""}`;
    return `Switched${what} from ${item.before} to ${item.after}`;
  }
  const verb = own && entry.action === "insert" ? "Created" : verbs[entry.action];
  return own || !name ? `${verb} ${thing}` : `${verb} ${thing} ${name}`;
};

const actorOf = (entry: ChangeHistoryEntry) => {
  const who = entry.actorName ?? entry.actorId ?? "System (no one signed in)";
  return entry.viaAi ? `${who} via AI MCP` : who;
};

function HistoryEntry({
  entry,
  rootTable,
}: {
  readonly entry: ChangeHistoryEntry;
  /** The record's own table; null on a Setup screen, where every row is named. */
  readonly rootTable: string | null;
}) {
  const fields = entry.fields;
  return (
    <li className="rounded-md border px-3 py-2.5" data-testid="history-entry">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="text-sm font-medium">{summary(entry, rootTable)}</span>
        <time
          className="text-muted-foreground text-xs tabular-nums"
          dateTime={entry.at.toISOString()}
        >
          {dateTime(entry.at)}
        </time>
      </div>
      <div className="text-muted-foreground text-xs">{actorOf(entry)}</div>
      {fields.length > 0 &&
        (entry.action === "update" ? (
          <FieldList fields={fields} />
        ) : (
          <details className="mt-1.5 text-xs">
            <summary className="text-muted-foreground cursor-pointer select-none">
              {fields.length} {fields.length === 1 ? "field" : "fields"}
            </summary>
            <FieldList fields={fields} />
          </details>
        ))}
    </li>
  );
}

/** The columns that keep a unit by its code. */
const UNIT_FIELDS: ReadonlySet<string> = new Set(["unit_code", "price_unit_code", "price_unit"]);

/** A recorded value as staff read it: a day, a time or a unit as everywhere else, not as stored. */
export const historyText = (value: string, field = "") => {
  if (UNIT_FIELDS.has(field)) return unitChoice(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return formatDate(value);
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}(:?\d{2})?)$/.test(value)) {
    const at = new Date(value);
    if (!Number.isNaN(at.getTime())) return dateTime(at);
  }
  return value;
};

/**
 * A long value with no spaces (a quote's inputs, a partition's pieces) breaks anywhere rather
 * than widen the page: `break-words` alone leaves a flex item as wide as its longest word.
 */
function FieldList({ fields }: { readonly fields: ReadonlyArray<FieldChange> }) {
  return (
    <dl className="mt-1.5 grid grid-cols-[minmax(7rem,auto)_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs [overflow-wrap:anywhere]">
      {fields.map((f) => (
        <div key={f.field} className="contents">
          <dt className="text-muted-foreground min-w-0">{historyFieldLabel(f.field)}</dt>
          <dd className="flex min-w-0 flex-wrap items-center gap-1.5">
            {f.hidden ? (
              <span className="text-muted-foreground italic">changed (hidden)</span>
            ) : (
              <>
                {f.before !== null && (
                  <>
                    <span className="text-muted-foreground min-w-0 line-through">
                      {historyText(f.before, f.field)}
                    </span>
                    {f.after !== null && (
                      <ArrowRightIcon className="text-muted-foreground size-3" />
                    )}
                  </>
                )}
                {f.after !== null ? (
                  <span className="min-w-0">{historyText(f.after, f.field)}</span>
                ) : (
                  f.before === null && <span>—</span>
                )}
              </>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
