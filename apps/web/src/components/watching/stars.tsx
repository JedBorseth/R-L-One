import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import type { CommentKind } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { StarIcon } from "lucide-react";
import type { MouseEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { describeExit } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { setRecordWatchMutation, starsQuery, watchesKey } from "@/rpc/watching";

/*
 * Stars on the lists of orders, jobs and deliveries (docs/sales.md, "Following orders"). A star
 * is watching (docs/notifications.md): it watches the sales order the row belongs to, or a job
 * made for stock, the same as Watch on the record's page. Every list reads one `listStars`.
 */

/** What a row stands for: its sales order, or with none, its job. */
export interface StarRow {
  readonly orderNo: number | null;
  /** A row that is a job: someone may be watching the job itself as well as its order. */
  readonly jobNo?: number;
}

/** A record someone watches. */
export interface Watched {
  readonly kind: CommentKind;
  readonly key: string;
}

const order = (orderNo: number): Watched => ({ kind: "salesOrder", key: String(orderNo) });
const job = (jobNo: number): Watched => ({ kind: "job", key: String(jobNo) });
const keyOf = ({ kind, key }: Watched) => `${kind}:${key}`;

/** Stars just clicked, until the server's answer shows them: a click shows at once. */
const clickedAtom = Atom.make<ReadonlyMap<string, boolean>>(new Map()).pipe(Atom.keepAlive);
/** Long enough for `listStars` to come back after a click. */
const CLICKED_MS = 10_000;

const starredAtom = Atom.make((get): ReadonlySet<string> => {
  const stars = AsyncResult.getOrElse(get(starsQuery), () => undefined);
  const starred = new Set([
    ...(stars?.orderNos ?? []).map((n) => keyOf(order(n))),
    ...(stars?.jobNos ?? []).map((n) => keyOf(job(n))),
  ]);
  for (const [key, watching] of get(clickedAtom)) {
    if (watching) starred.add(key);
    else starred.delete(key);
  }
  return starred;
});

/** What a row may be starred through: its order, and for a job, the job. */
const recordsOf = ({ orderNo, jobNo }: StarRow): ReadonlyArray<Watched> => [
  ...(orderNo === null ? [] : [order(orderNo)]),
  ...(jobNo === undefined ? [] : [job(jobNo)]),
];

/** Whether the signed-in user starred a row. */
export function useStarred(): (row: StarRow) => boolean {
  const starred = useAtomValue(starredAtom);
  return (row) => recordsOf(row).some((record) => starred.has(keyOf(record)));
}

/** Watches some records, or stops: true once saved. A failure says why and puts the stars back. */
export function useSetStars() {
  const [, setClicked] = useAtom(clickedAtom);
  const save = useAtomSet(setRecordWatchMutation, { mode: "promiseExit" });
  return async (records: ReadonlyArray<Watched>, watching: boolean): Promise<boolean> => {
    const keys = records.map(keyOf);
    const forget = () =>
      setClicked((all) => new Map([...all].filter(([key]) => !keys.includes(key))));
    setClicked((all) => new Map([...all, ...keys.map((key) => [key, watching] as const)]));
    const exits = await Promise.all(
      records.map(({ kind, key }) =>
        save({ payload: { kind, key, watching }, reactivityKeys: [watchesKey] }),
      ),
    );
    const failed = exits.find(Exit.isFailure);
    if (failed) {
      forget();
      toast.error(describeExit(failed) ?? "Could not save. Try again.");
      return false;
    }
    setTimeout(forget, CLICKED_MS);
    return true;
  };
}

/** The tint and the bar down the left edge of a starred row; its star is filled as well. */
const STARRED_ROW =
  "bg-brand-soft/60 hover:bg-brand-soft [&>td:first-child]:shadow-[inset_3px_0_0_var(--brand)] print:bg-transparent print:[&>td:first-child]:shadow-none";

/** The props that highlight a row when it is starred; none otherwise. */
export const starredRowProps = (starred: boolean): { readonly className?: string } =>
  starred ? { className: STARRED_ROW, ...{ "data-starred": "true" } } : {};

/** The star itself: filled when `on`. */
export function StarMark({ on, className }: { readonly on: boolean; readonly className?: string }) {
  return (
    <StarIcon
      aria-hidden
      className={cn(on ? "text-brand fill-current" : "text-muted-foreground/70", className)}
    />
  );
}

/**
 * Stars a row of a list, or takes the star off, without opening the row. `name` says which
 * ("order 1234"). `through` names other records the row is followed through, which taking the
 * star off stops as well.
 */
export function StarButton({
  row,
  name,
  through = [],
  onStopped,
  className,
}: {
  readonly row: StarRow;
  readonly name: string;
  readonly through?: ReadonlyArray<Watched>;
  /** Called once the star is off, with what it stopped watching. */
  readonly onStopped?: (stopped: ReadonlyArray<Watched>) => void;
  readonly className?: string;
}) {
  const starred = useAtomValue(starredAtom);
  const set = useSetStars();
  const watched = recordsOf(row).filter((record) => starred.has(keyOf(record)));
  const on = watched.length > 0 || through.length > 0;
  const toggle = async (e: MouseEvent) => {
    // The row opens its record; the star must not.
    e.stopPropagation();
    if (!on) return void (await set(recordsOf(row).slice(0, 1), true));
    const records = [
      ...new Map([...watched, ...through].map((record) => [keyOf(record), record])).values(),
    ];
    if (await set(records, false)) onStopped?.(records);
  };
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-pressed={on}
      aria-label={`Star ${name}`}
      title={on ? "Starred: you follow this. Click to stop." : "Star to follow this to delivery"}
      className={cn(
        // A fingertip's reach around a small button, so it fits a compact row.
        "relative size-7 shrink-0 after:absolute after:-inset-1.5 compact:size-6 print:hidden",
        className,
      )}
      onClick={(e) => void toggle(e)}
    >
      <StarMark on={on} />
    </Button>
  );
}

/** The heading of a column of stars. */
export const starHeader = <span className="sr-only">Starred</span>;
