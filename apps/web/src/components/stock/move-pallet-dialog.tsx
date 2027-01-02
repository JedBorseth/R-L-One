import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { type MovedPallet, type PalletMove, PalletsMoved, type StockPallet } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { ForkliftIcon } from "lucide-react";
import { useEffect, useEffectEvent, useReducer, useRef, useState } from "react";
import { toast } from "sonner";
import { useSavingDialog } from "@/components/confirm";
import { failureOf } from "@/components/customers/customer-meta";
import type { Column } from "@/components/data-table";
import { touchDialog } from "@/components/floor/touch";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { dateTime, formatInteger, formatNumber } from "@/lib/format";
import { useScanQueue, useTakesScans } from "@/lib/scans";
import { scanTarget } from "@/lib/touch-screen";
import {
  fetchPalletAtom,
  locationCodesAtom,
  movePalletsAtom,
  palletAtom,
  stockKey,
} from "@/rpc/stock";
import { stocktakeKey } from "@/rpc/stocktakes";
import { FormAlert } from "./form-alert";
import { nextMove, noMoves, type PalletRun } from "./move-queue";
import { mutationErrorMessage } from "./rpc-errors";

/** The pallet a row's Move button opens the dialog with. */
export interface MovePalletTarget {
  readonly id: number;
  readonly partNo: string;
  readonly quantity: number;
  readonly locationCode: string;
}

/** The pallet number typed or scanned off a load tag ("274", "#274", "P274"); null when it is not one yet. */
export const palletNumber = (text: string): number | null => {
  const match = /^P?\s*#?\s*(\d{1,9})$/i.exec(text.trim());
  const id = match ? Number(match[1]) : 0;
  return id > 0 ? id : null;
};

/** Pallet numbers in words: "#12", "#12 and #14", "#12, #14 and 3 more". */
const palletsNamed = (ids: ReadonlyArray<number>) => {
  const shown = ids.slice(0, ids.length > 3 ? 2 : 3).map((id) => `#${id}`);
  const more = ids.length - shown.length;
  const all = more > 0 ? [...shown, `${formatInteger(more)} more`] : shown;
  return all.length === 1 ? all[0]! : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
};
const pallets = (ids: ReadonlyArray<number>) =>
  `${ids.length === 1 ? "Pallet" : "Pallets"} ${palletsNamed(ids)}`;

/** Where pallets somebody else moved meanwhile are now, and who took them there. */
const movedMeanwhile = (moved: ReadonlyArray<MovedPallet>) =>
  moved
    .map(
      (m) =>
        `Pallet #${m.palletId} has moved since you opened it: it is now at ${m.locationCode}` +
        // The time ends in "p.m.", which is stop enough.
        (m.movedBy === null ? "" : `, moved by ${m.movedBy}`) +
        (m.movedAt === null ? "." : ` at ${dateTime(m.movedAt)}`),
    )
    .join(" ");

/** `text` as locations are told apart: capitals and spaces make no difference. */
const locationText = (text: string) => text.replace(/\s+/g, "").toLowerCase();

/** The locations in use, and the one whose label says `text`. */
function useLocations() {
  const result = useAtomValue(locationCodesAtom);
  const all = AsyncResult.getOrElse(result, () => []).filter((l) => l.active);
  return {
    all,
    /** Still being fetched: none of them means nothing yet. */
    loading: AsyncResult.isInitial(result),
    failed: AsyncResult.isFailure(result) && all.length === 0 ? result.cause : null,
    labelled: (text: string) => all.find((l) => locationText(l.code) === locationText(text)),
  };
}

