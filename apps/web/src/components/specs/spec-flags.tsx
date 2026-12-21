import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { MAX_FLAGS_PER_ITEM, type QuoteTypeId } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { FlagIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ItemFlagDot, ItemFlags } from "@/components/item-flags";
import { quoteTypeTitle } from "@/components/quotes/editor/badges";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { itemFlagsAtom, itemFlagsKey, setSpecFlagsMutation, specFlagsAtom } from "@/rpc/item-flags";

/**
 * An item's flags on its page heading (Setup > Item flags): the ones its type gives it and its
 * own, named. Staff who edit items can add or take off the item's own flags; its type's flags
 * are changed on Setup > Item flags.
 */
export function SpecFlags({ specNo }: { readonly specNo: string }) {
  const result = useAtomValue(specFlagsAtom(specNo));
  const canEdit = useAccess().canCall("setSpecFlags");
  if (!AsyncResult.isSuccess(result)) return null;
  const flags = result.value;
  const ids = [...new Set([...flags.typeFlagIds, ...flags.extraFlagIds])];
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <ItemFlags ids={ids} labelled />
      {canEdit && (
        <SpecFlagsEditor
          specNo={specNo}
          itemType={flags.itemType}
          typeFlagIds={flags.typeFlagIds}
          extraFlagIds={flags.extraFlagIds}
        />
      )}
    </span>
  );
}

function SpecFlagsEditor({
  specNo,
  itemType,
  typeFlagIds,
  extraFlagIds,
}: {
  readonly specNo: string;
  readonly itemType: QuoteTypeId | null;
  readonly typeFlagIds: ReadonlyArray<number>;
  readonly extraFlagIds: ReadonlyArray<number>;
}) {
  const setup = useAtomValue(itemFlagsAtom);
  const save = useAtomSet(setSpecFlagsMutation, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const flags = AsyncResult.isSuccess(setup) ? setup.value.flags : [];

  const toggle = async (id: number) => {
    const next = extraFlagIds.includes(id)
      ? extraFlagIds.filter((f) => f !== id)
      : [...extraFlagIds, id];
    if (next.length > MAX_FLAGS_PER_ITEM) {
      toast.error(`An item can have at most ${MAX_FLAGS_PER_ITEM} flags of its own`);
      return;
    }
    setBusy(true);
    const exit = await save({ payload: { specNo, flagIds: next }, reactivityKeys: [itemFlagsKey] });
    setBusy(false);
    if (Exit.isFailure(exit)) toast.error(describeExit(exit) ?? "Could not save the flags");
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="h-6 px-1.5 text-muted-foreground text-xs">
          <FlagIcon className="size-3.5" />
          Flags
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72">
        <PopoverHeader>
          <PopoverTitle>Item flags</PopoverTitle>
          <PopoverDescription>
            {itemType === null
              ? "Nothing says what type this item is, so it has only the flags given here."
              : `As ${quoteTypeTitle(itemType)} it takes that type's flags (Setup › Item flags). Add more of its own here.`}
          </PopoverDescription>
        </PopoverHeader>
        <fieldset className="mt-3 grid gap-1" aria-label="This item's own flags">
          {flags.map((f) => {
            const fromType = typeFlagIds.includes(f.id);
            const own = extraFlagIds.includes(f.id);
            const on = fromType || own;
            return (
              <Button
                key={f.id}
                type="button"
                size="sm"
                variant={on ? "secondary" : "ghost"}
                aria-pressed={on}
                disabled={busy || (fromType && !own)}
                className={cn("h-7 justify-start gap-2", !on && "text-muted-foreground")}
                onClick={() => void toggle(f.id)}
              >
                <ItemFlagDot flag={f} className={cn(!on && "opacity-40")} />
                {f.name}
                {fromType && !own && (
                  <span className="ml-auto text-muted-foreground text-xs">from its type</span>
                )}
              </Button>
            );
          })}
          {flags.length === 0 && (
            <p className="text-muted-foreground text-sm">
              No flags yet:{" "}
              <Link to="/setup/item-flags" className="underline">
                add them on Setup › Item flags
              </Link>
              .
            </p>
          )}
        </fieldset>
      </PopoverContent>
    </Popover>
  );
}
