import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type AddedBoard,
  type BoardCombination,
  type BoardSpec,
  cleanCombination,
  type IsoDate,
  type Wall,
} from "@rl-one/domain";
import {
  BOARD_LINERS,
  type BoardLiner,
  boardMoney,
  boardSpecOf,
  ectOfGradeKey,
  fluteWall,
  gradeLabel,
  type QuotingContext,
  STOCK_FLUTES,
} from "@rl-one/domain/quoting";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { BoardCombinationEditor } from "@/components/estimating/board-combination";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { cadTwin } from "@/lib/price-twin";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { supplierMaterialsAtom } from "@/rpc/estimating";
import { addBoardAtom, addBoardKeys } from "@/rpc/price-books";
import { suppliersAtom } from "@/rpc/suppliers";
import { FieldGrid, NumberInput, QField, SelectInput, TextInput } from "./fields";

/**
 * "Add a board that isn't listed" (docs/quoting.md): a board the price books don't have, with
 * the price the supplier gave for it, typed without leaving the quote. It is used on this
 * quote only, or (staff who may change the board list) also put on the list for everyone.
 *
 * The convert dialog opens the same form with `listOnly`: the job needs a grade on the board
 * list to buy, so there it only adds to the list, filled in from the quote.
 */
export interface AddBoardDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Where the form starts: the quote's board, typed or not. */
  readonly board: BoardSpec;
  readonly ctx: QuotingContext;
  /** The order's MSF, to price the boards already listed. */
  readonly msf?: number | undefined;
  /** The board to quote on: with its typed price, or one a price book lists. */
  readonly onUse?: ((board: BoardSpec) => void) | undefined;
  /** Only add it to the board list, and say what it added. */
  readonly listOnly?: ((added: AddedBoard) => void) | undefined;
}

export function AddBoardDialog(props: AddBoardDialogProps) {
  const { open, onOpenChange, listOnly, board } = props;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {listOnly
              ? "Add it to the board list"
              : board.custom
                ? "Change the board"
                : "Add a board"}
          </DialogTitle>
          <DialogDescription>
            {listOnly
              ? "For everyone: the grade, the supplier's price for it, and the supplier's price list. The quote's price stays as it is."
              : "Your quote stays open behind this and picks the new board."}
          </DialogDescription>
        </DialogHeader>
        {open && <AddBoardForm {...props} />}
      </DialogContent>
    </Dialog>
  );
}

const WALLS: ReadonlyArray<{ readonly value: Wall; readonly label: string }> = [
  { value: "SW", label: "Single" },
  { value: "DW", label: "Double" },
];
/** A supplier who is not on file: the name is typed. */
const NOT_ON_FILE = "other";

type Scope = "quote" | "everyone";

