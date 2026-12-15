import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ComponentProps, useEffect, useId, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { useAccess } from "@/lib/access";
import { suggestStaff } from "@/lib/staff-suggestions";
import { cn } from "@/lib/utils";
import { staffDirectoryAtom } from "@/rpc/access";

/**
 * A text input for one of our own people. It suggests everyone who has signed in to RL One,
 * by name or email, and picking one fills in their `fill`. Anything else can still be typed:
 * a colleague who hasn't signed in yet, or somebody at the customer.
 *
 * Use it wherever a field asks for a member of staff; in a form, `<field.StaffField />`. Not
 * for a customer's or supplier's own contacts.
 */
export function StaffInput({
  fill,
  value,
  onChange,
  exclude,
  onKeyDown,
  ...input
}: {
  /** What picking someone puts in the field. Typed emails are lower-cased. */
  readonly fill: "email" | "name";
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Emails (lower case) not to suggest, e.g. those already chosen. */
  readonly exclude?: ReadonlyArray<string> | undefined;
} & Omit<
  ComponentProps<typeof Input>,
  "value" | "onChange" | "onClick" | "type" | "role" | "autoComplete"
>) {
  const { user } = useAccess();
  const staff = AsyncResult.getOrElse(useAtomValue(staffDirectoryAtom), () => []);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const activeRef = useRef<HTMLDivElement>(null);
  const [opened, setOpened] = useState(false);
  // Opening the list on a filled field shows everyone, to change who it is; typing narrows it.
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(-1);

  const found = suggestStaff(staff, query, {
    me: user.email,
    ...(exclude === undefined ? {} : { exclude }),
  });
  const done = query !== "" && found.length === 1 && found[0]?.[fill] === query.trim();
  const open = opened && found.length > 0 && !done;
  const current = open ? found[active] : undefined;

  useEffect(() => {
    if (current) activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const show = () => {
    setQuery("");
    setActive(-1);
    setOpened(true);
  };
  const type = (text: string) => {
    const next = fill === "email" ? text.toLowerCase() : text;
    onChange(next);
    setQuery(next);
    // Enter takes the first match of a part-typed email, which is no use as it stands. A name
    // may be somebody not on the list, so there a match is only taken when chosen.
    setActive(fill === "email" && next.trim() !== "" && !next.includes("@") ? 0 : -1);
    setOpened(true);
  };
  const pick = (index: number) => {
    const person = found[index];
    if (!person) return;
    onChange(person[fill]);
    setOpened(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpened}>
      <PopoverAnchor asChild>
        <Input
          ref={inputRef}
          type={fill === "email" ? "email" : "text"}
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={current ? `${listId}-${active}` : undefined}
          value={value}
          onClick={() => {
            if (!open) show();
          }}
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (!open) show();
              else if (e.key === "ArrowDown") setActive((active + 1) % found.length);
              else setActive(active <= 0 ? found.length - 1 : active - 1);
              return;
            }
            if (e.key === "Enter" && current) {
              e.preventDefault();
              pick(active);
              return;
            }
            onKeyDown?.(e);
          }}
          {...input}
        />
      </PopoverAnchor>
      <PopoverContent
        id={listId}
        role="listbox"
        aria-label="Staff"
        align="start"
        className="max-h-64 w-(--radix-popover-trigger-width) min-w-64 overflow-y-auto p-1"
        // The input keeps the focus: the list is worked from it.
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => {
          if (inputRef.current?.contains(e.target as Node)) e.preventDefault();
        }}
        // A dialog blocks the wheel outside itself, and this list is drawn outside it.
        onWheel={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
      >
        {found.map((person, index) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the input handles the keys.
          <div
            key={person.email}
            ref={index === active ? activeRef : undefined}
            id={`${listId}-${index}`}
            role="option"
            tabIndex={-1}
            aria-selected={index === active}
            className={cn(
              "flex cursor-default flex-col rounded-sm px-2 py-1.5 text-sm select-none",
              index === active && "bg-accent text-accent-foreground",
            )}
            onPointerMove={() => {
              if (index !== active) setActive(index);
            }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(index)}
          >
            <span className="truncate">
              {person.name || person.email}
              {person.email === user.email.toLowerCase() && (
                <span className="text-muted-foreground"> (you)</span>
              )}
            </span>
            <span className="text-muted-foreground truncate text-xs">{person.email}</span>
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}
