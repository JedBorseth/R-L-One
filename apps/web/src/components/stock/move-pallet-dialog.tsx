import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { type MovedPallet, type PalletMove, PalletsMoved, type StockPallet } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { ForkliftIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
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
import { useScans } from "@/lib/use-scans";
import { locationCodesAtom, movePalletsAtom, palletAtom, stockKey } from "@/rpc/stock";
import { stocktakeKey } from "@/rpc/stocktakes";
import { FormAlert } from "./form-alert";
import { mutationErrorMessage } from "./rpc-errors";

/** The pallet a row's Move button opens the dialog with. */
export interface MovePalletTarget {
  readonly id: number;
  readonly partNo: string;
  readonly quantity: number;
  readonly locationCode: string;
}

/** The pallet number typed or scanned off a load tag; null when it is not one yet. */
export const palletNumber = (text: string): number | null => {
  const match = /^#?\s*(\d{1,9})$/.exec(text.trim());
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
  touch = false,
  onMoved,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Left out, the dialog asks for a pallet's number, and for the next once it is moved. */
  readonly pallets?: ReadonlyArray<MovePalletTarget> | null;
  /** On the forklift's own screen: sized for gloves. */
  readonly touch?: boolean;
  readonly onMoved?: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={touch ? touchDialog : "sm:max-w-[480px]"}>
        {open &&
          (chosen === null ? (
            <MoveByNumber />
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

/** One pallet after another, by number: a truckload put away without closing the dialog. */
function MoveByNumber() {
  const move = useMovePallets();
  const [asked, setAsked] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Where the last pallet went, offered for the next one. */
  const [last, setLast] = useState<{ readonly palletId: number; readonly to: string } | null>(null);
  const scans = useScans({
    // Looked up when Enter ends it: a scanner presses it after the last digit.
    take: (code) => {
      const id = palletNumber(code);
      setAsked(id);
      setError(id === null ? "Enter the pallet number from its load tag." : null);
    },
    busy: saving,
    unfinished: asked !== null,
  });
  const { waiting } = scans;

  const save = async (pallet: StockPallet, to: string, lookAgain: () => void) => {
    setSaving(true);
    setError(null);
    const failed = await move([{ palletId: pallet.id, from: pallet.locationCode, to }]);
    setSaving(false);
    if (failed !== null) {
      // So it shows where the pallet is now, and the next press moves it from there.
      lookAgain();
      return setError(
        failed.moved.length > 0
          ? `${failed.message} It was not moved. Pick a location to move it from there.`
          : failed.message,
      );
    }
    setLast({ palletId: pallet.id, to });
    setAsked(null);
    scans.setText((now) => (palletNumber(now) === pallet.id ? "" : now));
    scans.boxProps.ref.current?.focus();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{asked === null ? "Move a pallet" : `Move pallet #${asked}`}</DialogTitle>
        <DialogDescription>
          Scan its load tag, or type the pallet number and press Find. Then pick where it goes.
        </DialogDescription>
      </DialogHeader>
      {last !== null && asked === null && (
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
          scans.scanned(scans.text);
        }}
      >
        <Field>
          <FieldLabel htmlFor="move-pallet-no">Pallet number</FieldLabel>
          <div className="flex gap-2">
            {/* It reads "#274" itself, as the app writes a pallet. */}
            <Input
              id="move-pallet-no"
              {...scans.boxProps}
              inputMode="numeric"
              autoFocus
              onChange={(e) => {
                scans.setText(e.currentTarget.value);
                // Another pallet being typed: this one is no longer asked about. Not with others
                // waiting, which would come up under what is being typed.
                if (saving || waiting.length > 0) return;
                setAsked(null);
                setError(null);
              }}
            />
            <Button type="submit" variant="outline">
              Find
            </Button>
          </div>
        </Field>
      </form>
      {waiting.length > 0 && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>
            {asked === null ? "Next" : `After #${asked}`}: {waiting.join(", ")}
          </span>
          {asked !== null && !saving && (
            <Button type="button" variant="outline" size="sm" onClick={scans.next}>
              Leave #{asked} where it is
            </Button>
          )}
        </div>
      )}
      <Refusal message={error} />
      {asked !== null && (
        <FoundPallet
          key={asked}
          palletId={asked}
          saving={saving}
          last={last?.to ?? null}
          onPick={(pallet, to, lookAgain) => void save(pallet, to, lookAgain)}
          onPallet={scans.scanned}
        />
      )}
    </>
  );
}

/** What is on the pallet asked for and where it is, so the driver sees it is the right one. */
function FoundPallet({
  palletId,
  saving,
  last,
  onPick,
  onPallet,
}: {
  readonly palletId: number;
  readonly saving: boolean;
  readonly last: string | null;
  readonly onPick: (pallet: StockPallet, to: string, lookAgain: () => void) => void;
  /** Another pallet's number, scanned where the location goes. */
  readonly onPallet: (code: string) => void;
}) {
  const atom = palletAtom(palletId);
  const result = useAtomValue(atom);
  const lookAgain = useAtomRefresh(atom);
  if (AsyncResult.isFailure(result) && !result.waiting) {
    return <FormAlert message={mutationErrorMessage(result.cause)} />;
  }
  if (!AsyncResult.isSuccess(result)) return <FieldDescription>Looking…</FieldDescription>;
  const pallet = result.value[0];
  if (!pallet) {
    return <p className="text-critical-ink text-sm font-medium">No pallet #{palletId} in stock.</p>;
  }
  if (pallet.partKind === "board") {
    return (
      <p className="text-critical-ink text-sm font-medium">
        #{palletId} is board, which is kept by the sheet, with no location.
      </p>
    );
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
        <Button
          type="button"
          size="lg"
          className="h-12"
          disabled={saving}
          onClick={() => onPick(pallet, last, lookAgain)}
        >
          Put at {last} again
        </Button>
      )}
      <WhereTo
        disabled={saving}
        at={pallet.locationCode}
        onPick={(to) => onPick(pallet, to, lookAgain)}
        onPallet={onPallet}
      />
    </>
  );
}

/** The locations in use, to pick one: pressing it saves. */
function WhereTo({
  at,
  disabled,
  onPick,
  onPallet,
}: {
  /** Where the pallets are now, which is no choice; null when they are in several places. */
  readonly at: string | null;
  readonly disabled: boolean;
  readonly onPick: (code: string) => void;
  /** Given, a pallet's number entered here is the next pallet's. */
  readonly onPallet?: (code: string) => void;
}) {
  const [filter, setFilter] = useState("");
  const locations = AsyncResult.getOrElse(useAtomValue(locationCodesAtom), () => []).filter(
    (l) => l.active,
  );
  const wanted = locationText(filter);
  const shown = locations.filter(
    (l) => locationText(l.code).includes(wanted) || locationText(l.description).includes(wanted),
  );
  /** The location scanned, or the only one that what was typed can be. */
  const enter = () => {
    const exact = locations.find((l) => locationText(l.code) === wanted);
    if (exact === undefined && onPallet !== undefined && palletNumber(filter) !== null) {
      setFilter("");
      return onPallet(filter);
    }
    const to = exact ?? (wanted !== "" && shown.length === 1 ? shown[0] : undefined);
    if (to !== undefined && to.code !== at) onPick(to.code);
  };
  return (
    <Field>
      <FieldLabel htmlFor="move-pallet-filter">Where to</FieldLabel>
      <Input
        id="move-pallet-filter"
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
      {shown.length === 0 && <FieldDescription>No location matches.</FieldDescription>}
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
