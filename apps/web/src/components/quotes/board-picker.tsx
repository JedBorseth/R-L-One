import { type BoardCombination, type BoardSpec, combinationText, type Wall } from "@rl-one/domain";
import {
  BOARD_LINERS,
  type BoardLiner,
  type BoardResolution,
  boardBookExtras,
  boardBookGradeKeys,
  boardBookOffers,
  boardMakeText,
  boardMoney,
  boardUpgradeChips,
  boardUpgradeMenu,
  boardUpgradeMenuEmpty,
  CUSTOM_BOARD_TEXT,
  DEFAULT_BOARD_GRADE,
  defaultBoardFlute,
  fitLinerUpgrades,
  gradeLabel,
  isHexBoard,
  NONSKID_VARIANTS,
  type NonskidVariant,
  normalizeBoardSpec,
  type QuotingContext,
  STOCK_COST_TEXT,
  type UpgradeMenuGroup,
  type UpgradeMenuOption,
  withLinerChoice,
} from "@rl-one/domain/quoting";
import { TriangleAlertIcon, XIcon } from "lucide-react";
import { createContext, type ReactNode, useContext, useId, useMemo, useState } from "react";
import { fillColumn, OneLine } from "@/components/one-line";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatDate, formatNumber } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import { CutLine } from "./editor/result-panels";
import { gradeChangeText, type WallChange, withFlute } from "./flute-change";
import { HexBoard, HexButton, type HexOffer } from "./hex-board";
import { PriceBookLink } from "./price-book-link";

const AddBoardDialog = openedLater(() =>
  import("./add-board-dialog").then((m) => m.AddBoardDialog),
);

/**
 * Picks a board: flute (and so the wall), grade, liner, upgrades and supplier, with the live
 * price line ("ZZBOARD 20–50 MSF: $100.00 + 10.00 white = $110.00/MSF") and a supplier compare
 * (left out inside `BoardCompareOff`).
 * OWNER: board agent. Quote type forms use it as below; the props are the contract.
 *
 * A port of rl-erp's board picker (legacy/js/board.js): every upgrade any book lists is in
 * one dropdown and the chosen ones show as chips; a supplier-only option sets the supplier,
 * and removing it again goes back to Auto.
 *
 * "Add a board that isn't listed" types a board no book has, with its price
 * (`BoardSpec.custom`): the picker then shows that board instead of the book choices, to
 * change or take off again.
 *
 * With `hex`, "Hex" sits beside the flutes: hex (honeycomb) board, priced from the stock sheet
 * it is cut from (hex-board.tsx).
 */
export interface BoardPickerProps {
  readonly value: BoardSpec;
  readonly onChange: (next: BoardSpec) => void;
  readonly ctx: QuotingContext;
  /** Total board MSF of the order, for the price line's tier. */
  readonly msf?: number | undefined;
  /** The sheet the board is bought in, inches, for the books' small-sheet prices. */
  readonly sheet?: { readonly sheetW: number; readonly sheetL: number } | undefined;
  /** The customer supplies the board, so no supplier's price or warning is of use. */
  readonly supplied?: boolean | undefined;
  /** Fewer controls, for a component inside a bigger form. */
  readonly compact?: boolean | undefined;
  /** Shown above the picker, e.g. "Outer board". */
  readonly label?: string | undefined;
  readonly readOnly?: boolean | undefined;
  /** Only the books' boards: no "Add a board that isn't listed" (checking a price list). */
  readonly listedOnly?: boolean | undefined;
  /** Offers hex board, cut from a stock sheet; absent where a quote can't be made of it. */
  readonly hex?: HexOffer | undefined;
}

type Spec = ReturnType<typeof normalizeBoardSpec>;

/**
 * Whether pickers below offer their own "Compare suppliers" table. The quote editor turns it
 * off where its Board prices panel (editor/board-prices.tsx) shows every supplier's prices for
 * the same board, so one screen never has two versions of that table.
 */
const BoardCompareContext = createContext(true);

export function BoardCompareOff({
  off,
  children,
}: {
  readonly off: boolean;
  readonly children: ReactNode;
}) {
  return <BoardCompareContext value={!off}>{children}</BoardCompareContext>;
}

/** The spec as stored: no empty `extras`. */
const clean = (s: Spec): BoardSpec => {
  const { extras, ...rest } = s;
  return extras.length ? { ...rest, extras } : rest;
};

