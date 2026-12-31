import type { CrewAssignment, ReferenceCode } from "@rl-one/domain";
import { CheckIcon, UserPlusIcon, UsersIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { initials } from "@/lib/format";
import { cn } from "@/lib/utils";

/** An operator's name for the board: the code's description, else the code. */
export const operatorName = (op: ReferenceCode) => op.description.trim() || op.code;

/**
 * A machine's crew for the week in its row header: who is on it, against the crew the
 * machine needs, and a picker to change it (none when `onChange` is null).
 */
export function CrewSummary({
  machineCode,
  crew,
  crewNeeded,
  week,
  operators,
  onChange,
  busy,
}: {
  readonly machineCode: string;
  /** This machine's assignments. */
  readonly crew: ReadonlyArray<CrewAssignment>;
  readonly crewNeeded: number;
  /** Every assignment of the week, to say who is on another machine. */
  readonly week: ReadonlyArray<CrewAssignment>;
  readonly operators: ReadonlyArray<ReferenceCode>;
  /** Null when the user can't change the crew: the count shows without the picker. */
  readonly onChange:
    | ((
        operatorCodes: ReadonlyArray<string>,
        /** The crew it was picked from, to notice one somebody else has changed. */
        was: ReadonlyArray<string>,
      ) => Promise<boolean>)
    | null;
  readonly busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const short = crewNeeded > 0 && crew.length < crewNeeded;
  // What was just picked, until the crew comes back with it: the next pick adds to it.
  const [picked, setPicked] = useState<ReadonlyArray<string> | null>(null);
  const wanted = useRef<ReadonlyArray<string> | null>(null);
  const saves = useRef<Promise<boolean>>(Promise.resolve(true));
  const kept = crew.map((c) => c.operatorCode);
  const chosen = new Set(picked ?? kept);
  const settled =
    picked !== null && picked.length === kept.length && kept.every((c) => chosen.has(c));
  useEffect(() => {
    if (!settled) return;
    wanted.current = null;
    setPicked(null);
  }, [settled]);
  const elsewhere = new Map<string, Array<string>>();
  for (const a of week) {
    if (a.machineCode === machineCode) continue;
    const list = elsewhere.get(a.operatorCode) ?? [];
    list.push(a.machineCode);
    elsewhere.set(a.operatorCode, list);
  }

  const count =
    crewNeeded > 0 ? `${crew.length}/${crewNeeded}` : crew.length === 0 ? "Crew" : crew.length;

  const toggle = (code: string) => {
    if (onChange === null) return;
    const now = wanted.current ?? kept;
    const next = now.includes(code) ? now.filter((c) => c !== code) : [...now, code];
    wanted.current = next;
    setPicked(next);
    // One after the other: each sends the whole crew, so the last one picked must land last.
    saves.current = saves.current.then(async () => {
      const saved = await onChange(next, now);
      if (!saved) {
        wanted.current = null;
        setPicked(null);
      }
      return saved;
    });
  };

  return (
    <div className="flex flex-wrap items-center gap-1">
      {crew.map((c) => {
        const also = elsewhere.get(c.operatorCode);
        return (
          <Tooltip key={c.operatorCode}>
            <TooltipTrigger asChild>
              <span
                className={cn(
                  "inline-flex h-5 items-center gap-1 rounded-full border px-1.5 text-[10.5px] font-medium",
                  also ? "border-warning/50 bg-warning-soft text-warning-ink" : "bg-muted/60",
                )}
              >
                <span className="bg-foreground/80 text-background inline-flex size-3.5 items-center justify-center rounded-full text-[8px] font-semibold">
                  {initials(c.operatorName)}
                </span>
                <span className="max-w-20 truncate">{c.operatorName.split(" ")[0]}</span>
              </span>
            </TooltipTrigger>
            <TooltipContent side="right">
              {c.operatorName}
              {also ? ` · also on ${also.join(", ")} this week` : ""}
            </TooltipContent>
          </Tooltip>
        );
      })}
      {onChange === null ? (
        <span
          className={cn(
            "inline-flex h-5 items-center gap-1 rounded-full px-1.5 text-[10.5px] font-medium",
            short ? "text-critical-ink" : "text-muted-foreground",
          )}
        >
          <UsersIcon className="size-3" />
          {count}
        </span>
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`Crew for ${machineCode}`}
              disabled={busy && !open}
              className={cn(
                "inline-flex h-5 items-center gap-1 rounded-full border border-dashed px-1.5 text-[10.5px] font-medium transition-colors",
                short
                  ? "border-critical/50 text-critical-ink hover:bg-critical-soft"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted",
              )}
            >
              {crew.length === 0 ? (
                <UserPlusIcon className="size-3" />
              ) : (
                <UsersIcon className="size-3" />
              )}
              {count}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64 p-0">
            <Command>
              <CommandInput placeholder="Find an operator…" />
              <CommandList>
                <CommandEmpty>No operators. Add them under Setup → Codes (operator).</CommandEmpty>
                <CommandGroup
                  heading={`${machineCode} crew · needs ${crewNeeded || "no set number"}`}
                >
                  {operators.map((op) => {
                    const on = chosen.has(op.code);
                    const also = elsewhere.get(op.code);
                    return (
                      <CommandItem
                        key={op.code}
                        value={`${op.code} ${operatorName(op)}`}
                        onSelect={() => toggle(op.code)}
                      >
                        <span
                          className={cn(
                            "flex size-4 items-center justify-center rounded-sm border",
                            on && "bg-primary text-primary-foreground border-primary",
                          )}
                        >
                          {on && <CheckIcon className="size-3" />}
                        </span>
                        <span className="flex-1 truncate">{operatorName(op)}</span>
                        {also && (
                          <span className="text-muted-foreground text-[11px]">
                            on {also.join(", ")}
                          </span>
                        )}
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
