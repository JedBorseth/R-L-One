import { useAtomValue } from "@effect/atom-react";
import type { RpcName } from "@rl-one/domain";
import { Link, type LinkProps, useRouteContext } from "@tanstack/react-router";
import type { Column, RowData } from "@tanstack/react-table";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { ArrowRightIcon, type LucideIcon } from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";
import { Panel, StatusBadge } from "@/components/app/page";
import { DataTableColumnHeader } from "@/components/data-table/data-table";
import type { DataTableFeatures } from "@/components/data-table/features";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";

/** What the dashboard's panels are made of. */

/**
 * The value of a loaded result (kept while it refreshes), or undefined while loading. Null
 * when the user may not call the query: the panels built from it are left out.
 */
export const loaded = <A, E>(result: AsyncResult.AsyncResult<A, E>): A | undefined =>
  AsyncResult.isSuccess(result) ? result.value : undefined;

/** A panel's query, sent only when the user may call it (and the panel wants it). */
export function usePanelQuery<A, E>(
  rpc: RpcName,
  query: () => Atom.Atom<AsyncResult.AsyncResult<A, E>>,
  wanted = true,
) {
  const { canCall } = useAccess();
  return useAtomValue(queryIf(wanted && canCall(rpc), query));
}

export interface QueryPanelProps<A, E> extends Omit<ComponentProps<typeof Panel>, "children"> {
  readonly result: AsyncResult.AsyncResult<A | null, E>;
  readonly loading?: ReactNode;
  readonly children: (data: A) => ReactNode;
}

/** A panel of what its query answers; nothing at all for someone who may not call it. */
export function QueryPanel<A, E>({
  result,
  loading = <ChartSkeleton />,
  children,
  ...panel
}: QueryPanelProps<A, E>) {
  const data = loaded(result);
  if (data === null) return null;
  return (
    <Panel {...panel}>
      {AsyncResult.isFailure(result) ? (
        <PanelFailed />
      ) : data === undefined ? (
        loading
      ) : (
        children(data)
      )}
    </Panel>
  );
}

/** A panel whose query failed: the rest of the dashboard still shows. */
export const PanelFailed = () => (
  <p className="text-critical-ink py-6 text-center text-sm">
    This couldn't load. Try reloading the page.
  </p>
);

export function ChartSkeleton({ className }: { readonly className?: string | undefined }) {
  return (
    <Skeleton
      role="status"
      aria-busy="true"
      aria-label="Loading"
      className={cn("h-56 w-full", className)}
    />
  );
}

/** Nothing to do here. */
export function AllClear({
  height = "h-40",
  children,
}: {
  readonly height?: string;
  readonly children: ReactNode;
}) {
  return (
    <div className={`flex ${height} flex-col items-center justify-center gap-2 text-center`}>
      <StatusBadge tone="success">All clear</StatusBadge>
      <p className="text-muted-foreground text-sm">{children}</p>
    </div>
  );
}

/** A panel's way to the whole list. */
export function ViewAll({
  children = "View all",
  ...link
}: LinkProps & { readonly children?: string }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="text-muted-foreground -mr-2 h-7 gap-1 px-2"
      asChild
    >
      <Link {...link}>
        {children}
        <ArrowRightIcon className="size-3.5" />
      </Link>
    </Button>
  );
}

export const panelRow =
  "hover:bg-muted/60 flex items-baseline gap-2 rounded-md px-2 py-1.5 text-sm";

/** A short list, each row a link. */
export function PanelList<T>({
  label,
  rows,
  rowKey,
  link,
  className,
  children,
}: {
  readonly label?: string;
  readonly rows: ReadonlyArray<T>;
  readonly rowKey: (row: T) => string | number;
  readonly link: (row: T) => LinkProps;
  readonly className?: string;
  readonly children: (row: T) => ReactNode;
}) {
  return (
    <ul className="-mx-2" aria-label={label}>
      {rows.map((row) => (
        <li key={rowKey(row)}>
          <Link {...link(row)} className={cn(panelRow, className)}>
            {children(row)}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** A figure with what it is over it and a word about it under it, in a `dl`. */
export function Figure({
  label,
  value,
  detail,
  className,
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly detail: ReactNode;
  readonly className?: string | false;
}) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs font-medium">{label}</dt>
      <dd className={cn("mt-1 text-2xl font-semibold tracking-tight tabular", className)}>
        {value}
      </dd>
      <dd className="text-muted-foreground mt-0.5 text-xs">{detail}</dd>
    </div>
  );
}

/** How much waits at a step, opening the list of it. */
export function QueueTile({
  link,
  label,
  name = label,
  detail,
  icon: Icon,
  count,
}: {
  readonly link: LinkProps;
  readonly label: string;
  /** What a screen reader calls it, where the label alone doesn't say. */
  readonly name?: string;
  readonly detail: string;
  readonly icon: LucideIcon;
  readonly count: number;
}) {
  return (
    <li>
      <Link
        {...link}
        aria-label={`${name}: ${formatInteger(count)}`}
        className="hover:bg-muted/60 group flex h-full items-start gap-3 rounded-lg border p-3 transition-colors"
      >
        <span
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-lg",
            count > 0 ? "bg-warning-soft text-warning-ink" : "bg-muted text-muted-foreground",
          )}
        >
          <Icon className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2">
            <span
              className={cn(
                "text-xl font-semibold tracking-tight tabular",
                count === 0 && "text-muted-foreground",
              )}
            >
              {formatInteger(count)}
            </span>
            <ArrowRightIcon className="text-muted-foreground size-3.5 opacity-0 transition-opacity group-hover:opacity-100" />
          </span>
          {/* Labels wrap: five across at 1440 wide is too narrow for "Orders to acknowledge". */}
          <span className="block text-sm leading-snug font-medium">{label}</span>
          <span className="text-muted-foreground block text-xs">{detail}</span>
        </span>
      </Link>
    </li>
  );
}

/** A table column's heading, which is also its name. */
export const headed = <Meta extends object>(title: string, meta?: Meta) => ({
  header: <T extends RowData, V>({ column }: { column: Column<DataTableFeatures, T, V> }) => (
    <DataTableColumnHeader column={column} title={title} />
  ),
  meta: { label: title, ...(meta as Meta) },
});

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${formatInteger(count)} ${count === 1 ? one : many}`;

/* Storage can be blocked, so every access may throw: the page works without remembering. */
export const readStored = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
export const store = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {}
};

/** Which of two things a panel shows, kept in this browser per user. */
export function useRemembered<T extends string>(panel: string, usual: T, other: T) {
  const { user } = useRouteContext({ from: "/_staff" });
  const key = `rl-one:${panel}:${user.id}`;
  const [chosen, setChosen] = useState<T>(() => (readStored(key) === other ? other : usual));
  const choose = (next: T) => {
    setChosen(next);
    store(key, next);
  };
  return [chosen, choose] as const;
}