/** Moves pallets, says so with an Undo, and hands back what somebody else moved meanwhile. */
function useMovePallets() {
  const move = useAtomSet(movePalletsAtom, { mode: "promiseExit" });
  const send = (moves: ReadonlyArray<PalletMove>) =>
    move({ payload: { moves: [...moves] }, reactivityKeys: [stockKey, stocktakeKey] });
  const undo = async (moves: ReadonlyArray<PalletMove>) => {
    const ids = moves.map((m) => m.palletId);
    const exit = await send(moves);
    if (Exit.isSuccess(exit)) toast.success(`${pallets(ids)} put back`);
    else toast.error(`${pallets(ids)} not put back`, { description: movedOrFailed(exit).message });
  };
  return async (moves: ReadonlyArray<PalletMove & { readonly from: string }>) => {
    const exit = await send(moves);
    if (!Exit.isSuccess(exit)) return movedOrFailed(exit);
    const went = moves.filter((m) => m.from !== m.to);
    const ids = moves.map((m) => m.palletId);
    toast.success(`${pallets(ids)} ${ids.length === 1 ? "is" : "are"} at ${moves[0]!.to}`, {
      duration: 10_000,
      ...(went.length === 0
        ? {}
        : {
            action: {
              label: "Undo",
              onClick: () =>
                void undo(went.map((m) => ({ palletId: m.palletId, from: m.to, to: m.from }))),
            },
          }),
    });
    return null;
  };
}

const isPalletsMoved = Schema.is(PalletsMoved);
const movedOrFailed = (
  exit: Exit.Failure<unknown, unknown>,
): { readonly message: string; readonly moved: ReadonlyArray<MovedPallet> } => {
  const failure = failureOf(exit);
  if (isPalletsMoved(failure)) {
    const { pallets: moved } = failure;
    return { message: movedMeanwhile(moved), moved };
  }
  return { message: mutationErrorMessage(exit.cause), moved: [] };
};

/**
 * Put pallets away, or move them: their numbers (from the list, or typed or scanned off a load
 * tag), then the location, which saves. Nothing about a pallet changes but where it is. One that
 * somebody else has moved since it was looked at stays where it is until the move is chosen again.
 */
export function MovePalletDialog({
  open,
  onOpenChange,
  pallets: chosen = null,
  startWith = null,
  touch = false,
  onMoved,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Left out, the dialog asks for a pallet's number, and for the next once it is moved. */
  readonly pallets?: ReadonlyArray<MovePalletTarget> | null;
  /** The pallet whose tag was scanned to open it: asked about first, with no `pallets`. */
  readonly startWith?: number | null;
  /** On the forklift's own screen: sized for gloves. */
  readonly touch?: boolean;
  readonly onMoved?: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={touch ? touchDialog : "sm:max-w-[480px]"}>
        {open &&
          (chosen === null ? (
            <MoveByNumber startWith={startWith} />
          ) : (
            <MoveChosen
              pallets={chosen}
              onDone={() => {
                onOpenChange(false);
                onMoved?.();
              }}
            />
          ))}
      </DialogContent>
    </Dialog>
  );
}

/** The pallets a list's row or ticks opened it with. */
function MoveChosen({
  pallets: opened,
  onDone,
}: {
  readonly pallets: ReadonlyArray<MovePalletTarget>;
  readonly onDone: () => void;
}) {
  const move = useMovePallets();
  // As the list had them when it opened; one somebody else moves meanwhile is said, not followed.
  const [seen, setSeen] = useState(opened);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const only = seen.length === 1 ? seen[0]! : null;
  const places = [...new Set(seen.map((p) => p.locationCode))];
  const locations = useLocations();
  useSavingDialog(saving);

  const save = async (to: string) => {
    setSaving(true);
    setError(null);
    const failed = await move(seen.map((p) => ({ palletId: p.id, from: p.locationCode, to })));
    setSaving(false);
    if (failed === null) return onDone();
    setSeen((now) =>
      now.map((p) => {
        const moved = failed.moved.find((m) => m.palletId === p.id);
        return moved ? { ...p, locationCode: moved.locationCode } : p;
      }),
    );
    setError(
      failed.moved.length > 0
        ? `${failed.message} Nothing was moved. Pick a location to move ${seen.length === 1 ? "it" : "them"} from there.`
        : failed.message,
    );
  };
  const scans = useScanQueue({
    take: (code) => {
      const to = locations.labelled(code);
      if (to === undefined) return setError(`${code} is not a location.`);
      return save(to.code);
    },
    busy: saving || locations.loading,
  });
  useTakesScans((code) => () => scans.add(code));

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {only ? `Move pallet #${only.id}` : `Move ${formatInteger(seen.length)} pallets`}
        </DialogTitle>
        <DialogDescription>
          {only
            ? `${formatNumber(only.quantity)} of ${only.partNo}, now at ${only.locationCode}. Pick where it goes.`
            : `${palletsNamed(seen.map((p) => p.id))}, now at ${places.slice(0, 4).join(", ")}${places.length > 4 ? ` and ${places.length - 4} more` : ""}. Pick where they all go.`}
        </DialogDescription>
      </DialogHeader>
      <Refusal message={error} />
      <WhereTo
        disabled={saving}
        at={places.length === 1 ? places[0]! : null}
        onPick={(to) => void save(to)}
      />
    </>
  );
}

