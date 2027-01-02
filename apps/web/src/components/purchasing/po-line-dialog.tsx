import { useAtomValue } from "@effect/atom-react";
import {
  IsoDate,
  isShortBeyondTolerance,
  isSizeSearched,
  LB_PER_TON,
  type MaterialStockLine,
  type PurchasablePart,
  type PurchaseOrder,
  type PurchaseOrderLine,
  type ReferenceCode,
  type StockPart,
  sheetFt2Of,
  sizedFinder,
  sizeSearch,
  type Tooling,
  type ToolingLineInput,
  unitChoice,
  unitsOnce,
} from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { inchesText, parseInches } from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { TriangleAlertIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { useDirtyDialog, useSavingDialog } from "@/components/confirm";
import { DialogButtons, DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { FieldBox, InputField } from "@/components/field-box";
import { PriceInput } from "@/components/price-input";
import { Refusal } from "@/components/refusal";
import { useSharedEdit } from "@/components/shared-edit";
import { PartNo } from "@/components/stock/part-no";
import { formatTons, isRoll } from "@/components/stock/roll-figures";
import { MsfInput, StockSheetLineReview } from "@/components/stock/stock-board-review";
import { useDieTypeOptions } from "@/components/tooling/die-types";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSettled } from "@/hooks/use-settled";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import type { ErrorOverrides } from "@/lib/errors";
import { formatDate, formatNumber } from "@/lib/format";
import { noteLiveChange } from "@/lib/live-queries";
import { cadTwin } from "@/lib/price-twin";
import { openedWith, sameValue } from "@/lib/shared-edit";
import { boardSheetOf, describePart, pricedByTheCount, purchaseUnit } from "@/lib/units";
import { useSave } from "@/lib/use-save";
import { queryIf } from "@/rpc/allowed";
import { productionKey } from "@/rpc/production";
import {
  addPurchaseOrderLineAtom,
  cancelPurchaseOrderLineAtom,
  completePurchaseOrderLineAtom,
  purchasablePartsAtom,
  purchasingKey,
  updatePurchaseOrderLineAtom,
} from "@/rpc/purchasing";
import { partsOfKindAtom, stockKey, unitCodesAtom } from "@/rpc/stock";
import { toolingListAtom } from "@/rpc/tooling";
import { RlOneClient } from "@/rpc-client";
import { FieldWarning } from "./field-warning";
import { withMillScoresLabel } from "./mill-scores";
import { afterRunText } from "./order-checks";
import { SearchPicker } from "./search-picker";
import { useBoardRunsOn } from "./use-board-runs-on";

const toIsoDate = Schema.decodeUnknownSync(IsoDate);
const NUMBER = /^\s*\d+(\.\d+)?\s*$/;

/** What a line is, which decides the fields its form shows. */
const kindOf = (order: PurchaseOrder, line?: PurchaseOrderLine) =>
  line?.priceBasis === "per_ton"
    ? "roll"
    : line?.priceBasis === "per_msf" || (!line && order.type === "board")
      ? "board"
      : order.type === "tooling" || (line?.tooling ?? null) !== null
        ? "tooling"
        : order.type === "sundry"
          ? "sundry"
          : "product";

/** What a tooling line buys: a new die or plates, a replacement or spare, or a repair (Trello card 105). */
const toolChoiceLabels = {
  new_die: "New cutting die",
  new_plate: "New print plates",
  replace_die: "Replacement or spare die",
  replace_plate: "Replacement or spare plates",
  repair_die: "Repair of a die",
  repair_plate: "Repair of plates",
};
type ToolChoice = keyof typeof toolChoiceLabels;

const readToolChoice = (choice: ToolChoice) => ({
  kind: choice.endsWith("die") ? ("die" as const) : ("plate" as const),
  /** It names a tool in the register: a replacement, spare or repair. */
  registered: !choice.startsWith("new"),
  repair: choice.startsWith("repair"),
});

/** Comma- or space-separated words, trimmed, blanks dropped. */
const listOf = (text: string, split: RegExp) =>
  text
    .split(split)
    .map((s) => s.trim())
    .filter((s) => s !== "");

/** Sixteenths as inches to edit; "" for none. */
const inchesOf = (sixteenths = 0) => (sixteenths > 0 ? inchesText(sixteenths / 16) : "");

/** Inches as typed ("48 1/2", "48.5") to whole sixteenths; blank is 0, unreadable undefined. */
const toSixteenths = (value: string): number | undefined => {
  if (value.trim() === "") return 0;
  const inches = parseInches(value);
  return Number.isFinite(inches) && inches >= 0 ? Math.round(inches * 16) : undefined;
};

/** What a line still being added has none of. */
const NO_LINE: Partial<PurchaseOrderLine> = {};

/** What the line form edits: strings, so every input stays controlled. */
const draftOf = (line: Partial<PurchaseOrderLine>) => {
  const tool = line.tooling;
  const toolChoice: ToolChoice = tool
    ? `${tool.repair ? "repair" : tool.toolingId !== null ? "replace" : "new"}_${tool.kind}`
    : "new_die";
  return {
    description: line.description ?? "",
    quantity: String(line.quantity ?? ""),
    unitCode: line.unitCode ?? "EAC",
    price: String(line.price ?? ""),
    discountPct: String(line.discountPct || ""),
    dueOn: line.dueOn ?? "",
    expenseDepartment: line.expenseDepartment ?? "",
    expenseCostCentre: line.expenseCostCentre ?? "",
    expenseNominal: line.expenseNominal ?? "",
    packSize: String(line.packSize ?? ""),
    supplierRef: line.supplierRef ?? "",
    toolChoice,
    /** The register record a replacement or spare is for. */
    toolingId: String(tool?.toolingId ?? ""),
    toolNumber: tool?.number ?? "",
    dieType: tool?.dieType ?? "",
    colours: tool?.colours.join(", ") ?? "",
    specNos: tool?.specNos.join(", ") ?? "",
    numberUp: String(tool?.numberUp || ""),
    width: inchesOf(tool?.width16ths),
    length: inchesOf(tool?.length16ths),
    sheetWidth: inchesOf(tool?.sheetWidth16ths),
    sheetLength: inchesOf(tool?.sheetLength16ths),
    board: tool?.board ?? "",
    /** Board lines: the job the sheets are for; "" for stock sheets. */
    job: String(line.worksOrderNo ?? ""),
    withMillScores: line.withMillScores ?? true,
  };
};
type Draft = ReturnType<typeof draftOf>;
type SetDraft = (patch: Partial<Draft>) => void;
/** What a text box needs to edit one of the draft's fields. */
type BoxOf = (field: Exclude<keyof Draft, "toolChoice" | "withMillScores">) => {
  readonly autoComplete: "off";
  readonly value: string;
  readonly onValue: (value: string) => void;
};

/** The form's fields a saved field is worked out from, where they aren't the one of its name. */
const FROM_DRAFT: { readonly [field: string]: ReadonlyArray<keyof Draft> } = {
  worksOrderNo: ["job"],
  tooling: [
    "toolChoice",
    "toolingId",
    "toolNumber",
    "dieType",
    "colours",
    "specNos",
    "numberUp",
    "width",
    "length",
    "sheetWidth",
    "sheetLength",
    "board",
  ],
};

const asTyped = (name: string) => ({ name, show: (text: string) => text });
/** The form's fields as the notice about a colleague's change names them. */
const DRAFT_FIELDS = {
  description: asTyped("Description"),
  quantity: asTyped("Quantity"),
  unitCode: asTyped("Unit"),
  price: asTyped("Price"),
  discountPct: asTyped("Discount"),
  dueOn: { name: "Due date", show: (day: string) => (day === "" ? "" : formatDate(day)) },
  expenseDepartment: asTyped("Department"),
  expenseCostCentre: asTyped("Cost centre"),
  expenseNominal: asTyped("Nominal code"),
  packSize: asTyped("Pack size"),
  supplierRef: asTyped("Supplier ref"),
  toolChoice: { name: "What it buys" },
  toolingId: { name: "The die or plates it is for" },
  toolNumber: asTyped("Die or plate number"),
  dieType: asTyped("Die type"),
  colours: asTyped("Colours"),
  specNos: asTyped("Items"),
  numberUp: asTyped("Number up"),
  width: asTyped("Width"),
  length: asTyped("Length"),
  sheetWidth: asTyped("Sheet width"),
  sheetLength: asTyped("Sheet length"),
  board: asTyped("Board"),
  job: asTyped("Job"),
  withMillScores: { name: "Mill scores" },
};

const lineErrors: ErrorOverrides = {
  NotLatestSpecVersion: (e) =>
    `${e.message}. Order the latest version, or tick to order this one anyway.`,
};

/** "Add line" on a sundry, stocked-product or board PO. */
export function AddPoLineDialog({
  order,
  open,
  onOpenChange,
}: {
  readonly order: PurchaseOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHead title="Add line">
          {order.type === "sundry"
            ? "A non-stocked item, coded to the expense it is charged to."
            : order.type === "tooling"
              ? "A steel die or a set of print plates: new, or a replacement or spare for one in the register. When it comes in it goes in the register and onto its items."
              : order.type === "board"
                ? "Board sheets, priced per MSF. Leave the price blank for the supplier's price for the grade and area."
                : "A bought-in product for stock. Its price comes from the supplier's price on file."}
        </DialogHead>
        {open && <LineForm order={order} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

/** What a line's menu opens; null while nothing is. */
export function PoLineDialog({
  order,
  line,
  dialog,
  onClose,
}: {
  readonly order: PurchaseOrder;
  readonly line: PurchaseOrderLine;
  readonly dialog: "edit" | "job" | "complete" | "cancel" | null;
  readonly onClose: () => void;
}) {
  return (
    <>
      <Dialog open={dialog === "edit"} onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="sm:max-w-xl">
          <DialogHead title={<>Edit line {line.lineNo}</>}>
            {line.partNo ?? line.description}
          </DialogHead>
          {dialog === "edit" && <LineForm order={order} line={line} onDone={onClose} />}
        </DialogContent>
      </Dialog>
      <DialogFor on={dialog === "edit" ? null : dialog} onClose={onClose} className="sm:max-w-sm">
        {(asked) =>
          asked === "job" ? (
            <JobOfLine line={line} onDone={onClose} />
          ) : (
            <CloseLine
              line={line}
              toCustomer={order.deliverTo === "customer"}
              action={asked}
              onDone={onClose}
            />
          )
        }
      </DialogFor>
    </>
  );
}

/** The job a sundry is bought for, on a PO the supplier already has. */
function JobOfLine({
  line,
  onDone,
}: {
  readonly line: PurchaseOrderLine;
  readonly onDone: () => void;
}) {
  /** The job the form opened with; undefined once a save was refused: then the line's as it is. */
  const [opened, setOpened] = useState<number | null | undefined>(line.worksOrderNo);
  const was = opened === undefined ? line.worksOrderNo : opened;
  const [job, setJob] = useState(String(was ?? ""));
  const save = useSave(updatePurchaseOrderLineAtom, [purchasingKey, productionKey]);
  useSavingDialog(save.busy);
  const typed = job.trim();
  const changed = typed !== String(was ?? "");
  useDirtyDialog(changed);
  const submit = async () => {
    if (typed !== "" && !/^\d+$/.test(typed)) {
      return save.refuse("Enter the job number, or leave it blank for none.");
    }
    const saved = await save.run({
      id: line.id,
      worksOrderNo: typed === "" ? null : Number(typed),
      opened: { worksOrderNo: was },
    });
    if (!saved) {
      // Fetched again, so saving a second time is a choice made knowing what it says now.
      noteLiveChange();
      return setOpened(undefined);
    }
    toast.success(`Line ${line.lineNo} saved`);
    onDone();
  };
  return (
    <form noValidate className="grid gap-4" onSubmit={submits(submit)}>
      <DialogHead title={<>Job for line {line.lineNo}</>}>
        The supplier doesn't see this, so the PO stays locked and needn't be sent again.
      </DialogHead>
      <InputField
        label="Job"
        hint="What is received on the line adds to this job's cost. Blank takes it off the job."
        reads="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="None"
        value={job}
        onValue={setJob}
      />
      <Refusal message={save.error} plain />
      <DialogButtons
        onCancel={onDone}
        cancel="Back"
        save="Save"
        busy={save.busy}
        disabled={!changed}
      />
    </form>
  );
}

function CloseLine({
  line,
  toCustomer,
  action,
  onDone,
}: {
  /** The supplier delivers this PO to the customer. */
  readonly toCustomer: boolean;
  readonly line: PurchaseOrderLine;
  readonly action: "complete" | "cancel";
  readonly onDone: () => void;
}) {
  const completing = action === "complete";
  const complete = useSave(completePurchaseOrderLineAtom, [purchasingKey]);
  const cancel = useSave(cancelPurchaseOrderLineAtom, [purchasingKey]);
  const { busy, error } = completing ? complete : cancel;
  // More than the usual tolerance short: the supplier may still owe the rest, or not.
  const missing = Math.max(line.quantity - line.receivedQty, 0);
  const isShort =
    completing && line.receivedQty > 0 && isShortBeyondTolerance(line.quantity, line.receivedQty);
  const [askForRest, setAskForRest] = useState(false);
  const askId = useId();
  const run = async () => {
    const closed = completing
      ? await complete.run({ id: line.id, askForRest })
      : await cancel.run({ id: line.id });
    if (!closed) return;
    toast.success(`Line ${line.lineNo} ${completing ? "completed" : "cancelled"}`);
    onDone();
  };
  return (
    <>
      <DialogHead title={`${completing ? "Complete" : "Cancel"} line ${line.lineNo}?`}>
        {completing
          ? `Nothing more is expected on it; what is still outstanding is closed.${
              toCustomer
                ? " If the supplier delivered it straight to the customer, use Receive goods instead: that closes the line and leaves a receipt for the supplier's invoice."
                : ""
            }`
          : "The line is struck off the order. Nothing has been received on it."}
      </DialogHead>
      {isShort && (
        <div className="flex items-start gap-3">
          <Checkbox
            id={askId}
            className="mt-0.5"
            checked={askForRest}
            onCheckedChange={(checked) => setAskForRest(checked === true)}
          />
          <div className="grid gap-0.5">
            <Label htmlFor={askId}>
              Ask the supplier for the{" "}
              {isRoll(line)
                ? formatTons(missing / LB_PER_TON)
                : `${formatNumber(missing)} ${purchaseUnit(line)}`}{" "}
              that didn't come
            </Label>
            <p className="text-muted-foreground text-sm">
              Puts it on the supplier follow-ups. Leave it off when you no longer want the rest.
            </p>
          </div>
        </div>
      )}
      <Refusal message={error} plain />
      <DialogButtons
        onCancel={onDone}
        cancel="Back"
        save={completing ? "Complete line" : "Cancel line"}
        destructive={!completing}
        disabled={busy}
        onSave={run}
      />
    </>
  );
}

function LineForm({
  order,
  line,
  onDone,
}: {
  readonly order: PurchaseOrder;
  readonly line?: PurchaseOrderLine;
  readonly onDone: () => void;
}) {
  const id = useId();
  const showCosts = useAccess().can("costs.view");
  const add = useSave(addPurchaseOrderLineAtom, [purchasingKey], lineErrors);
  const update = useSave(updatePurchaseOrderLineAtom, [purchasingKey], lineErrors);
  const { busy, error, refuse } = line ? update : add;
  useSavingDialog(busy);
  const units = AsyncResult.getOrElse(
    useAtomValue(unitCodesAtom),
    () => [] as ReadonlyArray<ReferenceCode>,
  );
  const kind = kindOf(order, line);
  const sundry = kind === "sundry";
  const product = kind === "product";
  const tooling = kind === "tooling";
  const newBoard = !line && kind === "board";
  /** Sundry and tooling lines carry a description, a discount and expense coding. */
  const coded = sundry || tooling;
  /** A die or plates that came in already stay as they are: their record is in the register. */
  const toolFixed = line !== undefined && line.receivedQty > 0;
  /** Board and roll lines keep their own unit (sheets, pounds). */
  const fixedUnit = kind === "board" || kind === "roll";
  /** Board sheets, and a sundry that isn't stocked, can name the job they are for. */
  const forJob = kind === "board" || (sundry && (line === undefined || line.partId === null));
  const [draft, setDraft] = useState(() => draftOf(line ?? NO_LINE));
  const set: SetDraft = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const box: BoxOf = (field) => ({
    autoComplete: "off",
    value: draft[field],
    onValue: (value) => set({ [field]: value }),
  });
  const [part, setPart] = useState<PurchasablePart | null>(null);
  const [board, setBoard] = useState<StockPart | null>(null);
  /** The price a stock sheet line takes when the supplier's breaks count the whole order. */
  const [orderPrice, setOrderPrice] = useState<number | null>(null);
  const currency = useCadRates().buying(order);
  const [acceptOlder, setAcceptOlder] = useState(false);
  /** A board line for a job whose item has mill scores: order with them, or plain. */
  const millScores = line?.millScores16ths ?? [];
  const edit = useSharedEdit({
    record: line ?? NO_LINE,
    valuesOf: draftOf,
    values: draft,
    onValues: set,
    fields: DRAFT_FIELDS,
  });
  useDirtyDialog(part !== null || board !== null || edit.dirty);
  const older = part?.specNo != null && (part.versionNo ?? 0) < (part.latestVersionNo ?? 0);
  const quantity = Number(draft.quantity);
  const readable = NUMBER.test(draft.quantity);
  const job = draft.job.trim();
  /** Board for a job: when it runs, as the PO's page has it, or for the job typed now. */
  const typedJob = /^\d{1,9}$/.test(job) ? Number(job) : null;
  const sameJob = line !== undefined && typedJob === line.worksOrderNo;
  const typedJobRuns = useBoardRunsOn(kind === "board" && !sameJob ? typedJob : null);
  /** Expected on a day of its own, whatever the due date says: the PO's page warns of that day. */
  const etaApart = line !== undefined && line.expectedOn !== line.dueOn;
  const runsOn =
    kind !== "board" || etaApart ? null : sameJob ? (line.runsOn ?? null) : typedJobRuns;

  const pick = (p: PurchasablePart) => {
    setPart(p);
    setAcceptOlder(false);
    set({
      unitCode: p.supplierUnitCode ?? p.unitCode,
      price: String(p.supplierPrice ?? ""),
      packSize: String(p.packSize ?? ""),
      supplierRef: p.supplierRef,
    });
  };

  const submit = async () => {
    refuse(null);
    if (!line && product && !part) return refuse("Choose the product.");
    if (newBoard && !board) return refuse("Choose the board.");
    const description = draft.description.trim();
    if (sundry && description === "") return refuse("Describe the item.");
    const { kind: toolKind, registered, repair } = readToolChoice(draft.toolChoice);
    const isDie = toolKind === "die";
    const colours = listOf(draft.colours, /[,;]/);
    const numberUp = draft.numberUp.trim();
    const [width = 0, length = 0, sheetWidth = 0, sheetLength = 0] = [
      draft.width,
      draft.length,
      draft.sheetWidth,
      draft.sheetLength,
    ].map((typed) => toSixteenths(typed) ?? Number.NaN);
    if (tooling && !toolFixed) {
      if (registered && draft.toolingId === "") {
        return refuse(
          `Choose the ${isDie ? "die" : "plates"} it ${repair ? "repairs" : "replaces"}.`,
        );
      }
      if (colours.length > 6) return refuse("A plate set has at most six colours.");
      if (numberUp !== "" && !/^\d{1,4}$/.test(numberUp)) {
        return refuse("Enter the number up as a whole number, or leave it blank.");
      }
      if ([width, length, sheetWidth, sheetLength].some(Number.isNaN)) {
        return refuse("Enter sizes in inches, e.g. 48.5 or 48 1/2, or leave them blank.");
      }
    }
    const toolingInput: ToolingLineInput | undefined =
      tooling && !toolFixed
        ? {
            kind: toolKind,
            toolingId: registered ? Number(draft.toolingId) : null,
            repair,
            ...(registered ? {} : { number: draft.toolNumber.trim() }),
            ...(isDie ? { dieType: draft.dieType === "" ? null : draft.dieType } : { colours }),
            specNos: listOf(draft.specNos, /[\s,;]+/).map((s) => s.toUpperCase()),
            needIds: line?.tooling?.needIds ?? [],
            // A repair is the tool as it is: nothing new to tell the maker.
            ...(repair
              ? {}
              : {
                  numberUp: isDie ? Number(numberUp) : 0,
                  width16ths: width,
                  length16ths: length,
                  sheetWidth16ths: isDie ? sheetWidth : 0,
                  sheetLength16ths: isDie ? sheetLength : 0,
                  board: isDie ? draft.board.trim() : "",
                }),
          }
        : undefined;
    if (!readable || !(quantity > 0)) return refuse("Enter the quantity to order.");
    if (kind === "board" && !Number.isInteger(quantity)) {
      return refuse("Enter a whole number of sheets.");
    }
    const price = draft.price.trim();
    const discountPct = draft.discountPct.trim();
    const packSize = draft.packSize.trim();
    if (showCosts && line && line.price !== null && price === "") {
      return refuse("Enter the price, or 0 for none.");
    }
    for (const [label, value] of [
      ["price", price],
      ["discount", discountPct],
      ["pack size", packSize],
    ] as const) {
      if (value !== "" && !NUMBER.test(value)) return refuse(`Enter the ${label} as a number.`);
    }
    if (forJob && job !== "" && !/^\d+$/.test(job)) {
      return refuse(
        `Enter the job number, or leave it blank for ${sundry ? "none" : "stock sheets"}.`,
      );
    }
    const worksOrderNo = job === "" ? null : Number(job);
    if (older && !acceptOlder) {
      return refuse("Order the latest version, or tick to order this one anyway.");
    }
    const expenseNominal = draft.expenseNominal.trim();
    const common = {
      // A complete line keeps its quantity unless it changes (which needs a reopen).
      ...(!line || quantity !== line.quantity ? { quantity } : {}),
      ...(fixedUnit ? {} : { unitCode: draft.unitCode }),
      ...(showCosts && price !== ""
        ? { price: Number(price) }
        : showCosts && !line && orderPrice !== null
          ? { price: orderPrice }
          : {}),
      ...(draft.dueOn ? { dueOn: toIsoDate(draft.dueOn) } : {}),
      ...(coded && {
        // A tooling line left blank takes a description from what it buys.
        ...(description !== "" ? { description } : {}),
        ...(toolingInput ? { tooling: toolingInput } : {}),
        ...(discountPct
          ? { discountPct: Number(discountPct) }
          : line && line.discountPct > 0
            ? { discountPct: 0 }
            : {}),
        expenseDepartment: draft.expenseDepartment.trim(),
        expenseCostCentre: draft.expenseCostCentre.trim(),
        // Blank on a new line takes the supplier's default nominal code.
        ...(expenseNominal || line ? { expenseNominal } : {}),
      }),
      ...(product && {
        supplierRef: draft.supplierRef.trim(),
        ...(packSize ? { packSize: Number(packSize) } : {}),
      }),
    };
    if (line) {
      const all = {
        ...common,
        ...(line.dueOn && !draft.dueOn ? { dueOn: null } : {}),
        ...(product && !packSize && line.packSize !== null ? { packSize: null } : {}),
        ...(millScores.length > 0 ? { withMillScores: draft.withMillScores } : {}),
        ...(forJob ? { worksOrderNo } : {}),
      };
      // Only what was changed, so a colleague's change made meanwhile stays.
      const changed = (Object.keys(all) as Array<keyof typeof all>).filter((key) =>
        (FROM_DRAFT[key] ?? [key as keyof Draft]).some(
          (field) => !sameValue(draft[field], edit.base[field]),
        ),
      );
      const saved = await update.run({
        id: line.id,
        ...Object.fromEntries(changed.map((key) => [key, all[key]])),
        ...(line.status === "complete" && quantity !== line.quantity ? { reopen: true } : {}),
        opened: openedWith(edit.opened, changed),
      });
      if (!saved) return edit.refused();
      toast.success(`Line ${line.lineNo} saved`);
    } else {
      const added = await add.run({
        poNo: order.poNo,
        line: {
          ...common,
          quantity,
          ...(part ? { partId: part.partId } : {}),
          ...(board ? { partId: board.id } : {}),
          ...(forJob && worksOrderNo !== null ? { worksOrderNo } : {}),
          ...(older ? { acceptOlderVersion: true } : {}),
        },
      });
      if (!added) return;
      toast.success(`Line ${added.value.lineNo} added`);
    }
    onDone();
  };

  // A unit the list no longer has still shows, by its code alone.
  const unitOptions: ReadonlyArray<Pick<ReferenceCode, "code" | "description">> = units.some(
    (u) => u.code === draft.unitCode,
  )
    ? unitsOnce(units, draft.unitCode)
    : [...unitsOnce(units), { code: draft.unitCode, description: "" }];

  return (
    <div className="grid min-w-0 gap-5">
      {tooling && <ToolingFields draft={draft} set={set} box={box} fixed={toolFixed} line={line} />}
      {!coded &&
        (line ? (
          <div className="text-sm">
            <span className="text-muted-foreground">
              {kind === "board" ? "Board " : kind === "roll" ? "Roll " : "Product "}
            </span>
            {line.partNo !== null && kind === "board" ? (
              <PartNo partNo={line.partNo} inline />
            ) : (
              <span className="font-mono">{line.partNo}</span>
            )}
            {line.worksOrderNo !== null && (
              <span className="text-muted-foreground"> · for job {line.worksOrderNo}</span>
            )}
          </div>
        ) : kind === "board" ? (
          <BoardPicker selected={board} onPick={setBoard} />
        ) : (
          <PartPicker supplierCode={order.supplierCode} selected={part} onPick={pick} />
        ))}
      {millScores.length > 0 && (
        <div className="grid gap-1 text-sm">
          <div className="flex items-center gap-2">
            <Checkbox
              id={`${id}-scores`}
              checked={draft.withMillScores}
              onCheckedChange={(c) => set({ withMillScores: c === true })}
            />
            <label htmlFor={`${id}-scores`}>{withMillScoresLabel(millScores)}</label>
          </div>
          <p className="text-muted-foreground pl-6 text-xs">
            The item's mill scores, printed on the PO. Untick to order plain sheets: the PO then
            says "No mill scores".
          </p>
        </div>
      )}
      {older && (
        <div className="bg-warning-soft text-warning-ink grid gap-2 rounded-lg px-3 py-2.5 text-sm">
          <div className="flex items-start gap-2">
            <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
            <span>
              {itemNumber(part.specNo, part.versionNo)} is not the latest version:{" "}
              {itemNumber(part.specNo, part.latestVersionNo)} is. Order the latest instead?
            </span>
          </div>
          <div className="flex items-center gap-2 pl-6">
            <Checkbox
              id={`${id}-older`}
              checked={acceptOlder}
              onCheckedChange={(c) => setAcceptOlder(c === true)}
            />
            <label htmlFor={`${id}-older`}>
              Order {itemNumber(part.specNo, part.versionNo)} anyway
            </label>
          </div>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-6">
        {coded && (
          <InputField
            label="Description"
            fieldClass="sm:col-span-6"
            autoFocus={sundry}
            placeholder={tooling ? "Blank: from what it buys" : undefined}
            {...box("description")}
          />
        )}
        <InputField
          label={kind === "board" ? "Sheets" : kind === "roll" ? "Quantity (lb)" : "Quantity"}
          hint={!fixedUnit && pricedByTheCount(draft.unitCode) ? "In pieces." : undefined}
          fieldClass="sm:col-span-2"
          inputMode="decimal"
          {...box("quantity")}
        />
        {newBoard && board?.deckle16ths && board.chop16ths ? (
          <FieldBox
            id={`${id}-msf`}
            label="MSF"
            hint="Rounds up to whole sheets."
            className="sm:col-span-2"
          >
            <MsfInput
              id={`${id}-msf`}
              sheets={readable && quantity > 0 ? quantity : undefined}
              sheetFt2={sheetFt2Of(board.deckle16ths, board.chop16ths)}
              orderMultiple={null}
              onSheets={(sheets) => set({ quantity: String(sheets ?? "") })}
              label="MSF"
            />
          </FieldBox>
        ) : null}
        {!fixedUnit && (
          <FieldBox id={`${id}-unit`} label="Unit" className="sm:col-span-2">
            <Choice
              value={draft.unitCode}
              onChange={(unitCode) => set({ unitCode })}
              options={unitOptions.map((u) => [u.code, unitChoice(u)])}
              id={`${id}-unit`}
              className="w-full"
            />
          </FieldBox>
        )}
        {showCosts && (
          <FieldBox
            id={`${id}-price`}
            label={`${kind === "board" ? "Price / MSF" : kind === "roll" ? "Price / ton" : "Price"} (${order.currencyCode})`}
            className="sm:col-span-2"
          >
            <PriceInput
              twin={cadTwin(currency)}
              id={`${id}-price`}
              inputMode="decimal"
              autoComplete="off"
              placeholder={orderPrice === null ? undefined : String(orderPrice)}
              value={draft.price}
              onChange={(e) => set({ price: e.target.value })}
            />
          </FieldBox>
        )}
        {coded && (
          <InputField
            label="Discount %"
            fieldClass="sm:col-span-2"
            inputMode="decimal"
            {...box("discountPct")}
          />
        )}
        <FieldBox id={`${id}-due`} label="Due" className="sm:col-span-2">
          <Input
            id={`${id}-due`}
            type="date"
            value={draft.dueOn}
            onChange={(e) => set({ dueOn: e.target.value })}
          />
          <FieldWarning text={afterRunText(draft.dueOn, runsOn)} />
        </FieldBox>
        {forJob && (
          <InputField
            label="Job"
            hint={
              sundry
                ? "The job it is bought for: what is received adds to that job's cost."
                : "The job the sheets are for. Its item's code prints after the PO number."
            }
            fieldClass="sm:col-span-2"
            reads="text"
            inputMode="numeric"
            placeholder={sundry ? "None" : "Stock sheets"}
            {...box("job")}
          />
        )}
        {product && (
          <>
            <InputField
              label="Pack size"
              fieldClass="sm:col-span-2"
              inputMode="decimal"
              {...box("packSize")}
            />
            <InputField label="Supplier ref" fieldClass="sm:col-span-4" {...box("supplierRef")} />
          </>
        )}
        {coded && (
          <>
            <InputField
              label="Department"
              fieldClass="sm:col-span-2"
              {...box("expenseDepartment")}
            />
            <InputField
              label="Cost centre"
              fieldClass="sm:col-span-2"
              {...box("expenseCostCentre")}
            />
            <InputField
              label="Nominal"
              hint={line ? undefined : "Blank: the supplier's default."}
              fieldClass="sm:col-span-2"
              {...box("expenseNominal")}
            />
          </>
        )}
      </div>
      {newBoard && board?.isStockBoard && (
        <StockSheetLineReview
          partId={board.id}
          supplierCode={order.supplierCode}
          poNo={order.poNo}
          sheets={readable && Number.isInteger(quantity) ? quantity : 0}
          onSheets={(sheets) => set({ quantity: String(sheets) })}
          onOrderPrice={setOrderPrice}
        />
      )}
      {edit.notice}
      <Refusal message={error} />
      <DialogButtons
        onCancel={onDone}
        save={line ? "Save" : "Add line"}
        busy={busy}
        onSave={submit}
      />
    </div>
  );
}

/**
 * What a tooling line buys, the items it is for, and what the maker needs to know, printed on the
 * PO (Trello card 114). A line raised for an item starts with what the item has.
 */
function ToolingFields({
  draft,
  set,
  box,
  fixed,
  line,
}: {
  readonly draft: Draft;
  readonly set: SetDraft;
  readonly box: BoxOf;
  readonly fixed: boolean;
  readonly line: PurchaseOrderLine | undefined;
}) {
  const id = useId();
  const { kind, registered, repair } = readToolChoice(draft.toolChoice);
  const tools = AsyncResult.getOrElse(
    useAtomValue(toolingListAtom({ kind })),
    () => [] as ReadonlyArray<Tooling>,
  );
  const dieTypes = useDieTypeOptions(line?.tooling?.dieType);
  if (fixed && line?.tooling) {
    const t = line.tooling;
    return (
      <div className="bg-muted/50 grid gap-1 rounded-lg px-3 py-2.5 text-sm">
        <span>
          {t.kind === "die" ? "Die" : "Plates"} <span className="font-mono">{t.number}</span>
          {t.colours.length > 0 && ` · ${t.colours.join(", ")}`}
        </span>
        <span className="text-muted-foreground">
          Came in already: change it on the {t.kind === "die" ? "Dies" : "Printing plates"} screen.
          {t.specNos.length > 0 && ` For ${t.specNos.join(", ")}.`}
        </span>
      </div>
    );
  }
  const inches = (label: string, field: "width" | "length" | "sheetWidth" | "sheetLength") => (
    <InputField
      label={label}
      fieldClass="sm:col-span-1"
      reads="size"
      inputMode="decimal"
      placeholder="in"
      {...box(field)}
    />
  );
  return (
    <div className="grid gap-4 sm:grid-cols-6">
      <FieldBox id={`${id}-choice`} label="What it buys" className="sm:col-span-3">
        <Choice
          value={draft.toolChoice}
          onChange={(toolChoice) => set({ toolChoice, toolingId: "" })}
          options={Object.entries(toolChoiceLabels) as Array<[ToolChoice, string]>}
          id={`${id}-choice`}
          className="w-full"
        />
      </FieldBox>
      {registered ? (
        <FieldBox
          id={`${id}-tool`}
          label={kind === "die" ? "Die" : "Plates"}
          className="sm:col-span-3"
        >
          <Choice
            value={draft.toolingId}
            onChange={(toolingId) => set({ toolingId })}
            options={tools.map((t) => [
              String(t.id),
              `${t.number}${t.description ? ` · ${t.description}` : ""}`,
            ])}
            placeholder="Choose from the register"
            id={`${id}-tool`}
            className="w-full"
          />
        </FieldBox>
      ) : (
        <InputField
          label="Number"
          hint="As it will be marked. Needed before it is received."
          fieldClass="sm:col-span-3"
          maxLength={30}
          {...box("toolNumber")}
        />
      )}
      {kind === "die" ? (
        <FieldBox id={`${id}-type`} label="Die type" className="sm:col-span-3">
          <Choice
            value={draft.dieType === "" ? "none" : draft.dieType}
            onChange={(v) => set({ dieType: v === "none" ? "" : v })}
            options={[["none", "Not set"], ...dieTypes.map((t) => [t.value, t.label] as const)]}
            id={`${id}-type`}
            className="w-full"
          />
        </FieldBox>
      ) : (
        <InputField
          label="Colours"
          hint="Up to six, separated by commas."
          fieldClass="sm:col-span-3"
          placeholder="e.g. Black, PMS 186"
          {...box("colours")}
        />
      )}
      <InputField
        label="For items"
        hint="Item numbers. Receiving names the tool on each."
        fieldClass="sm:col-span-3"
        placeholder="e.g. ZZ0001"
        {...box("specNos")}
      />
      {repair ? null : kind === "die" ? (
        <>
          <InputField
            label="Number up"
            fieldClass="sm:col-span-2"
            inputMode="numeric"
            {...box("numberUp")}
          />
          {inches("Die size width", "width")}
          {inches("Die size length", "length")}
          {inches("Press sheet width", "sheetWidth")}
          {inches("Press sheet length", "sheetLength")}
          <InputField
            label="Board grade and flute"
            hint="Printed on the PO for the die maker."
            fieldClass="sm:col-span-6"
            maxLength={60}
            placeholder="e.g. 32ECT C"
            {...box("board")}
          />
        </>
      ) : (
        <>
          {inches("Print size width", "width")}
          {inches("Print size length", "length")}
        </>
      )}
    </div>
  );
}

/** Board parts by size, grade or part number, stock sheets first. */
function BoardPicker({
  selected,
  onPick,
}: {
  readonly selected: StockPart | null;
  readonly onPick: (part: StockPart) => void;
}) {
  const [search, setSearch] = useState("");
  const result = useAtomValue(partsOfKindAtom("board"));
  // What open jobs need of each sheet, so the buyer orders for them and not only for the shelf.
  const figures = AsyncResult.getOrElse(
    useAtomValue(queryIf(useAccess().canCall("materialStockList"), () => boardFiguresAtom)),
    () => null,
  );
  const figuresOf = new Map(figures?.map((f) => [f.partId, f]) ?? []);
  // A size typed as a fraction, or with any x, finds the size shown.
  const found = sizedFinder(search);
  const size = sizeSearch(search);
  // "48 x 96", with or without the grade.
  const ofSize = (p: StockPart) => {
    const sheet = boardSheetOf(p);
    return (
      size !== null &&
      sheet !== null &&
      isSizeSearched(size, sheet) &&
      sheet.grade.toLowerCase().includes(size.rest.toLowerCase())
    );
  };
  return (
    <SearchPicker
      label="Board"
      placeholder="Search size, part number or grade"
      search={search}
      onSearch={setSearch}
      result={AsyncResult.map(result, (parts) =>
        parts
          .filter(
            (p) =>
              p.active &&
              (ofSize(p) || [p.partNo, describePart(p), p.grade ?? "", p.description].some(found)),
          )
          .toSorted(
            (a, b) =>
              Number(b.isStockBoard) - Number(a.isStockBoard) || a.partNo.localeCompare(b.partNo),
          )
          .slice(0, 30),
      )}
      loading="Loading…"
      failed="Couldn't load the board."
      none="No board matches. Add the sheet on the Inventory screen first."
      keyOf={(p) => p.id}
      selected={selected?.id}
      onPick={onPick}
    >
      {(p) => (
        <>
          <span className="min-w-0 flex-1 truncate font-medium tabular">{describePart(p)}</span>
          <BoardFigures figures={figuresOf.get(p.id)} />
          {p.isStockBoard && <span className="text-muted-foreground text-xs">stock sheet</span>}
        </>
      )}
    </SearchPicker>
  );
}

const boardFiguresAtom = RlOneClient.query(
  "materialStockList",
  { kind: "board" },
  { reactivityKeys: [purchasingKey, stockKey] },
);

/** "72 in stock · 2,151 needed · 2,079 short" for a sheet, beside it in the picker. */
function BoardFigures({ figures }: { readonly figures: MaterialStockLine | undefined }) {
  if (!figures) return null;
  const short = Math.ceil(-figures.available);
  return (
    <span className="text-muted-foreground shrink-0 text-xs tabular">
      {[
        `${formatNumber(figures.physical - figures.setAside)} in stock`,
        ...(figures.onOrder > 0 ? [`${formatNumber(figures.onOrder)} on order`] : []),
        ...(figures.required > 0 ? [`${formatNumber(figures.required)} needed`] : []),
      ].join(" · ")}
      {short > 0 && (
        <span className="text-critical-ink font-medium"> · {formatNumber(short)} short</span>
      )}
    </span>
  );
}

/** What is bought into stock (bought-in products, tape, wrap) by part number, description or supplier ref. */
export function PartPicker({
  supplierCode,
  selected,
  onPick,
}: {
  readonly supplierCode: string;
  readonly selected: PurchasablePart | null;
  readonly onPick: (part: PurchasablePart) => void;
}) {
  const [search, setSearch] = useState("");
  const result = useAtomValue(purchasablePartsAtom(supplierCode, useSettled(search, 250)));
  return (
    <SearchPicker
      label="Product"
      placeholder="Search part number or description"
      search={search}
      onSearch={setSearch}
      result={result}
      failed="Couldn't search the products."
      none="Nothing stocked matches. A box must be an item bought in to receive to stock; tape, wrap and the like must be a part of the kind Other."
      keyOf={(p) => p.partId}
      selected={selected?.partId}
      onPick={onPick}
    >
      {(p) => (
        <>
          <span className="font-mono">{p.partNo}</span>
          <span className="text-muted-foreground min-w-0 flex-1 truncate">{p.description}</span>
          {p.hasSupplierPrice && (
            <span className="text-muted-foreground text-xs">price on file</span>
          )}
          {(p.versionNo ?? 0) < (p.latestVersionNo ?? 0) && (
            <span className="text-warning-ink text-xs">older version</span>
          )}
        </>
      )}
    </SearchPicker>
  );
}