export function BoardPicker({
  value,
  onChange,
  ctx,
  msf,
  sheet,
  supplied = false,
  compact,
  label,
  readOnly,
  listedOnly,
  hex,
}: BoardPickerProps) {
  const board = ctx.board;
  const books = useMemo(() => board.books.filter((b) => b.active), [board]);
  const [showCompare, setShowCompare] = useState(false);
  const compareOn = useContext(BoardCompareContext);
  /** A supplier-only extra that switched Supplier from Auto; removing it switches back. */
  const [autoSwitch, setAutoSwitch] = useState<{ book: string; id: string } | null>(null);
  const [nsv, setNsv] = useState<NonskidVariant>("full");
  const [adding, setAdding] = useState(false);
  /** What the last change did to the upgrades priced per liner: lowered or taken off. */
  const [lowered, setLowered] = useState<ReadonlyArray<string>>([]);
  /** The board the last change of wall replaced, to give back on the way back. */
  const [wallChange, setWallChange] = useState<WallChange<Spec> | null>(null);
  /** The book board a typed one or hex replaced, to go back to. */
  const [replaced, setReplaced] = useState<BoardSpec | null>(null);

  const s: Spec = useMemo(() => {
    const n = normalizeBoardSpec(value);
    const g = n.grade ? n : { ...n, grade: DEFAULT_BOARD_GRADE[n.wall] };
    // A board always has a flute: one saved without (before "Any" went) shows the wall's
    // default, and keeps it once anything on the board changes.
    return g.flute || readOnly || g.custom
      ? g
      : { ...g, flute: defaultBoardFlute(g.wall, board.flutes(g.wall)) };
  }, [value, readOnly, board]);
  const sheetW = sheet?.sheetW ?? 0;
  const sheetL = sheet?.sheetL ?? 0;
  const sized: Spec = useMemo(
    () => (sheetW > 0 && sheetL > 0 ? { ...s, sheetW, sheetL } : s),
    [s, sheetW, sheetL],
  );
  const r = useMemo(() => board.resolve(sized, msf ?? 0), [board, sized, msf]);
  const menu = useMemo(
    () => (readOnly || !board.books.length ? [] : boardUpgradeMenu(board, s)),
    [readOnly, board, s],
  );
  const options = useMemo(() => menu.flatMap((g) => g.options), [menu]);
  const chips = useMemo(
    () => (readOnly || !board.books.length ? [] : boardUpgradeChips(board, s, r)),
    [readOnly, board, s, r],
  );
  const sel = s.supplier !== "auto" ? board.books.find((b) => b.code === s.supplier) : undefined;

  /** Saves the board, its per-liner upgrades kept to the liners it still has, and says so. */
  const commit = (next: Spec, also: ReadonlyArray<string> = []) => {
    const fitted = fitLinerUpgrades(board, s, next);
    setLowered([...also, ...fitted.changes]);
    onChange(clean(fitted.spec));
    return fitted.spec;
  };

  const priceLine = supplied ? (
    <p className="text-muted-foreground text-sm">
      The customer supplies it, so it is not in the price.
    </p>
  ) : (
    <PriceLine r={r} msf={msf} />
  );
  const addLink = listedOnly ? null : (
    <button
      type="button"
      onClick={() => setAdding(true)}
      className={cn(
        "text-info-ink min-h-8 text-left text-sm font-medium hover:underline",
        // Beside "Grade", when there is room: that is where a board turns out not to be listed.
        board.books.length > 0 &&
          "@xl/quote-form:absolute @xl/quote-form:top-0 @xl/quote-form:right-0 @xl/quote-form:min-h-0 @xl/quote-form:text-xs @xl/quote-form:leading-4",
      )}
    >
      + Add a board that isn't listed
    </button>
  );
  const addDialog = (
    <AddBoardDialog
      open={adding}
      onOpenChange={setAdding}
      board={clean(s)}
      ctx={ctx}
      msf={msf}
      onUse={(next) => {
        setAutoSwitch(null);
        if (!s.custom) setReplaced(clean(s));
        onChange(next);
      }}
    />
  );

  if (readOnly) {
    return (
      <div className="space-y-2">
        {label && <h4 className="text-muted-foreground text-xs font-medium">{label}</h4>}
        <p className="text-sm font-medium">{board.label(s)}</p>
        {priceLine}
        {s.combination && <QuotedCombination combination={s.combination} />}
        {s.custom?.goodUntil && r.warnings.length === 0 && <GoodUntil date={s.custom.goodUntil} />}
      </div>
    );
  }
  /** From a typed board or hex to the board it replaced, else the wall's usual one. */
  const back = () => {
    const offered = board.flutes(s.wall);
    const flute =
      s.flute && offered.includes(s.flute) ? s.flute : defaultBoardFlute(s.wall, offered);
    onChange(
      replaced ?? {
        wall: s.wall,
        flute,
        grade: DEFAULT_BOARD_GRADE[s.wall],
        liner: "kraft",
        upgrades: {},
        supplier: "auto",
      },
    );
  };
  if (isHexBoard(s)) {
    return (
      <HexBoard
        board={clean(s)}
        offer={hex}
        label={label}
        price={priceLine}
        onChange={onChange}
        onCorrugated={back}
      />
    );
  }
  if (s.custom) {
    return (
      <section aria-label="Custom board" className="min-w-0 space-y-2">
        {label && <h4 className="text-muted-foreground text-xs font-medium">{label}</h4>}
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <div className="min-w-0">
            <p className="text-sm font-medium">
              {board.label(s)}
              {s.liner === "kraft" ? " · kraft" : ""}
            </p>
            <p className="text-muted-foreground text-xs">
              Not in the price books: on this quote only.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="border-border bg-card hover:bg-muted min-h-8 rounded-md border px-2.5 text-sm font-medium whitespace-nowrap"
            >
              Change board
            </button>
            <button
              type="button"
              onClick={back}
              className="border-border bg-card hover:bg-muted min-h-8 rounded-md border px-2.5 text-sm font-medium whitespace-nowrap"
            >
              Remove, pick a listed board
            </button>
          </div>
        </div>
        {priceLine}
        {s.combination && (
          <QuotedCombination
            combination={s.combination}
            onRemove={() => {
              const { combination: _gone, ...rest } = s;
              commit(rest);
            }}
          />
        )}
        {s.custom.goodUntil && r.warnings.length === 0 && <GoodUntil date={s.custom.goodUntil} />}
        {addDialog}
      </section>
    );
  }
  const hexButton = hex && (
    <HexButton
      className={cn(
        "border-border bg-card hover:bg-muted rounded-full border px-2.5 text-sm font-medium",
        board.books.length > 0 && "ml-2",
        compact ? "min-h-8" : "min-h-9",
      )}
      onPick={(next) => {
        setAutoSwitch(null);
        setReplaced(clean(s));
        onChange(next);
      }}
    />
  );
  if (!board.books.length) {
    return (
      <div className="space-y-2">
        {label && <h4 className="text-muted-foreground text-xs font-medium">{label}</h4>}
        <p className="text-muted-foreground text-sm">
          No board price books yet. Add them under Setup › Board prices.
        </p>
        {hexButton}
        {addLink}
        {addDialog}
      </div>
    );
  }

  const gradeOpts = [...board.grades(s.wall)];
  if (s.grade && !gradeOpts.some((g) => g.key === s.grade))
    gradeOpts.push({ key: s.grade, label: `${gradeLabel(s.grade)} (not listed)`, wall: s.wall });
  const selGrades = sel ? boardBookGradeKeys(sel, s.wall) : null;
  // Every flute in one row, single wall's then double wall's as the books list them: picking
  // one picks its wall too (no separate SW/DW choice, Trello card 55).
  const flutes: Array<{ readonly flute: string; readonly wall: Wall }> = (
    ["SW", "DW"] as const
  ).flatMap((w) => board.flutes(w).map((flute) => ({ flute, wall: w })));
  if (s.flute && !flutes.some((f) => f.flute === s.flute && f.wall === s.wall))
    flutes.push({ flute: s.flute, wall: s.wall });
  /** A flute some book names in both walls says which button is which. */
  const fluteText = (f: { readonly flute: string; readonly wall: Wall }) =>
    flutes.filter((x) => x.flute === f.flute).length > 1 ? `${f.flute} ${f.wall}` : f.flute;
  const anyOffers = (k: string) => books.some((b) => boardBookOffers(b, k));
  const liners = BOARD_LINERS.filter(
    (l) => l.value === "kraft" || anyOffers(l.value) || s.liner === l.value,
  );

  /**
   * Picks a flute and the wall it is in. A new wall keeps the grade when that wall sells it, and
   * says so when it doesn't; going back to the wall gives back the board it had.
   */
  const setFlute = (flute: string, w: Wall) => {
    const { spec, gradeWas } = withFlute(board, s, flute, w, wallChange);
    const after = commit(
      spec,
      gradeWas === null
        ? []
        : [gradeChangeText(board, s, spec, msf ?? 0, (n) => boardMoney(n, "CAD"))],
    );
    if (w !== s.wall) setWallChange({ before: s, after });
  };

  const addOption = (o: UpgradeMenuOption) => {
    if (o.kind === "white" && o.to) {
      commit({ ...s, liner: "white", whiteTo: o.to });
    } else if (o.kind === "up" && o.k) {
      if (o.k === "nonskid") {
        const v = o.v ?? nsv;
        setNsv(v);
        commit({ ...s, upgrades: { ...s.upgrades, nonskid: v } });
      } else commit({ ...s, upgrades: { ...s.upgrades, [o.k]: true } });
    } else if (o.kind === "ex" && o.id) {
      const next = { ...s, extras: [...s.extras.filter((x) => x !== o.id), o.id] };
      if (s.supplier === "auto" && o.book) {
        next.supplier = o.book;
        setAutoSwitch({ book: o.book, id: o.id });
      }
      commit(next);
    }
  };
  const remove = (key: string) => {
    if (key === "white") {
      const { whiteTo: _gone, ...rest } = s;
      commit({ ...rest, liner: "kraft" });
      return;
    }
    if (key.startsWith("up:")) {
      const { [key.slice(3)]: _gone, ...upgrades } = s.upgrades;
      commit({ ...s, upgrades });
      return;
    }
    const id = key.slice(3);
    const next = { ...s, extras: s.extras.filter((x) => x !== id) };
    if (autoSwitch?.id === id) {
      setAutoSwitch(null);
      const b = board.books.find((x) => x.code === autoSwitch.book);
      const stillUsed = b && next.extras.some((x) => boardBookExtras(b).includes(x));
      if (next.supplier === autoSwitch.book && !stillUsed) next.supplier = "auto";
    }
    commit(next);
  };
  const gap = compact ? "gap-2" : "gap-3";

  return (
    <div className={cn("flex min-w-0 flex-col", gap)}>
      {label && <h4 className="text-muted-foreground text-xs font-medium">{label}</h4>}
      <Group label="Flute">
        <fieldset aria-label="Flute" className="flex min-w-0 flex-wrap gap-1.5 border-0 p-0">
          {flutes.map((f, i) => {
            const on = s.flute === f.flute && s.wall === f.wall;
            return (
              <button
                key={`${f.wall}:${f.flute}`}
                type="button"
                title={f.wall === "SW" ? "Single wall" : "Double wall"}
                aria-pressed={on}
                onClick={() => setFlute(f.flute, f.wall)}
                className={cn(
                  "min-w-9 rounded-full border px-2.5 text-sm font-medium",
                  compact ? "min-h-8" : "min-h-9",
                  // A little more room where single wall ends and double wall starts.
                  i > 0 && f.wall !== flutes[i - 1]?.wall && "ml-2",
                  on
                    ? "border-foreground bg-foreground text-background"
                    : "border-border bg-card hover:bg-muted",
                )}
              >
                {fluteText(f)}
              </button>
            );
          })}
          {hexButton}
        </fieldset>
      </Group>
      <div className={cn("flex min-w-0 flex-wrap items-end", gap, "gap-x-5")}>
        <div className="relative min-w-[9rem] flex-[1_1_14rem]">
          <NativeSelect label="Grade" value={s.grade} onChange={(grade) => commit({ ...s, grade })}>
            {gradeOpts.map((g) => (
              <option key={g.key} value={g.key}>
                {g.label}
                {selGrades && sel && !selGrades.has(g.key) ? ` — not at ${sel.name}` : ""}
              </option>
            ))}
          </NativeSelect>
          {addLink}
        </div>
        <Group label="Liner">
          <Seg
            label="Outside liner"
            value={s.liner}
            onChange={(v) => {
              // A white top weight (a common upgrade) goes with the liner it was picked for.
              const { whiteTo: _gone, ...rest } = s;
              commit({ ...rest, liner: v as BoardLiner });
            }}
            options={liners.map((l) => {
              const off = l.value !== "kraft" && sel && !boardBookOffers(sel, l.value);
              return {
                value: l.value,
                label: l.label,
                disabled: Boolean(off) && s.liner !== l.value,
                title: off && sel ? `Not offered by ${sel.name}` : undefined,
              };
            })}
          />
        </Group>
      </div>
      <div className={cn("grid min-w-0 sm:grid-cols-2", gap)}>
        <NativeSelect
          label="Supplier"
          value={s.supplier}
          onChange={(supplier) => {
            setAutoSwitch(null);
            commit({ ...s, supplier: supplier || "auto" });
          }}
        >
          <option value="auto">Auto — preferred, or cheapest</option>
          {books.map((b) => (
            <option key={b.code} value={b.code}>
              {b.name} ({b.currency})
            </option>
          ))}
          {s.supplier !== "auto" && !books.some((b) => b.code === s.supplier) && (
            <option value={s.supplier}>
              {sel ? `${sel.name} (inactive)` : "Missing price list"}
            </option>
          )}
        </NativeSelect>
        <UpgradeSelect
          menu={menu}
          options={options}
          placeholder={options.length ? "Add an upgrade…" : boardUpgradeMenuEmpty(board, s)}
          onPick={addOption}
        />
      </div>
      {!compact && !sel && menu.some((g) => g.supplierOnly) && (
        <p className="text-muted-foreground text-xs">
          Picking a supplier-only option sets Supplier to that supplier.
        </p>
      )}
      {!compact && sel && books.length > 1 && (
        <p className="text-muted-foreground text-xs">
          {options.length ? `Showing ${sel.name}’s upgrades. ` : ""}Set Supplier to Auto to see
          every supplier’s.
        </p>
      )}
      {chips.length > 0 && (
        <ul aria-label="Chosen upgrades" className="flex min-w-0 flex-wrap gap-1.5">
          {chips.map((c) => (
            <li
              key={c.key}
              className={cn(
                "inline-flex max-w-full min-w-0 items-center gap-1 rounded-full border py-0.5 pr-0.5 pl-3 text-sm",
                c.warn ? "border-warning bg-warning-soft" : "border-foreground/70 bg-muted",
              )}
            >
              <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 [overflow-wrap:anywhere]">
                <span className="font-medium">{c.label}</span>
                {c.nonskid && (
                  <select
                    aria-label="Non-skid coverage"
                    value={c.nonskid}
                    onChange={(e) => {
                      const v = e.target.value as NonskidVariant;
                      setNsv(v);
                      commit({ ...s, upgrades: { ...s.upgrades, nonskid: v } });
                    }}
                    className="border-input bg-background h-7 rounded-md border px-1 text-xs"
                  >
                    {NONSKID_VARIANTS.map((n) => (
                      <option key={n.value} value={n.value}>
                        {n.label}
                      </option>
                    ))}
                  </select>
                )}
                {c.liners &&
                  (c.liners.choices.length > 1 ? (
                    <select
                      aria-label={`Liners for ${c.label}`}
                      value={c.liners.value}
                      onChange={(e) => commit(withLinerChoice(s, c.key.slice(3), e.target.value))}
                      className="border-input bg-background h-7 rounded-md border px-1 text-xs"
                    >
                      {c.liners.choices.map((l) => (
                        <option key={l.value} value={l.value}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-xs">{c.liners.choices[0]?.label}</span>
                  ))}
                {c.warn ? (
                  <span className="text-warning-ink inline-flex items-center gap-1 text-xs font-medium">
                    <TriangleAlertIcon className="size-3" aria-hidden />
                    {c.warn}
                  </span>
                ) : (
                  c.price && (
                    <span className="text-muted-foreground text-xs tabular-nums">{c.price}</span>
                  )
                )}
              </span>
              <button
                type="button"
                onClick={() => remove(c.key)}
                aria-label={`Remove ${c.label}`}
                title="Remove"
                className="hover:bg-background flex size-7 shrink-0 items-center justify-center rounded-full"
              >
                <XIcon className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {lowered.length > 0 && (
        <p
          role="status"
          data-testid="liner-upgrades-lowered"
          className="text-warning-ink flex items-start gap-1.5 text-sm font-medium"
        >
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          {lowered.join(" ")}
        </p>
      )}
      {priceLine}
      {s.combination && (
        <QuotedCombination
          combination={s.combination}
          onRemove={() => {
            const { combination: _gone, ...rest } = s;
            commit(rest);
          }}
        />
      )}
      {addDialog}
      {compareOn && (
        <div>
          <button
            type="button"
            aria-expanded={showCompare}
            onClick={() => setShowCompare((v) => !v)}
            className="text-info-ink min-h-8 text-sm font-medium hover:underline"
          >
            {showCompare ? "Hide supplier comparison" : "Compare suppliers"}
          </button>
          {showCompare && (
            <CompareTable
              rows={board.compare(sized, msf ?? 0)}
              onUse={(code) => {
                setAutoSwitch(null);
                commit({ ...s, supplier: code });
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

function Group({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="text-muted-foreground text-xs font-medium">{label}</span>
      {children}
    </div>
  );
}

/** A segmented choice whose options can be disabled (Segmented in fields.tsx can't). */
function Seg({
  label,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly options: ReadonlyArray<{
    readonly value: string;
    readonly label: string;
    readonly disabled?: boolean;
    readonly title?: string | undefined;
  }>;
  readonly onChange: (value: string) => void;
}) {
  return (
    <fieldset
      aria-label={label}
      className="bg-muted inline-flex flex-wrap gap-0.5 rounded-lg border-0 p-0.5"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          title={o.title}
          disabled={o.disabled}
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={cn(
            "min-h-8 rounded-md px-3 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-40",
            o.value === value
              ? "bg-card text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </fieldset>
  );
}

function NativeSelect({
  label,
  value,
  onChange,
  children,
  disabled,
  className,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly children: ReactNode;
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
}) {
  const id = useId();
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <label htmlFor={id} className="text-muted-foreground text-xs font-medium">
        {label}
      </label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="border-input bg-background focus-visible:ring-ring/50 h-9 w-full min-w-0 rounded-md border px-2 text-sm shadow-xs outline-none focus-visible:ring-[3px] disabled:opacity-60"
      >
        {children}
      </select>
    </div>
  );
}

/**
 * The "Add an upgrade" list. A shadcn Select rather than a native one so the common upgrades
 * (`COMMON_BOARD_UPGRADES`) can be bold: a native option can't be styled in every browser.
 * Picking an option adds it and the list goes back to its placeholder.
 */
function UpgradeSelect({
  menu,
  options,
  placeholder,
  onPick,
}: {
  readonly menu: ReadonlyArray<UpgradeMenuGroup>;
  readonly options: ReadonlyArray<UpgradeMenuOption>;
  readonly placeholder: string;
  readonly onPick: (o: UpgradeMenuOption) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-muted-foreground text-xs font-medium">
        Upgrades
      </label>
      <Select
        value=""
        disabled={!options.length}
        onValueChange={(v) => {
          const o = options[Number(v)];
          if (o) onPick(o);
        }}
      >
        <SelectTrigger id={id} data-adds="" className="h-9 w-full min-w-0 px-2">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent position="popper" align="start" className="max-w-[min(36rem,90vw)]">
          {menu.map((g, i) => [
            i > 0 && <SelectSeparator key={`${g.label}:sep`} />,
            <SelectGroup key={g.label}>
              <SelectLabel className={cn(g.common && "text-foreground font-bold")}>
                {g.label}
              </SelectLabel>
              {g.options.map((o) => (
                <SelectItem
                  key={`${o.kind}:${o.k ?? ""}:${o.v ?? ""}:${o.id ?? ""}:${o.to ?? ""}`}
                  value={String(options.indexOf(o))}
                  className={cn("whitespace-normal", g.common && "font-bold")}
                >
                  {o.text}
                </SelectItem>
              ))}
            </SelectGroup>,
          ])}
        </SelectContent>
      </Select>
    </div>
  );
}

const shortAdder = (a: BoardResolution["adders"][number]) => {
  let t = a.short || a.label;
  const m = a.label.match(/×(\d+)/);
  if (m && !t.includes("×")) t += ` ×${m[1]}`;
  return t;
};

const n2 = (n: number) =>
  n.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * The linerboard combination typed for the board: it stays with the quote and goes to the item
 * when the quote is converted. "Change board" edits it.
 */
function QuotedCombination({
  combination,
  onRemove,
}: {
  readonly combination: BoardCombination;
  readonly onRemove?: () => void;
}) {
  return (
    <p className="text-muted-foreground text-xs" data-testid="quote-board-combination">
      <span className="text-foreground font-medium">Linerboard combination:</span>{" "}
      {combinationText(combination)}
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          className="text-info-ink ml-2 font-medium hover:underline"
        >
          Remove
        </button>
      )}
    </p>
  );
}

/** Until when the supplier's price for a typed board holds. */
function GoodUntil({ date }: { readonly date: string }) {
  return <p className="text-muted-foreground text-xs">Price good until {formatDate(date)}.</p>;
}

/** Why Auto took the supplier it did, when a preferred-supplier rule chose it. */
function PreferredNote({ r }: { readonly r: BoardResolution }) {
  if (!r.preferred) return null;
  return (
    <p className="text-muted-foreground text-xs">
      Preferred supplier for this board (Setup, Board grades).
      {r.cheaper &&
        ` ${r.cheaper.supplier} is ${boardMoney(r.perMSFCAD - r.cheaper.perMSFCAD, "CAD")}/MSF cheaper.`}
    </p>
  );
}

/** The live price line: supplier, tier, base + adders (+ %) = $/MSF, CAD, set-up, warnings. */
export function PriceLine({
  r,
  msf,
}: {
  readonly r: BoardResolution;
  /** How much board it is the price for, which its tier goes by. */
  readonly msf?: number | undefined;
}) {
  if (!r.ok)
    return (
      <div
        role="status"
        className="border-critical bg-muted/60 rounded-md border-l-4 px-3 py-2 text-sm"
      >
        <span className="font-semibold">No price:</span> {r.reason}
      </div>
    );
  const cur = r.currency;
  const asListed = r.basePerMSF === r.perMSF && !r.adders.length && !r.surchargePct;
  if (r.custom)
    return (
      <div
        role="status"
        className={cn(
          "bg-muted/60 rounded-md border-l-4 px-3 py-2 text-sm leading-relaxed tabular-nums [overflow-wrap:anywhere]",
          r.warnings.length > 0 ? "border-warning" : "border-brand",
        )}
      >
        {r.supplier && <span className="font-semibold">{r.supplier}: </span>}
        <span className="font-semibold">{boardMoney(r.perMSF, cur)}/MSF</span>
        {cur === "USD" && (
          <>
            {" "}
            <span className="font-semibold whitespace-nowrap">
              ≈ {boardMoney(r.perMSFCAD, "CAD")} CAD
            </span>{" "}
            <span className="text-muted-foreground">at {r.fx}</span>
          </>
        )}
        <span className="text-muted-foreground">
          {" "}
          · {r.stockPartNo ? `${STOCK_COST_TEXT}, ${r.stockPartNo}` : CUSTOM_BOARD_TEXT}
        </span>
        {r.warnings.map((w) => (
          <p key={w} className="text-warning-ink mt-1 flex items-start gap-1.5 text-sm font-medium">
            <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
            {w}
          </p>
        ))}
      </div>
    );
  return (
    <div
      role="status"
      className="border-brand bg-muted/60 compact:py-1 compact:leading-5 rounded-md border-l-4 px-3 py-2 text-sm leading-relaxed tabular-nums [overflow-wrap:anywhere]"
    >
      {r.auto && <span className="text-muted-foreground">Auto → </span>}
      <span className="font-semibold">
        <PriceBookLink book={r.bookCode} grade={r.grade?.id}>
          {r.supplier}
        </PriceBookLink>
      </span>{" "}
      <span className="text-muted-foreground">{r.tier?.label}</span>:{" "}
      {/* The list price with nothing on it is the price: said once. */}
      {asListed ? "" : boardMoney(r.basePerMSF, cur)}
      {r.adders
        .filter((a) => !a.size)
        .map((a) => (
          <span key={`${a.id ?? a.label}`}>
            {" "}
            + {n2(a.perMSF)} {shortAdder(a)}
          </span>
        ))}
      {r.surchargePct ? ` + ${r.surchargePct}%` : ""}
      {r.adders
        .filter((a) => a.size)
        .map((a) => (
          <span key={`size-${a.label}`}>
            {" "}
            + {n2(a.perMSF)} small sheet
            {/small.?sheet/i.test(a.label) ? "" : ` (${a.label})`}
          </span>
        ))}
      {asListed ? "" : " = "}
      <span className="font-semibold">{boardMoney(r.perMSF, cur)}/MSF</span>
      {cur === "USD" && (
        <>
          {" "}
          <span className="font-semibold whitespace-nowrap">
            ≈ {boardMoney(r.perMSFCAD, "CAD")} CAD
          </span>{" "}
          <span className="text-muted-foreground">at {r.fx}</span>
        </>
      )}
      {r.setupCharge ? (
        <span className="text-muted-foreground">
          {" "}
          · setup {boardMoney(r.setupCharge, "CAD")}
          {cur === "USD" ? ` (${boardMoney(r.setupChargeSupplier ?? 0, "USD")})` : ""} per order
        </span>
      ) : null}
      {r.insertCharge && (
        <span className="text-muted-foreground">
          {" "}
          · insert charge {n2(r.insertCharge.pct)}%, at least{" "}
          {boardMoney(r.insertCharge.minSupplier, cur)}, per order
        </span>
      )}
      {msf !== undefined && msf > 0 && (
        <span className="text-muted-foreground"> · for {formatNumber(msf)} MSF</span>
      )}
      {r.grade && (r.grade.code || r.grade.combo || r.make) && (
        <span className="text-muted-foreground text-xs">
          {" · "}
          <span data-testid="board-made-of">
            {[r.grade.code, r.make ? boardMakeText(r.make) : r.grade.combo]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
      )}
      {/* A price list's notes run long: a line each, all of it on hover or a press. */}
      {r.warnings.length > 0 && (
        <ul className="text-warning-ink mt-0.5 space-y-0.5 text-xs leading-4">
          {r.warnings.map((w) => (
            <li key={w} className="flex gap-1.5">
              <span aria-hidden>•</span>
              <CutLine text={w} />
            </li>
          ))}
        </ul>
      )}
      <PreferredNote r={r} />
    </div>
  );
}

function CompareTable({
  rows,
  onUse,
}: {
  readonly rows: ReadonlyArray<BoardResolution>;
  readonly onUse: (code: string) => void;
}) {
  if (!rows.length) return <p className="text-muted-foreground text-sm">No price books loaded.</p>;
  const best = rows.find((r) => r.ok);
  return (
    <div className="mt-1 overflow-hidden rounded-lg border">
      <table className="w-full text-sm">
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.bookCode ?? r.supplier}
              className={cn("border-b last:border-b-0", r === best && "bg-success-soft/60")}
            >
              <td className="px-3 py-1.5 whitespace-nowrap">
                <span className="font-semibold">{r.supplier}</span>
                {r === best && <span className="text-muted-foreground text-xs"> cheapest</span>}
              </td>
              <td className={cn(fillColumn, "text-muted-foreground px-3 py-1.5 text-xs")}>
                <OneLine fill className="min-w-16">
                  {r.ok
                    ? [
                        r.tier?.label,
                        r.grade?.code,
                        r.setupCharge ? `setup ${boardMoney(r.setupCharge, "CAD")}` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : r.reason}
                </OneLine>
              </td>
              <td className="px-3 py-1.5 text-right whitespace-nowrap tabular-nums">
                {r.ok ? (
                  <>
                    {r.currency === "USD" && (
                      <span className="text-muted-foreground mr-2 hidden text-xs sm:inline">
                        {boardMoney(r.perMSF, "USD")}
                      </span>
                    )}
                    <span className="font-semibold">{boardMoney(r.perMSFCAD, "CAD")}</span>
                    <span className="text-muted-foreground text-xs"> /MSF CAD</span>
                  </>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </td>
              <td className="px-2 py-1.5 text-right">
                {r.ok && r.bookCode && (
                  <button
                    type="button"
                    onClick={() => onUse(r.bookCode!)}
                    aria-label={`Use ${r.supplier}`}
                    className="border-border bg-card hover:bg-muted min-h-8 rounded-md border px-2.5 text-xs font-semibold"
                  >
                    Use
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