/**
 * One pallet after another, by number: a truckload put away without closing the dialog, or touching
 * it. A tag scanned is a pallet and a location's label its place, whichever box has the cursor.
 */
function MoveByNumber({ startWith }: { readonly startWith: number | null }) {
  const move = useMovePallets();
  const look = useAtomSet(fetchPalletAtom, { mode: "promiseExit" });
  const locations = useLocations();
  const [moves, step] = useReducer(nextMove, startWith, (palletId) =>
    palletId === null ? noMoves : nextMove(noMoves, { tag: "pallet", palletId }),
  );
  const { open, runs, last } = moves;
  const [text, setText] = useState(startWith === null ? "" : String(startWith));
  const box = useRef<HTMLInputElement>(null);
  /** The pallet asked about, as it is shown. */
  const seen = useRef<{ readonly palletId: number; readonly at: string } | null>(null);
  useSavingDialog(runs.length > 0);

  const ask = (palletId: number) => {
    step({ tag: "pallet", palletId });
    setText(String(palletId));
    box.current?.focus();
    // Once it is drawn: the next one is typed over it.
    requestAnimationFrame(() => box.current?.select());
  };
  // Opened on a pallet, the next one is typed over its number too.
  useEffect(() => {
    const frame = requestAnimationFrame(() => box.current?.select());
    return () => cancelAnimationFrame(frame);
  }, []);
  const putAt = (to: string) => {
    step({ tag: "place", to, seen: seen.current });
    setText((now) => (palletNumber(now) === open ? "" : now));
    box.current?.focus();
  };

  const scans = useScanQueue({
    take: (code) => {
      const to = locations.labelled(code);
      const palletId = palletNumber(code);
      if (to !== undefined) putAt(to.code);
      else if (palletId !== null) ask(palletId);
      else step({ tag: "unknown", why: `${code} is neither a pallet nor a location.` });
    },
    // Which of the two a code is can't be said before.
    busy: locations.loading,
  });
  useTakesScans((code) => () => scans.add(code));

  /** Typed and sent: a pallet's number, or a location here too. */
  const enter = () => {
    const palletId = palletNumber(text);
    const to = palletId === null ? locations.labelled(text) : undefined;
    if (palletId !== null) ask(palletId);
    else if (to !== undefined) putAt(to.code);
    else step({ tag: "unknown", why: "Enter the pallet number from its load tag." });
  };

  /** Why `run` was not made, and whether it can be tried again; null once it is. */
  const save = async ({ palletId, to, from }: PalletRun) => {
    let at = from;
    if (at === undefined) {
      const exit = await look({ payload: { palletId, limit: 1 } });
      if (!Exit.isSuccess(exit)) return { why: mutationErrorMessage(exit.cause), again: true };
      const why = cannotMove(palletId, exit.value[0]);
      if (why !== null) return { why, again: false };
      at = exit.value[0]!.locationCode;
    }
    const failed = at === to ? null : await move([{ palletId, from: at, to }]);
    if (failed === null) return null;
    return {
      why:
        failed.moved.length > 0
          ? `${failed.message} Pick a location to move it from there.`
          : failed.message,
      again: true,
    };
  };
  const running = useRef<PalletRun | null>(null);
  const [first] = runs;
  const saveFirst = useEffectEvent(async (run: PalletRun) => {
    running.current = run;
    const refused = await save(run);
    running.current = null;
    if (refused === null) return step({ tag: "moved" });
    step({ tag: "refused", ...refused });
  });
  useEffect(() => {
    if (first !== undefined && running.current === null) void saveFirst(first);
  }, [first]);

  // Another number being typed: what is under it is not about that one.
  const other = open !== null && text.trim() !== "" && palletNumber(text) !== open;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{open === null ? "Move a pallet" : `Move pallet #${open}`}</DialogTitle>
        <DialogDescription>
          Scan its load tag, then the location's label, one pallet after another. Or type the pallet
          number, press Find and pick where it goes.
        </DialogDescription>
      </DialogHeader>
      {/* Not while others save: that is said below, and the window can't be closed yet. */}
      {last !== null && open === null && runs.length === 0 && (
        <p
          role="status"
          className="bg-success-soft text-success-ink rounded-lg px-3 py-2.5 text-sm"
        >
          Pallet #{last.palletId} is at {last.to}. Enter the next pallet, or close.
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          enter();
        }}
      >
        <Field>
          <FieldLabel htmlFor="move-pallet-no">Pallet number</FieldLabel>
          <div className="flex gap-2">
            {/* It reads "#274" itself, as the app writes a pallet. */}
            <Input
              id="move-pallet-no"
              {...scanTarget}
              ref={box}
              reads="text"
              autoComplete="off"
              inputMode="numeric"
              autoFocus
              value={text}
              onChange={(e) => setText(e.currentTarget.value)}
            />
            <Button type="submit" variant="outline">
              Find
            </Button>
          </div>
        </Field>
      </form>
      {runs.length > 0 && (
        <p role="status" className="text-sm">
          Saving {runs.map((r) => `#${r.palletId} to ${r.to}`).join(", ")}
        </p>
      )}
      {locations.loading && scans.waiting.length > 0 && (
        <p role="status" className="text-sm">
          Scanned: {scans.waiting.join(", ")}. Waiting for the locations to load.
        </p>
      )}
      {moves.left.length > 0 && (
        <div role="status" className="flex flex-wrap items-center gap-2 text-sm">
          Still where they were:
          {moves.left.map((id) => (
            <Button key={id} type="button" variant="outline" size="sm" onClick={() => ask(id)}>
              #{id}
            </Button>
          ))}
        </div>
      )}
      {/* Kept through the next scans, which a `Refusal` is not. */}
      {moves.refused.map(({ palletId, why }) => (
        <div key={palletId} className="flex items-start gap-2 *:first:flex-1">
          <FormAlert message={`#${palletId} was not moved. ${why}`} />
          {palletId !== open && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={`OK, #${palletId} was not moved`}
              onClick={() => step({ tag: "read", palletId })}
            >
              OK
            </Button>
          )}
        </div>
      ))}
      {moves.error !== null && <FormAlert message={moves.error} />}
      {open !== null && (
        <div className={other ? "hidden" : "contents"}>
          <FoundPallet
            key={open}
            palletId={open}
            last={last?.to ?? null}
            onSeen={(at) => {
              seen.current = at === null ? null : { palletId: open, at };
            }}
            onPick={putAt}
            onPallet={ask}
          />
        </div>
      )}
    </>
  );
}

