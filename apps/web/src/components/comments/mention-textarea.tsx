import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  type ComponentProps,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { type StaffSuggestion, suggestStaff } from "@/lib/staff-suggestions";
import { cn } from "@/lib/utils";
import { staffDirectoryAtom } from "@/rpc/access";
import { queryIf } from "@/rpc/allowed";

/** The `@…` being typed just before the caret, if any. */
interface MentionQuery {
  /** Where its `@` is. */
  readonly start: number;
  /** What follows the `@`, up to the caret. */
  readonly text: string;
}

/**
 * The mention being typed at `caret`: an `@` at the start or after a space, followed by at
 * most three words of a name and no line break.
 */
export const mentionAt = (value: string, caret: number): MentionQuery | null => {
  const before = value.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(before[at - 1] ?? "")) return null;
  const text = before.slice(at + 1);
  if (text.length > 40 || /\n/.test(text) || text.split(" ").length > 3) return null;
  return { start: at, text };
};

/**
 * The people `picked` whose `@Name` is still in `body`: who a comment mentions once edited.
 * Each person once.
 */
export const mentionedIn = (
  body: string,
  picked: ReadonlyArray<StaffSuggestion>,
): ReadonlyArray<StaffSuggestion> => {
  const seen = new Set<string>();
  return picked.filter((p) => {
    const email = p.email.toLowerCase();
    if (seen.has(email) || !body.includes(`@${p.name}`)) return false;
    seen.add(email);
    return true;
  });
};

/**
 * A text box for a comment where typing `@` and part of a name suggests staff, and picking
 * one writes `@Their Name` (docs/notifications.md). The parent keeps the people picked
 * (`picked`) and sends those still in the text (`mentionedIn`). Ctrl+Enter or ⌘+Enter
 * submits.
 */
export function MentionTextarea({
  value,
  onChange,
  picked,
  onPick,
  onSubmit,
  textareaRef,
  className,
  ...textarea
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly picked: ReadonlyArray<StaffSuggestion>;
  readonly onPick: (person: StaffSuggestion) => void;
  readonly onSubmit?: () => void;
  readonly textareaRef?: RefObject<HTMLTextAreaElement | null>;
} & Omit<ComponentProps<typeof Textarea>, "value" | "onChange" | "ref">) {
  const { user, canCall } = useAccess();
  // Somebody from outside the company has no staff list: they write, and we are told.
  const staff =
    AsyncResult.getOrElse(
      useAtomValue(queryIf(canCall("listStaffDirectory"), () => staffDirectoryAtom)),
      () => null,
    ) ?? [];
  const listId = useId();
  const ownRef = useRef<HTMLTextAreaElement>(null);
  const ref = textareaRef ?? ownRef;
  const activeRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState<MentionQuery | null>(null);
  const [active, setActive] = useState(0);

  const found =
    query === null
      ? []
      : suggestStaff(
          staff.filter((s) => s.name.trim() !== ""),
          query.text,
          { exclude: [user.email.toLowerCase()] },
        ).slice(0, 8);
  const open = found.length > 0;
  const current = open ? found[Math.min(active, found.length - 1)] : undefined;

  useEffect(() => {
    if (current) activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const caretAfter = useRef<number | null>(null);
  useLayoutEffect(() => {
    const at = caretAfter.current;
    const el = ref.current;
    if (at === null || !el || el.value !== value) return;
    caretAfter.current = null;
    el.focus();
    el.setSelectionRange(at, at);
  }, [value, ref]);

  const look = (text: string, caret: number) => {
    const next = mentionAt(text, caret);
    setQuery(next);
    if (next?.text !== query?.text) setActive(0);
  };

  const pick = (person: StaffSuggestion) => {
    const el = ref.current;
    if (!query || !el) return;
    const caret = el.selectionStart ?? value.length;
    const insert = `@${person.name} `;
    const next = value.slice(0, query.start) + insert + value.slice(caret);
    onChange(next);
    if (!picked.some((p) => p.email.toLowerCase() === person.email.toLowerCase())) onPick(person);
    setQuery(null);
    // Put the caret after the mention as soon as the new value is in the DOM, before the
    // next keystroke can land (a later frame would let fast typing slip in first).
    caretAfter.current = query.start + insert.length;
  };

  return (
    <Popover open={open} onOpenChange={(o) => !o && setQuery(null)}>
      <PopoverAnchor asChild>
        <Textarea
          ref={ref}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={current ? `${listId}-${found.indexOf(current)}` : undefined}
          value={value}
          className={cn("min-h-20 resize-y", className)}
          onChange={(e) => {
            onChange(e.target.value);
            look(e.target.value, e.target.selectionStart ?? e.target.value.length);
          }}
          onSelect={(e) => {
            const el = e.currentTarget;
            look(el.value, el.selectionStart ?? el.value.length);
          }}
          onBlur={() => setQuery(null)}
          onKeyDown={(e) => {
            if (open) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const index = found.indexOf(current!);
                setActive(
                  e.key === "ArrowDown"
                    ? (index + 1) % found.length
                    : (index - 1 + found.length) % found.length,
                );
                return;
              }
              if ((e.key === "Enter" || e.key === "Tab") && current) {
                e.preventDefault();
                pick(current);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setQuery(null);
                return;
              }
            }
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && onSubmit) {
              e.preventDefault();
              onSubmit();
            }
          }}
          {...textarea}
        />
      </PopoverAnchor>
      <PopoverContent
        id={listId}
        role="listbox"
        aria-label="Mention someone"
        align="start"
        className="max-h-64 w-72 overflow-y-auto p-1"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => {
          if (ref.current?.contains(e.target as Node)) e.preventDefault();
        }}
        onWheel={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
      >
        {found.map((person, index) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the text box handles the keys.
          <div
            key={person.email}
            ref={person === current ? activeRef : undefined}
            id={`${listId}-${index}`}
            role="option"
            tabIndex={-1}
            aria-selected={person === current}
            className={cn(
              "flex cursor-default flex-col rounded-sm px-2 py-1.5 text-sm select-none",
              person === current && "bg-accent text-accent-foreground",
            )}
            onPointerMove={() => {
              if (person !== current) setActive(index);
            }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(person)}
          >
            <span className="truncate">{person.name}</span>
            <span className="text-muted-foreground truncate text-xs">{person.email}</span>
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}
