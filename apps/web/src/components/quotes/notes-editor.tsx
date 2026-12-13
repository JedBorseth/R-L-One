import type { QuoteNoteBlock } from "@rl-one/domain";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckSquareIcon,
  ClipboardListIcon,
  GripVerticalIcon,
  Heading1Icon,
  Heading2Icon,
  Heading3Icon,
  LightbulbIcon,
  ListIcon,
  MinusIcon,
  PlusIcon,
  QuoteIcon,
  TextIcon,
  Trash2Icon,
} from "lucide-react";
import {
  type ComponentType,
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/**
 * The Notion-style requirements page (rl-erp CONTRACT-5, `ERP.blocks`): one line per block,
 * Enter for a new block, Backspace on an empty one to delete or merge, markdown shortcuts
 * ("# ", "## ", "### ", "- ", "[] ", "> ", "! ", "---"), "/" to change a block's type, ⌘⇧↑/↓
 * or the block menu to move it. Plain text only: every block renders as text, never HTML.
 * OWNER: quote workflow web agent.
 */
export interface NotesEditorProps {
  readonly value: ReadonlyArray<QuoteNoteBlock>;
  readonly onChange: (blocks: ReadonlyArray<QuoteNoteBlock>) => void;
  readonly readOnly?: boolean | undefined;
}

type BlockType = QuoteNoteBlock["type"];

interface BlockKind {
  readonly type: BlockType;
  readonly label: string;
  readonly hint: string;
  readonly icon: ComponentType<{ className?: string }>;
  readonly keywords: string;
}

const BLOCK_KINDS: ReadonlyArray<BlockKind> = [
  {
    type: "p",
    label: "Text",
    hint: "Just start writing",
    icon: TextIcon,
    keywords: "text paragraph plain",
  },
  {
    type: "h1",
    label: "Heading 1",
    hint: "Big section heading",
    icon: Heading1Icon,
    keywords: "heading1 h1 title #",
  },
  {
    type: "h2",
    label: "Heading 2",
    hint: "Medium section heading",
    icon: Heading2Icon,
    keywords: "heading2 h2 subtitle ##",
  },
  {
    type: "h3",
    label: "Heading 3",
    hint: "Small section heading",
    icon: Heading3Icon,
    keywords: "heading3 h3 ###",
  },
  {
    type: "bullet",
    label: "Bulleted list",
    hint: "A simple list",
    icon: ListIcon,
    keywords: "bulleted list bullet ul -",
  },
  {
    type: "todo",
    label: "To-do",
    hint: "Track a task with a checkbox",
    icon: CheckSquareIcon,
    keywords: "todo to-do checkbox task []",
  },
  {
    type: "callout",
    label: "Callout",
    hint: "Make a note stand out",
    icon: LightbulbIcon,
    keywords: "callout note important highlight !",
  },
  {
    type: "quote",
    label: "Quote",
    hint: "What the customer said",
    icon: QuoteIcon,
    keywords: "quote blockquote citation >",
  },
  {
    type: "divider",
    label: "Divider",
    hint: "A line between sections",
    icon: MinusIcon,
    keywords: "divider line separator hr ---",
  },
];

const kindOf = (type: BlockType) => BLOCK_KINDS.find((k) => k.type === type) ?? BLOCK_KINDS[0]!;

/** Typed at the start of a text block, these turn it into another type. Longest first. */
const SHORTCUTS: ReadonlyArray<readonly [string, BlockType, boolean?]> = [
  ["### ", "h3"],
  ["## ", "h2"],
  ["# ", "h1"],
  ["- ", "bullet"],
  ["* ", "bullet"],
  ["• ", "bullet"],
  ["[ ] ", "todo"],
  ["[] ", "todo"],
  ["[x] ", "todo", true],
  ["> ", "quote"],
  ["! ", "callout"],
];

const PLACEHOLDER: Record<BlockType, string> = {
  p: "Type '/' for commands",
  h1: "Heading 1",
  h2: "Heading 2",
  h3: "Heading 3",
  bullet: "List",
  todo: "To-do",
  callout: "Type something…",
  quote: "Empty quote",
  divider: "",
};

/** A block id, unique enough for one page. */
export const newBlockId = (): string =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

const block = (type: BlockType, text = ""): QuoteNoteBlock =>
  type === "todo"
    ? { id: newBlockId(), type, text, checked: false }
    : { id: newBlockId(), type, text };

/** The "Customer requirements" starter page (rl-erp's NOTE_STARTER). */
export const customerRequirementsTemplate = (): ReadonlyArray<QuoteNoteBlock> => [
  block("h3", "Contact & decision maker"),
  block("bullet"),
  block("h3", "Product use"),
  block("bullet"),
  block("h3", "What's inside (weight, fragility)"),
  block("bullet"),
  block("h3", "Dimensions / style"),
  block("bullet"),
  block("h3", "Board & print"),
  block("bullet"),
  block("h3", "Quantities & release pattern"),
  block("bullet"),
  block("h3", "Target price / competitor"),
  block("bullet"),
  block("h3", "Delivery & timing"),
  block("bullet"),
  block("h3", "Samples needed"),
  block("todo"),
];

/** The page as plain text (one line per block), for search, previews and job notes. */
export const notesText = (blocks: ReadonlyArray<QuoteNoteBlock>): string =>
  blocks
    .map((b) => {
      switch (b.type) {
        case "divider":
          return "---";
        case "bullet":
          return b.text ? `• ${b.text}` : "";
        case "todo":
          return b.text ? `${b.checked ? "[x]" : "[ ]"} ${b.text}` : "";
        default:
          return b.text;
      }
    })
    .filter((line, i, all) => line !== "" || (i > 0 && all[i - 1] !== ""))
    .join("\n")
    .trim();

/** True when the page has any written text. */
export const notesFilled = (blocks: ReadonlyArray<QuoteNoteBlock>) =>
  blocks.some((b) => b.type !== "h1" && b.type !== "h2" && b.type !== "h3" && b.text.trim() !== "");

const sameBlocks = (a: ReadonlyArray<QuoteNoteBlock>, b: ReadonlyArray<QuoteNoteBlock>) =>
  a.length === b.length &&
  a.every((x, i) => {
    const y = b[i];
    return (
      y !== undefined &&
      x.id === y.id &&
      x.type === y.type &&
      x.text === y.text &&
      (x.checked ?? false) === (y.checked ?? false)
    );
  });

export function NotesEditor({ value, onChange, readOnly }: NotesEditorProps) {
  return readOnly ? (
    <NotesView blocks={value} />
  ) : (
    <NotesEditable value={value} onChange={onChange} />
  );
}

// ---------------------------------------------------------------------------------------
// Read-only

function NotesView({ blocks }: { readonly blocks: ReadonlyArray<QuoteNoteBlock> }) {
  if (!blocks.some((b) => b.text.trim() !== "" || b.type === "divider")) {
    return <p className="text-muted-foreground text-sm">No notes written yet.</p>;
  }
  return (
    <div className="space-y-1">
      {blocks.map((b) => (
        <div key={b.id} className={rowClass(b.type)}>
          <BlockMarker block={b} readOnly />
          {b.type === "divider" ? (
            <hr className="border-border my-2 w-full" />
          ) : (
            <div className={cn("min-w-0 flex-1 whitespace-pre-wrap break-words", textClass(b))}>
              {b.text}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// Editable

interface SlashState {
  readonly id: string;
  /** Index of the "/" in the block's text. */
  readonly at: number;
  readonly query: string;
  readonly sel: number;
}

interface FocusRequest {
  readonly id: string;
  readonly pos: number | "end";
}

const slashItems = (query: string) => {
  const q = query.toLowerCase();
  return q === ""
    ? BLOCK_KINDS
    : BLOCK_KINDS.filter((k) => k.label.toLowerCase().includes(q) || k.keywords.includes(q));
};

function NotesEditable({
  value,
  onChange,
}: {
  readonly value: ReadonlyArray<QuoteNoteBlock>;
  readonly onChange: (blocks: ReadonlyArray<QuoteNoteBlock>) => void;
}) {
  // Kept locally so typing never waits on the parent; a new `value` from outside replaces it.
  const [blocks, setBlocks] = useState(value);
  const emitted = useRef(value);
  useEffect(() => {
    if (value === emitted.current) return;
    emitted.current = value;
    // A copy of what is already on screen (e.g. the saved quote coming back) changes nothing.
    setBlocks((cur) => (sameBlocks(cur, value) ? cur : value));
  }, [value]);

  // An empty page still shows one line to type in; it becomes a real block on the first edit.
  const placeholderId = useRef(newBlockId());
  const shown: ReadonlyArray<QuoteNoteBlock> =
    blocks.length > 0 ? blocks : [{ id: placeholderId.current, type: "p", text: "" }];

  const inputs = useRef(new Map<string, HTMLTextAreaElement>());
  const focusRequest = useRef<FocusRequest | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [slash, setSlash] = useState<SlashState | null>(null);

  useLayoutEffect(() => {
    const req = focusRequest.current;
    if (!req) return;
    focusRequest.current = null;
    const el = inputs.current.get(req.id);
    if (!el) return;
    el.focus();
    const pos = req.pos === "end" ? el.value.length : Math.min(req.pos, el.value.length);
    el.setSelectionRange(pos, pos);
  });

  const commit = (next: ReadonlyArray<QuoteNoteBlock>, focus?: FocusRequest) => {
    if (focus) focusRequest.current = focus;
    emitted.current = next;
    setBlocks(next);
    onChange(next);
  };

  const indexOf = (id: string) => shown.findIndex((b) => b.id === id);
  const replaceAt = (i: number, ...items: ReadonlyArray<QuoteNoteBlock>) => [
    ...shown.slice(0, i),
    ...items,
    ...shown.slice(i + 1),
  ];

  const setType = (id: string, type: BlockType, text?: string, pos: number | "end" = "end") => {
    const i = indexOf(id);
    const b = shown[i];
    if (!b) return;
    const body = text ?? b.text;
    if (type === "divider") {
      // The line becomes a divider; whatever was typed moves to a fresh line after it.
      const after = block("p", body);
      commit(replaceAt(i, { id: b.id, type: "divider", text: "" }, after), {
        id: after.id,
        pos: 0,
      });
      return;
    }
    const changed: QuoteNoteBlock =
      type === "todo"
        ? { id: b.id, type, text: body, checked: b.checked ?? false }
        : { id: b.id, type, text: body };
    commit(replaceAt(i, changed), { id: b.id, pos });
  };

  const onText = (b: QuoteNoteBlock, text: string, caret: number) => {
    const i = indexOf(b.id);
    if (b.type === "p") {
      if (text === "---") {
        const after = block("p");
        commit(replaceAt(i, { id: b.id, type: "divider", text: "" }, after), {
          id: after.id,
          pos: 0,
        });
        setSlash(null);
        return;
      }
      const hit = SHORTCUTS.find(([prefix]) => text.startsWith(prefix) && caret === prefix.length);
      if (hit) {
        const [prefix, type, checked] = hit;
        const rest = text.slice(prefix.length);
        const changed: QuoteNoteBlock =
          type === "todo"
            ? { id: b.id, type, text: rest, checked: checked ?? false }
            : { id: b.id, type, text: rest };
        commit(replaceAt(i, changed), { id: b.id, pos: 0 });
        setSlash(null);
        return;
      }
    }

    // The "/" menu: opens on a "/" typed at the start or after a space, filters as you type.
    if (slash && slash.id === b.id) {
      const query = text.slice(slash.at + 1, caret);
      if (caret <= slash.at || text[slash.at] !== "/" || /\s/.test(query) || query.length > 24) {
        setSlash(null);
      } else if (query !== slash.query) {
        setSlash({ ...slash, query, sel: 0 });
      }
    } else if (
      text.length === b.text.length + 1 &&
      text[caret - 1] === "/" &&
      (caret === 1 || /\s/.test(text[caret - 2] ?? ""))
    ) {
      setSlash({ id: b.id, at: caret - 1, query: "", sel: 0 });
    }
    commit(replaceAt(i, { ...b, text }));
  };

  const chooseSlash = (kind: BlockKind) => {
    if (!slash) return;
    const b = shown[indexOf(slash.id)];
    setSlash(null);
    if (!b) return;
    const text = b.text.slice(0, slash.at) + b.text.slice(slash.at + 1 + slash.query.length);
    setType(b.id, kind.type, text);
  };

  const move = (id: string, by: -1 | 1) => {
    const i = indexOf(id);
    const j = i + by;
    const b = shown[i];
    if (!b || j < 0 || j >= shown.length) return;
    const next = [...shown];
    next.splice(i, 1);
    next.splice(j, 0, b);
    commit(next, b.type === "divider" ? undefined : { id, pos: "end" });
  };

  const remove = (id: string) => {
    const i = indexOf(id);
    const next = shown.filter((b) => b.id !== id);
    const neighbour = next[Math.max(0, i - 1)];
    commit(
      next,
      neighbour && neighbour.type !== "divider" ? { id: neighbour.id, pos: "end" } : undefined,
    );
  };

  /** The nearest text block before or after `i`, skipping dividers. */
  const textNeighbour = (i: number, dir: -1 | 1) => {
    for (let j = i + dir; j >= 0 && j < shown.length; j += dir) {
      const b = shown[j];
      if (b && b.type !== "divider") return b;
    }
    return undefined;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>, b: QuoteNoteBlock) => {
    if (e.nativeEvent.isComposing) return;
    const el = e.currentTarget;
    const i = indexOf(b.id);
    const start = el.selectionStart;
    const end = el.selectionEnd;

    if (slash && slash.id === b.id) {
      const items = slashItems(slash.query);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (items.length === 0) return;
        const step = e.key === "ArrowDown" ? 1 : -1;
        setSlash({ ...slash, sel: (slash.sel + step + items.length) % items.length });
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && items.length > 0) {
        e.preventDefault();
        const pick = items[Math.min(slash.sel, items.length - 1)];
        if (pick) chooseSlash(pick);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setSlash(null);
        return;
      }
    }

    if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      move(b.id, e.key === "ArrowUp" ? -1 : 1);
      return;
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      const listy = b.type === "bullet" || b.type === "todo";
      if ((listy || b.type === "quote" || b.type === "callout") && b.text === "") {
        setType(b.id, "p");
        return;
      }
      const before = b.text.slice(0, start);
      const after = b.text.slice(end);
      const next = block(listy ? b.type : "p", after);
      commit(replaceAt(i, { ...b, text: before }, next), { id: next.id, pos: 0 });
      return;
    }

    if (e.key === "Backspace" && start === 0 && end === 0) {
      if (b.type !== "p") {
        e.preventDefault();
        setType(b.id, "p", undefined, 0);
        return;
      }
      const prev = shown[i - 1];
      if (prev) {
        e.preventDefault();
        if (prev.type === "divider") {
          commit(
            shown.filter((x) => x.id !== prev.id),
            { id: b.id, pos: 0 },
          );
          return;
        }
        const merged = { ...prev, text: prev.text + b.text };
        commit([...shown.slice(0, i - 1), merged, ...shown.slice(i + 1)], {
          id: prev.id,
          pos: prev.text.length,
        });
        return;
      }
      const nextBlock = shown[i + 1];
      if (b.text === "" && nextBlock) {
        e.preventDefault();
        commit(
          shown.slice(1),
          nextBlock.type === "divider" ? undefined : { id: nextBlock.id, pos: 0 },
        );
      }
      return;
    }

    if (e.key === "Delete" && start === b.text.length && end === start) {
      const nextBlock = shown[i + 1];
      if (!nextBlock) return;
      e.preventDefault();
      if (nextBlock.type === "divider") {
        commit(
          shown.filter((x) => x.id !== nextBlock.id),
          { id: b.id, pos: start },
        );
      } else {
        commit(
          [...shown.slice(0, i), { ...b, text: b.text + nextBlock.text }, ...shown.slice(i + 2)],
          { id: b.id, pos: start },
        );
      }
      return;
    }

    if (e.key === "ArrowUp" && start === end && !b.text.slice(0, start).includes("\n")) {
      const prev = textNeighbour(i, -1);
      if (prev) {
        e.preventDefault();
        focusRequest.current = { id: prev.id, pos: "end" };
        setFocusedId(prev.id);
      }
      return;
    }
    if (e.key === "ArrowDown" && start === end && !b.text.slice(end).includes("\n")) {
      const nextBlock = textNeighbour(i, 1);
      if (nextBlock) {
        e.preventDefault();
        focusRequest.current = { id: nextBlock.id, pos: 0 };
        setFocusedId(nextBlock.id);
      }
    }
  };

  const insertTemplate = () => {
    const template = customerRequirementsTemplate();
    const empty = !shown.some((b) => b.text.trim() !== "" || b.type === "divider");
    const next = empty ? template : [...blocks, block("divider"), ...template];
    const firstLine = template[1];
    commit(next, firstLine ? { id: firstLine.id, pos: 0 } : undefined);
  };

  const addAtEnd = () => {
    const last = shown[shown.length - 1];
    if (last && last.type !== "divider" && last.text === "") {
      focusRequest.current = { id: last.id, pos: 0 };
      setFocusedId(last.id);
      return;
    }
    const b = block("p");
    commit([...shown, b], { id: b.id, pos: 0 });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-xs">
          Type <kbd className="font-mono">/</kbd> for blocks · <kbd className="font-mono">#</kbd>{" "}
          heading · <kbd className="font-mono">-</kbd> list · <kbd className="font-mono">[]</kbd>{" "}
          to-do
        </p>
        <Button type="button" variant="outline" size="sm" onClick={insertTemplate}>
          <ClipboardListIcon />
          Customer requirements template
        </Button>
      </div>
      <div className="space-y-0.5">
        {shown.map((b, i) => (
          <div key={b.id} className="group/block relative">
            <div className={rowClass(b.type)}>
              <BlockMenu
                block={b}
                first={i === 0}
                last={i === shown.length - 1}
                onType={(type) => setType(b.id, type)}
                onMove={(by) => move(b.id, by)}
                onDelete={() => remove(b.id)}
              />
              <BlockMarker
                block={b}
                onCheck={(checked) => commit(replaceAt(i, { ...b, checked }))}
              />
              {b.type === "divider" ? (
                <hr className="border-border my-2 flex-1" />
              ) : (
                <BlockInput
                  block={b}
                  placeholder={
                    focusedId === b.id || shown.length === 1
                      ? PLACEHOLDER[b.type]
                      : b.type === "p"
                        ? ""
                        : PLACEHOLDER[b.type]
                  }
                  inputRef={(el) => {
                    if (el) inputs.current.set(b.id, el);
                    else inputs.current.delete(b.id);
                  }}
                  onText={(text, caret) => onText(b, text, caret)}
                  onKeyDown={(e) => onKeyDown(e, b)}
                  onFocus={() => setFocusedId(b.id)}
                  onBlur={() => {
                    setFocusedId((cur) => (cur === b.id ? null : cur));
                    setSlash((s) => (s && s.id === b.id ? null : s));
                  }}
                />
              )}
            </div>
            {slash && slash.id === b.id && (
              <SlashMenu
                items={slashItems(slash.query)}
                selected={slash.sel}
                onPick={chooseSlash}
                onHover={(sel) => setSlash({ ...slash, sel })}
              />
            )}
          </div>
        ))}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="text-muted-foreground"
        onClick={addAtEnd}
      >
        <PlusIcon />
        Add a block
      </Button>
    </div>
  );
}

function BlockInput({
  block: b,
  placeholder,
  inputRef,
  onText,
  onKeyDown,
  onFocus,
  onBlur,
}: {
  readonly block: QuoteNoteBlock;
  readonly placeholder: string;
  readonly inputRef: (el: HTMLTextAreaElement | null) => void;
  readonly onText: (text: string, caret: number) => void;
  readonly onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  readonly onFocus: () => void;
  readonly onBlur: () => void;
}) {
  const local = useRef<HTMLTextAreaElement | null>(null);
  // Grow with the text where `field-sizing: content` is not supported.
  useLayoutEffect(() => {
    const el = local.current;
    if (!el || (typeof CSS !== "undefined" && CSS.supports("field-sizing", "content"))) return;
    el.style.height = "0px";
    el.style.height = `${el.scrollHeight}px`;
  });
  return (
    <textarea
      ref={(el) => {
        local.current = el;
        inputRef(el);
      }}
      rows={1}
      value={b.text}
      placeholder={placeholder}
      aria-label={kindOf(b.type).label}
      spellCheck
      onChange={(e) => onText(e.target.value, e.target.selectionStart)}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onBlur={onBlur}
      className={cn(
        "field-sizing-content placeholder:text-muted-foreground/70 block min-w-0 flex-1 resize-none overflow-hidden border-0 bg-transparent p-0 outline-none",
        textClass(b),
      )}
    />
  );
}

/** The bullet, checkbox or callout icon in front of a block's text. */
function BlockMarker({
  block: b,
  readOnly,
  onCheck,
}: {
  readonly block: QuoteNoteBlock;
  readonly readOnly?: boolean;
  readonly onCheck?: (checked: boolean) => void;
}) {
  switch (b.type) {
    case "bullet":
      return (
        <span aria-hidden className="text-foreground w-4 shrink-0 text-center leading-6">
          •
        </span>
      );
    case "todo":
      return (
        <Checkbox
          className="mt-1"
          checked={b.checked ?? false}
          disabled={readOnly}
          aria-label={b.checked ? "Done" : "Not done"}
          onCheckedChange={(v) => onCheck?.(v === true)}
        />
      );
    case "callout":
      return <LightbulbIcon aria-hidden className="text-brand mt-1 size-4 shrink-0" />;
    default:
      return null;
  }
}

function BlockMenu({
  block: b,
  first,
  last,
  onType,
  onMove,
  onDelete,
}: {
  readonly block: QuoteNoteBlock;
  readonly first: boolean;
  readonly last: boolean;
  readonly onType: (type: BlockType) => void;
  readonly onMove: (by: -1 | 1) => void;
  readonly onDelete: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Block options"
          className="text-muted-foreground hover:bg-accent focus-visible:ring-ring/50 -ml-1 flex h-6 w-5 shrink-0 items-center justify-center rounded opacity-40 outline-none group-hover/block:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 sm:opacity-0"
        >
          <GripVerticalIcon className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-52"
        // Leave the focus where the action put it (the block's text), not on the handle.
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <DropdownMenuLabel className="text-muted-foreground text-xs">Turn into</DropdownMenuLabel>
        {BLOCK_KINDS.map((k) => (
          <DropdownMenuItem
            key={k.type}
            disabled={k.type === b.type}
            onSelect={() => onType(k.type)}
          >
            <k.icon />
            {k.label}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={first} onSelect={() => onMove(-1)}>
          <ArrowUpIcon />
          Move up
        </DropdownMenuItem>
        <DropdownMenuItem disabled={last} onSelect={() => onMove(1)}>
          <ArrowDownIcon />
          Move down
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={onDelete}>
          <Trash2Icon />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SlashMenu({
  items,
  selected,
  onPick,
  onHover,
}: {
  readonly items: ReadonlyArray<BlockKind>;
  readonly selected: number;
  readonly onPick: (kind: BlockKind) => void;
  readonly onHover: (index: number) => void;
}) {
  return (
    <div
      role="listbox"
      aria-label="Turn this line into"
      className="bg-popover text-popover-foreground absolute top-full left-6 z-30 mt-1 w-64 overflow-hidden rounded-lg border p-1 shadow-md"
    >
      <div className="text-muted-foreground px-2 py-1 text-xs font-medium">Basic blocks</div>
      {items.length === 0 ? (
        <div className="text-muted-foreground px-2 py-2 text-sm">No matching block</div>
      ) : (
        items.map((k, i) => (
          <div
            key={k.type}
            role="option"
            tabIndex={-1}
            aria-selected={i === selected}
            // Keep the focus (and caret) in the text while picking.
            onMouseDown={(e) => {
              e.preventDefault();
              onPick(k);
            }}
            onMouseEnter={() => onHover(i)}
            className={cn(
              "flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-sm",
              i === selected && "bg-accent text-accent-foreground",
            )}
          >
            <span className="bg-background flex size-8 shrink-0 items-center justify-center rounded-md border">
              <k.icon className="size-4" />
            </span>
            <span className="min-w-0">
              <span className="block font-medium">{k.label}</span>
              <span className="text-muted-foreground block truncate text-xs">{k.hint}</span>
            </span>
          </div>
        ))
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// Styles

const rowClass = (type: BlockType) =>
  cn(
    "flex items-start gap-1.5",
    type === "h1" && "mt-4",
    type === "h2" && "mt-3",
    type === "h3" && "mt-2",
    type === "callout" && "bg-muted my-1 rounded-md px-3 py-2",
    type === "quote" && "border-foreground my-1 border-l-2 pl-3",
  );

const textClass = (b: QuoteNoteBlock) =>
  cn(
    "text-sm leading-6",
    b.type === "h1" && "text-2xl leading-9 font-semibold tracking-[-0.02em]",
    b.type === "h2" && "text-xl leading-8 font-semibold tracking-[-0.01em]",
    b.type === "h3" && "text-base leading-7 font-semibold",
    b.type === "quote" && "italic",
    b.type === "todo" && b.checked && "text-muted-foreground line-through",
  );
