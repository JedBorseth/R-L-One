import { useAtomValue } from "@effect/atom-react";
import type { ItemFlag, ItemFlagColour } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { cn } from "@/lib/utils";
import { itemFlagsAtom } from "@/rpc/item-flags";

/**
 * Item flags (Setup > Item flags): coloured dots that say what kind of product an item is, the same
 * wherever it is listed.
 */

/** Solid, ringed so it reads on light and dark. */
export const ITEM_FLAG_DOT: Record<ItemFlagColour, string> = {
  yellow: "bg-yellow-400",
  orange: "bg-orange-500",
  red: "bg-red-600",
  pink: "bg-pink-400",
  purple: "bg-purple-600",
  blue: "bg-blue-600",
  sky: "bg-sky-400",
  teal: "bg-teal-500",
  green: "bg-green-600",
  lime: "bg-lime-400",
  brown: "bg-amber-800",
  grey: "bg-zinc-400",
};

const dotClass =
  "inline-block size-2.5 shrink-0 rounded-full ring-1 ring-black/25 dark:ring-white/40";

export function ItemFlagDot({
  flag,
  className,
}: {
  readonly flag: Pick<ItemFlag, "name" | "colour">;
  readonly className?: string | undefined;
}) {
  return (
    <span
      role="img"
      aria-label={flag.name}
      title={flag.name}
      className={cn(dotClass, ITEM_FLAG_DOT[flag.colour], className)}
    />
  );
}

/** In the setup's order; unknown ids (just deleted) are skipped. */
function useItemFlags(ids: ReadonlyArray<number> | undefined): ReadonlyArray<ItemFlag> {
  const result = useAtomValue(itemFlagsAtom);
  if (!ids || ids.length === 0 || !AsyncResult.isSuccess(result)) return [];
  const wanted = new Set(ids);
  return result.value.flags.filter((f) => wanted.has(f.id));
}

/** `box` is round them all, `each` round a dot and its name, if it has one. */
const LOOKS = {
  /** The name on hover. */
  dots: { box: "shrink-0 items-center gap-0.5 align-middle", each: null, dot: undefined },
  labelled: {
    box: "flex-wrap items-center gap-x-2 gap-y-1",
    each: "gap-1 text-muted-foreground text-xs",
    dot: undefined,
  },
  /** For a tablet, with no mouse to hover. */
  touch: {
    box: "flex-wrap items-center gap-2",
    each: "bg-card h-8 gap-2 rounded-lg border px-2.5 text-[0.95rem] font-medium",
    dot: "size-4",
  },
  /** For paper that may be black and white. */
  print: {
    box: "flex-wrap items-center gap-x-3 gap-y-0.5 [print-color-adjust:exact]",
    each: "gap-1 font-semibold",
    dot: "ring-black",
  },
};

/** A row's flags, from its `flagIds`; nothing at all (no gap) when it has none. */
export function ItemFlags({
  ids,
  labelled = false,
  variant = labelled ? "labelled" : "dots",
  className,
}: {
  readonly ids: ReadonlyArray<number> | undefined;
  readonly labelled?: boolean;
  readonly variant?: keyof typeof LOOKS;
  readonly className?: string;
}) {
  const flags = useItemFlags(ids);
  if (flags.length === 0) return null;
  const { box, each, dot } = LOOKS[variant];
  return (
    <span data-testid="item-flags" className={cn("inline-flex", box, className)}>
      {flags.map((f) =>
        each === null ? (
          <ItemFlagDot key={f.id} flag={f} />
        ) : (
          <span key={f.id} className={cn("inline-flex items-center", each)}>
            <ItemFlagDot flag={f} className={dot} />
            {f.name}
          </span>
        ),
      )}
    </span>
  );
}