function AddBoardForm({ board, ctx, msf, onUse, listOnly, onOpenChange }: AddBoardDialogProps) {
  const access = useAccess();
  const canList = access.canCall("addBoard");
  const add = useAtomSet(addBoardAtom, { mode: "promiseExit" });
  const suppliersResult = useAtomValue(suppliersAtom);
  const was = board.custom;

  const [ect, setEct] = useState<number | null>(() =>
    was || listOnly ? ectOfGradeKey(board.grade) : null,
  );
  const [wall, setWallState] = useState<Wall>(board.wall);
  const [flute, setFlute] = useState(() =>
    board.flute && STOCK_FLUTES.includes(board.flute) && fluteWall(board.flute) === board.wall
      ? board.flute
      : "",
  );
  const [liner, setLiner] = useState<BoardLiner>(board.liner);
  const [price, setPrice] = useState<number | null>(was?.perMSF ?? null);
  const [goodUntil, setGoodUntil] = useState<string>(was?.goodUntil ?? "");
  const [scope, setScope] = useState<Scope>("quote");
  const [combination, setCombination] = useState<BoardCombination | null>(
    board.combination ?? null,
  );
  const [showCombination, setShowCombination] = useState(board.combination !== undefined);
  // The make-up typed, to keep with the board on the quote and give the grade.
  const typed = cleanCombination(combination);
  const withCombination = <T extends object>(spec: T): T & { combination?: BoardCombination } =>
    typed === null ? spec : { ...spec, combination: typed };
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // Who sells it: the suppliers with a price list or a grade on the board list first, then
  // everyone else on file. A price list need not say which supplier's it is.
  const listedResult = useAtomValue(
    queryIf(access.canCall("listSupplierMaterials"), () => supplierMaterialsAtom({})),
  );
  const listedBoards = AsyncResult.getOrElse(listedResult, () => null);
  const books = ctx.board.books;
  const suppliers = useMemo(() => {
    const onFile = AsyncResult.isSuccess(suppliersResult)
      ? suppliersResult.value.filter((s) => !s.inactive)
      : [];
    const names = new Map<string, string>();
    for (const b of books)
      if (b.active && b.supplierCode && !names.has(b.supplierCode))
        names.set(b.supplierCode, onFile.find((s) => s.code === b.supplierCode)?.name ?? b.name);
    for (const m of listedBoards ?? []) {
      const seller = onFile.find((s) => s.code === m.supplierCode);
      if (m.active && seller && !names.has(seller.code)) names.set(seller.code, seller.name);
    }
    if (was?.supplierCode && !names.has(was.supplierCode))
      names.set(was.supplierCode, was.supplierName || was.supplierCode);
    const byName = (a: readonly [string, string], b: readonly [string, string]) =>
      a[1].localeCompare(b[1]);
    return {
      board: [...names].sort(byName),
      other: onFile
        .filter((s) => !names.has(s.code))
        .map((s) => [s.code, s.name] as const)
        .sort(byName),
    };
  }, [suppliersResult, listedBoards, books, was]);
  const [supplier, setSupplier] = useState<string>(
    () =>
      was?.supplierCode ??
      (was?.supplierName
        ? NOT_ON_FILE
        : (books.find((b) => b.code === board.supplier)?.supplierCode ?? "")),
  );
  // Couriers and utilities are suppliers too: only who sells board is offered, until asked.
  const [allSuppliers, setAllSuppliers] = useState(false);
  const shownOthers = suppliers.other.filter(
    ([code]) =>
      allSuppliers ||
      (suppliers.board.length === 0 && !AsyncResult.isInitial(listedResult)) ||
      code === supplier,
  );
  const [typedName, setTypedName] = useState(was?.supplierName ?? "");
  const supplierBooks = books.filter((b) => b.active && b.supplierCode === supplier);
  const [currencyPicked, setCurrency] = useState<"CAD" | "USD" | null>(
    was ? (was.currency ?? "CAD") : null,
  );
  // Priced as the supplier's own list is, until told otherwise.
  const currency = currencyPicked ?? supplierBooks[0]?.currency ?? "CAD";
  const supplierName =
    supplier === NOT_ON_FILE
      ? typedName.trim()
      : ([...suppliers.board, ...suppliers.other].find(([code]) => code === supplier)?.[1] ?? "");

  const identity = ect !== null && flute !== "" ? { ect, wall, flute, liner } : null;
  const listed = useMemo(
    () =>
      ect !== null && flute !== ""
        ? ctx.board.compare(boardSpecOf({ ect, wall, flute, liner }), msf ?? 0).filter((r) => r.ok)
        : [],
    [ctx, ect, wall, flute, liner, msf],
  );
  const supplierLists = listed.find((r) => supplierBooks.some((b) => b.code === r.bookCode));
  const everyone = listOnly !== undefined || (canList && scope === "everyone");
  const losing = onUse
    ? ctx.board
        .label({ ...board, flute: null, liner: "kraft" })
        .split(" · ")
        .slice(1)
    : [];

  const setWall = (next: Wall) => {
    setWallState(next);
    if (flute && fluteWall(flute) !== next) setFlute("");
  };

  const wrong = (): string | null => {
    if (ect === null || !Number.isInteger(ect) || ect < 1 || ect > 200)
      return "Type the board's ECT, a whole number up to 200.";
    if (!flute) return "Pick the flute.";
    if (!supplier) return "Pick the supplier.";
    if (supplier === NOT_ON_FILE && !supplierName) return "Type the supplier's name.";
    if (price === null || !(price > 0)) return "Type the supplier's price per MSF.";
    if (everyone && supplier === NOT_ON_FILE)
      return "The board list needs a supplier on file: pick one, or add it under Purchasing › Suppliers first.";
    if (everyone && !listOnly && supplierLists)
      return `${supplierLists.supplier} already lists this board, so there is nothing to add. Pick the listed board, or use your price on this quote only.`;
    return null;
  };

  const go = async () => {
    const message = wrong();
    setProblem(message);
    if (message !== null || !identity || price === null) return;
    const until = goodUntil === "" ? {} : { goodUntil: goodUntil as IsoDate };
    if (!everyone) {
      onUse?.({
        ...withCombination(boardSpecOf(identity)),
        custom: {
          perMSF: price,
          ...(currency === "USD" ? { currency } : {}),
          ...(supplier === NOT_ON_FILE ? {} : { supplierCode: supplier }),
          supplierName,
          ...until,
        },
      });
      onOpenChange(false);
      return;
    }
    setPending(true);
    const exit = await add({
      payload: {
        ...identity,
        supplierCode: supplier,
        perMSF: price,
        currency,
        ...until,
        ...(typed === null ? {} : { combination: typed }),
        ...(listOnly ? { onlyMissing: true } : {}),
      },
      reactivityKeys: addBoardKeys,
    });
    setPending(false);
    if (!Exit.isSuccess(exit)) {
      setProblem(describeExit(exit));
      return;
    }
    toast.success(`${exit.value.materialGrade} is on the board list`, {
      description: `Priced on ${exit.value.bookName}'s list, for everyone.`,
    });
    if (listOnly) listOnly(exit.value);
    else onUse?.(withCombination(boardSpecOf(identity, exit.value.bookCode)));
    onOpenChange(false);
  };

  const ids = { supplier: useId(), until: useId(), quote: useId(), everyone: useId() };
  const code = (c: string, name: string) => (name === c ? c : `${name} (${c})`);

  return (
    <form
      className="grid gap-4 compact:[&_.h-9]:h-7"
      noValidate
      onSubmit={(e) => {
        // The quote's own form is behind this one.
        e.preventDefault();
        e.stopPropagation();
        void go();
      }}
    >
      <FieldGrid cols={4}>
        <NumberInput label="ECT" value={ect} min={0} allowBlank onChange={setEct} />
        <SelectInput label="Wall" value={wall} options={WALLS} onChange={setWall} />
        <SelectInput
          label="Flute"
          value={flute}
          options={[
            { value: "", label: "Pick" },
            ...STOCK_FLUTES.filter((f) => fluteWall(f) === wall).map((f) => ({
              value: f,
              label: f,
            })),
          ]}
          onChange={setFlute}
        />
        <SelectInput label="Liner" value={liner} options={BOARD_LINERS} onChange={setLiner} />
        <QField label="Supplier" htmlFor={ids.supplier} className="col-span-2">
          <select
            id={ids.supplier}
            value={supplier}
            onChange={(e) => setSupplier(e.target.value)}
            className="border-input bg-background focus-visible:ring-ring/50 h-9 w-full rounded-md border px-2 text-sm shadow-xs outline-none focus-visible:ring-[3px]"
          >
            <option value="">Pick the supplier</option>
            {suppliers.board.length > 0 && (
              <optgroup label="With board prices">
                {suppliers.board.map(([c, name]) => (
                  <option key={c} value={c}>
                    {code(c, name)}
                  </option>
                ))}
              </optgroup>
            )}
            {shownOthers.length > 0 && (
              <optgroup label={allSuppliers ? "Everyone else on file" : "Other suppliers"}>
                {shownOthers.map(([c, name]) => (
                  <option key={c} value={c}>
                    {code(c, name)}
                  </option>
                ))}
              </optgroup>
            )}
            <option value={NOT_ON_FILE}>Not on file: type the name</option>
          </select>
          {shownOthers.length < suppliers.other.length && (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto justify-self-start p-0 text-xs"
              onClick={() => setAllSuppliers(true)}
            >
              Not there? Show every supplier on file
            </Button>
          )}
        </QField>
        <div className={cn("flex min-w-0 items-end gap-1", currency === "USD" && "sm:col-span-2")}>
          <NumberInput
            label="Price per MSF"
            prefix="$"
            twin={cadTwin({ currencyCode: currency, exchangeRate: ctx.settings.fxUSDCAD })}
            value={price}
            min={0}
            allowBlank
            onChange={setPrice}
            className="min-w-0 flex-1"
          />
          <select
            aria-label="Currency"
            value={currency}
            onChange={(e) => setCurrency(e.target.value as "CAD" | "USD")}
            className="border-input bg-background focus-visible:ring-ring/50 h-9 rounded-md border px-1 text-xs shadow-xs outline-none focus-visible:ring-[3px]"
          >
            <option value="CAD">CA$</option>
            <option value="USD">US$</option>
          </select>
        </div>
        <QField label="Good until (optional)" htmlFor={ids.until}>
          <Input
            id={ids.until}
            type="date"
            className="h-9"
            value={goodUntil}
            onChange={(e) => setGoodUntil(e.target.value)}
          />
        </QField>
        {supplier === NOT_ON_FILE && (
          <TextInput
            label="Supplier's name"
            value={typedName}
            onChange={setTypedName}
            className="col-span-2"
          />
        )}
      </FieldGrid>
      <p className="text-muted-foreground text-xs">
        Type the whole price of the board, with any upgrades and set-up in it.
        {losing.length > 0 && ` The upgrades picked now (${losing.join(", ")}) come off.`}
        {goodUntil !== "" &&
          goodUntil < ctx.today &&
          " That date has passed: the quote will say so until you change it."}
      </p>
      {showCombination ? (
        <BoardCombinationEditor value={combination} onChange={setCombination} />
      ) : (
        <button
          type="button"
          onClick={() => setShowCombination(true)}
          className="text-info-ink justify-self-start text-sm font-medium hover:underline"
        >
          + Linerboard combination (liners, mediums and flutes for the mill)
        </button>
      )}
      {listed.length > 0 && onUse && identity && (
        <div
          role="status"
          className="bg-info-soft text-info-ink flex flex-wrap items-center justify-between gap-2 rounded-md px-3 py-2 text-sm"
        >
          <span>
            {gradeLabel(`ECT${identity.ect}`)} {flute} is already listed:{" "}
            {listed
              .slice(0, 3)
              .map((r) => `${r.supplier} at ${boardMoney(r.perMSFCAD)}/MSF`)
              .join(", ")}
            .
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              onUse(withCombination(boardSpecOf(identity, supplierLists?.bookCode ?? "auto")));
              onOpenChange(false);
            }}
          >
            Pick the listed board
          </Button>
        </div>
      )}
      {!listOnly && canList && (
        <RadioGroup
          aria-label="Who can use it"
          value={scope}
          onValueChange={(v) => setScope(v as Scope)}
          className="gap-2.5"
        >
          <div className="flex items-center gap-2.5">
            <RadioGroupItem id={ids.quote} value="quote" />
            <Label htmlFor={ids.quote} className="font-normal">
              Use it on this quote only
            </Label>
          </div>
          <div className="flex items-center gap-2.5">
            <RadioGroupItem id={ids.everyone} value="everyone" />
            <Label htmlFor={ids.everyone} className="font-normal">
              Also add it to the board list for everyone
            </Label>
          </div>
        </RadioGroup>
      )}
      {problem && (
        <p role="alert" className="text-destructive text-sm">
          {problem}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Adding…" : listOnly ? "Add to the board list" : "Use this board"}
        </Button>
      </DialogFooter>
    </form>
  );
}