/** Why `pallet` can't be put at a location, or null when it can. */
const cannotMove = (palletId: number, pallet: StockPallet | undefined) =>
  pallet === undefined
    ? `No pallet #${palletId} in stock.`
    : pallet.partKind === "board"
      ? `#${palletId} is board, which is kept by the sheet, with no location.`
      : null;

/** What is on the pallet asked for and where it is, so the driver sees it is the right one. */
function FoundPallet({
  palletId,
  last,
  onSeen,
  onPick,
  onPallet,
}: {
  readonly palletId: number;
  readonly last: string | null;
  /** Told where it is shown to be, which a move is made from. */
  readonly onSeen: (at: string | null) => void;
  readonly onPick: (to: string) => void;
  /** Another pallet's number, typed where the location goes. */
  readonly onPallet: (palletId: number) => void;
}) {
  const atom = palletAtom(palletId);
  const result = useAtomValue(atom);
  const lookAgain = useAtomRefresh(atom);
  // As it is now, not as an earlier look at it found it.
  const [looked] = useState(!AsyncResult.isInitial(result));
  useEffect(() => {
    if (looked) lookAgain();
  }, [looked, lookAgain]);
  const pallet = AsyncResult.isSuccess(result) ? result.value[0] : undefined;
  const at = result.waiting || pallet === undefined ? null : pallet.locationCode;
  const tellSeen = useEffectEvent(onSeen);
  useEffect(() => {
    tellSeen(at);
    return () => tellSeen(null);
  }, [at]);
  if (AsyncResult.isFailure(result) && !result.waiting) {
    return <FormAlert message={mutationErrorMessage(result.cause)} />;
  }
  if (!AsyncResult.isSuccess(result)) return <FieldDescription>Looking…</FieldDescription>;
  const why = cannotMove(palletId, pallet);
  if (pallet === undefined || why !== null) {
    return <p className="text-critical-ink text-sm font-medium">{why}</p>;
  }
  return (
    <>
      <div className="grid gap-0.5 text-sm" data-testid="found-pallet">
        <p className="text-base font-semibold">Now at {pallet.locationCode}</p>
        <p className="font-medium">
          {formatNumber(pallet.quantity)} of <span className="font-mono">{pallet.partNo}</span>
        </p>
        <p className="text-muted-foreground">
          {[
            pallet.partDescription,
            pallet.customerName,
            pallet.worksOrderNo === null ? "Free" : `Job ${pallet.worksOrderNo}`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      {last !== null && last !== pallet.locationCode && (
        <Button type="button" size="lg" className="h-12" onClick={() => onPick(last)}>
          Put at {last} again
        </Button>
      )}
      <WhereTo at={pallet.locationCode} onPick={onPick} onPallet={onPallet} />
    </>
  );
}

/** The locations in use, to pick one: pressing it saves. */
function WhereTo({
  at,
  disabled = false,
  onPick,
  onPallet,
}: {
  /** Where the pallets are now, which is no choice; null when they are in several places. */
  readonly at: string | null;
  readonly disabled?: boolean;
  readonly onPick: (code: string) => void;
  /** Given, a pallet's number entered here is the next pallet's. */
  readonly onPallet?: (palletId: number) => void;
}) {
  const [filter, setFilter] = useState("");
  const locations = useLocations();
  const wanted = locationText(filter);
  const shown = locations.all.filter(
    (l) => locationText(l.code).includes(wanted) || locationText(l.description).includes(wanted),
  );
  /** The location typed, or the only one that what was typed can be. */
  const enter = () => {
    const exact = locations.labelled(filter);
    const palletId = palletNumber(filter);
    if (exact === undefined && onPallet !== undefined && palletId !== null) {
      setFilter("");
      return onPallet(palletId);
    }
    const to = exact ?? (wanted !== "" && shown.length === 1 ? shown[0] : undefined);
    if (to !== undefined && to.code !== at) onPick(to.code);
  };
  return (
    <Field>
      <FieldLabel htmlFor="move-pallet-filter">Where to</FieldLabel>
      <Input
        id="move-pallet-filter"
        {...scanTarget}
        autoComplete="off"
        placeholder="Location code or name"
        value={filter}
        enterKeyHint="go"
        onChange={(e) => setFilter(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.ctrlKey || e.metaKey) return;
          e.preventDefault();
          if (!e.repeat && !disabled) enter();
        }}
      />
      <ul
        aria-label="Locations"
        className="grid max-h-[45dvh] grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3"
      >
        {shown.map((l) => (
          <li key={l.code}>
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-11 w-full flex-col items-start gap-0 whitespace-normal py-2 text-left"
              disabled={disabled || l.code === at}
              onClick={() => onPick(l.code)}
            >
              <span className="font-mono font-semibold">{l.code}</span>
              {l.description && l.description !== l.code && (
                <span className="text-muted-foreground text-xs font-normal">{l.description}</span>
              )}
            </Button>
          </li>
        ))}
      </ul>
      {locations.loading ? (
        <FieldDescription>Loading the locations…</FieldDescription>
      ) : locations.failed !== null ? (
        <FormAlert message={mutationErrorMessage(locations.failed)} />
      ) : (
        shown.length === 0 && <FieldDescription>No location matches.</FieldDescription>
      )}
    </Field>
  );
}

/** Move, on an open pallet's row; board is kept by the sheet, with no location. */
export const palletMoveColumn = (
  onMove: (pallet: MovePalletTarget) => void,
): Column<StockPallet> => ({
  header: "",
  keep: true,
  cell: (p) =>
    p.partKind !== "board" && p.quantity > 0 && p.closedAt === null ? (
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Move pallet ${p.id}`}
        onClick={() => onMove(p)}
      >
        <ForkliftIcon />
        Move
      </Button>
    ) : null,
});
