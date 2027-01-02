import { useAtomValue } from "@effect/atom-react";
import {
  type ConversionBoard,
  type ConversionPiece,
  type ConvertQuoteInput,
  type ConvertQuoteResult,
  type CustomerCode,
  type IsoDate,
  type Quote,
  type SalesOrderSummary,
  sameQuantity,
} from "@rl-one/domain";
import {
  type BaseInputs,
  CHIPBOARD_DOUBT,
  coloursText,
  inchesText,
  isDieNotSaid,
  isNamelessStep,
  oneTimeForQty,
  otherWayBreak,
  quotedPriceFor,
  readWonNote,
  roundUnitPrice,
  saysChipboardButCorrugated,
  storedOtherPrice,
  unitPriceText,
} from "@rl-one/domain/quoting";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { CreditStatusBadge, creditStatusHint } from "@/components/customers/customer-meta";
import { ConvertProspectDialog } from "@/components/customers/onboarding";
import { DialogButtons, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { useOpenCreditOverride } from "@/components/finance/use-credit-override";
import {
  ClosedDayHint,
  DuplicatePoWarning,
  RequiredPoWarning,
} from "@/components/orders/po-warnings";
import { PriceInput } from "@/components/price-input";
import { formatBreakTotalIn } from "@/components/quotes/break-total";
import { Refusal } from "@/components/refusal";
import { TickBox } from "@/components/tick-box";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useSettled } from "@/hooks/use-settled";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { fillsBox } from "@/lib/fills-box";
import { formatCadIn, formatDate, formatInteger, formatMoney, todayIso } from "@/lib/format";
import { useSendForBoardDecision } from "@/lib/order-entry-settings";
import { itemPalletPriceText } from "@/lib/pallet-charge";
import { foreignTwin } from "@/lib/price-twin";
import { useProposedDueDate } from "@/lib/proposed-due-date";
import { parseWholeQuantity, quantityProblem } from "@/lib/quantity";
import { useSave } from "@/lib/use-save";
import { cn } from "@/lib/utils";
import { whoCan } from "@/lib/who-can";
import { queryIf } from "@/rpc/allowed";
import { customerAtom, deliveryAddressesAtom } from "@/rpc/customers";
import { stylesAtom } from "@/rpc/estimating";
import { orderBookFirstPage } from "@/rpc/orders";
import { conversionPreviewQuery, convertQuoteAtom, convertQuoteKeys } from "@/rpc/quote-workflow";
import { palletTypesAtom } from "@/rpc/specs";
import {
  innerBoardDifference,
  itemBoardDifference,
  matchOf,
  needsBoard,
  pieceBoardDifference,
  pricedFor,
  pricedOnText,
} from "./convert-board";
import {
  type ComponentRow,
  componentsOf,
  KitComponentsField,
  kitRowsOf,
  PiecesNotMade,
  useQuotedParts,
} from "./convert-kit-components";
import {
  BoardField,
  boardKey,
  boardText,
  choiceOf,
  RollGradeNote,
  StylePicker,
} from "./convert-pickers";
import { convertedItem } from "./converted-spec";
import { ExpiredNotice } from "./expired-notice";
import { unfinishedSave } from "./lost-answer";
import { Callout, Hint, ToItem, ToQuote } from "./parts";
import { QuotePriceCautions } from "./price-cautions";
import { savedWarnings, shipToAddress, storedOneTime } from "./quote-copy";
import { ApplyRebuildForm } from "./rebuild-apply";
import { increasePctText } from "./requote-reason";
import { StepMachines, stepsWithoutMachine } from "./step-machines";

/** Turn a quote into a spec (and optionally an order). OWNER: quote workflow web agent. */
export interface ConvertQuoteDialogProps {
  readonly quote: Quote;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConverted: (result: Pick<ConvertQuoteResult, "quote">) => void;
  /** An expired draft was dated today; the dialog stays open. */
  readonly onChanged: (quote: Quote) => void;
  /** An expired sent quote was requoted instead. */
  readonly onRequoted: (quote: Quote) => void;
}

/** How the product is supplied: made here, or bought in (1.8). */
type Supply = "make" | "receive_to_stock" | "supplier_despatch";
const supplyLabels: Record<Supply, string> = {
  make: "Make it here",
  receive_to_stock: "Buy it in, receive into stock",
  supplier_despatch: "Buy it in, the supplier ships it",
};

/** The print colours the item gets, and whether any is still to be named there. */
const printNote = (colours: number, names: ReadonlyArray<string>) => {
  const named = names.filter((n) => n !== "").length;
  const printed = `Printed ${coloursText(
    colours,
    names.map((name) => ({ name, kind: "stock" as const })),
  )}`;
  if (named >= colours) return `${printed}.`;
  return `${printed}; name ${named > 0 ? "the rest" : "the colours"} on the item.`;
};

const addressText = (a: DeliveryAddress) =>
  [a.name, a.addressLines.find((l) => l.trim() !== "")].filter(Boolean).join(", ");

/** The line under a board, red while one is still to be picked. */
const underBoard = (missing: boolean) =>
  cn("text-xs", missing ? "text-destructive" : "text-muted-foreground");

/** With no delivery address the delivery note names the customer's own. */
const OWN_ADDRESS = "Ships to the customer's own address";

/** A spec holds at most this many quantity breaks. */
const MAX_SPEC_BREAKS = 10;

/** A money total, or a dash when hidden. */
const total = (v: number | null) => (v === null ? "—" : formatMoney(v));

export function ConvertQuoteDialog({
  quote,
  open,
  onOpenChange,
  onConverted,
  onChanged,
  onRequoted,
}: ConvertQuoteDialogProps) {
  const canOrder = useAccess().can("orders.edit");
  const { rebuild } = quote;
  const onClose = () => onOpenChange(false);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn(
          "max-h-[92vh] overflow-y-auto",
          rebuild === null ? "sm:max-w-2xl" : "sm:max-w-4xl",
        )}
      >
        <DialogHeader className="max-sm:px-6">
          <DialogTitle>
            {rebuild === null
              ? `Convert quote ${quote.reference} to an ${canOrder ? "order" : "item"}`
              : `Apply quote ${quote.reference} to item ${rebuild.specNo}`}
          </DialogTitle>
          <DialogDescription>
            {rebuild !== null
              ? "The item gets a new version from the quote and keeps its number, orders, history and files."
              : canOrder
                ? "Say what they ordered. The quote fills in the rest, and its item is made with the order."
                : "The quote fills in the item: its board, style, sizes, packing, route and prices."}
          </DialogDescription>
        </DialogHeader>
        {open &&
          (rebuild === null ? (
            <>
              <ExpiredNotice quote={quote} onRedated={onChanged} onRequoted={onRequoted} />
              <QuotePriceCautions quote={quote} />
              <ConvertForm quote={quote} onClose={onClose} onConverted={onConverted} />
            </>
          ) : (
            <ApplyRebuildForm
              quote={quote}
              rebuild={rebuild}
              onClose={onClose}
              onApplied={onConverted}
            />
          ))}
      </DialogContent>
    </Dialog>
  );
}

function ConvertForm({
  quote,
  onClose,
  onConverted,
}: {
  readonly quote: Quote;
  readonly onClose: () => void;
  readonly onConverted: (result: ConvertQuoteResult) => void;
}) {
  const convert = useSave(convertQuoteAtom, convertQuoteKeys(quote.quoteNo), (exit) => {
    const { lost, message } = unfinishedSave(exit);
    return lost ? message : `The quote was not converted. ${message}`;
  });
  const id = useId();
  // Raising the order too is order entry (`orders.edit`).
  const access = useAccess();
  const canOrder = access.can("orders.edit");
  const canConvert = access.canCall("convertProspect");
  // The lead time the quote gave the customer, else the sales lead time in Setup.
  const leadDays = quote.ordering.leadTimeDays;
  const proposedDue = useProposedDueDate(todayIso(), undefined, leadDays ?? undefined);
  // A price the approver refused can't go on the item.
  const twoPrices = storedOtherPrice(quote.results);
  // Which of its two prices the customer took: the one their copy gave, until another is picked.
  const [otherPicked, setOther] = useState<boolean | undefined>(undefined);
  const otherPrice = twoPrices !== null && (otherPicked ?? quote.copy.prices === "other");
  const breaks = (
    twoPrices !== null && otherPrice
      ? quote.breaks.flatMap((b) => otherWayBreak(twoPrices, b) ?? [])
      : quote.breaks
  ).filter(
    (b) =>
      b.quantity > 0 &&
      !quote.priceApprovals.some((a) => !a.approved && sameQuantity(a.quantity, b.quantity)),
  );
  const previewResult = useAtomValue(conversionPreviewQuery(quote.quoteNo, otherPrice));
  const preview = AsyncResult.isSuccess(previewResult) ? previewResult.value : null;
  const stylesResult = useAtomValue(stylesAtom({}));
  const styles = AsyncResult.isSuccess(stylesResult) ? stylesResult.value : [];

  const [chosen, setChosen] = useState<ReadonlySet<number>>(
    () => new Set(breaks.slice(0, MAX_SPEC_BREAKS).map((b) => b.seq)),
  );
  // What the customer said yes to, noted when the quote was marked won.
  const said = readWonNote(quote.events.findLast((e) => e.action === "won")?.note ?? "");
  const saidBreak =
    said.quantity === null
      ? undefined
      : (({ exact, below }) => exact ?? below)(quotedPriceFor(breaks, said.quantity));
  // Whoever may enter orders raises it with the spec unless they untick it (1.3).
  const [withOrderPicked, setWithOrder] = useState(canOrder);
  const [pickedSeq, setPickedSeq] = useState<number | null>((saidBreak ?? breaks[0])?.seq ?? null);
  const [orderQty, setOrderQty] = useState(String(said.quantity ?? breaks[0]?.quantity ?? ""));
  // The quantity between two breaks that takes the price of the break below it, when chosen.
  const [belowFor, setBelowFor] = useState<number | null>(null);
  // The date they asked for while it can still be met, else the lead time, until one is typed.
  const [datePicked, setDate] = useState<string | undefined>(undefined);
  const requiredDate =
    datePicked ??
    (said.wantedBy !== null && said.wantedBy >= todayIso() ? said.wantedBy : proposedDue) ??
    "";
  // The customer's price increases since the quote date: only when asked for.
  const increase = quote.priceIncreaseSince;
  const [increasePicked, setWithIncrease] = useState(false);
  const withIncrease = increasePicked && increase !== null;
  const priced = (price: number | null) =>
    price === null || !withIncrease ? price : roundUnitPrice(price * increase.factor);
  // Follows the picked order's PO until one is typed.
  const [poPicked, setPoRef] = useState<string | undefined>(undefined);
  // An open order of the customer's the item goes on; null raises a new one.
  const [addToPicked, setAddTo] = useState<SalesOrderSummary | null>(null);
  const [supplyPicked, setSupply] = useState<Supply | undefined>(undefined);
  // Each of these follows the preview's suggestion until the user changes it.
  const [boardPicked, setBoard] = useState<string | null | undefined>(undefined);
  const [stylePicked, setStyle] = useState<number | null | undefined>(undefined);
  const [palletPicked, setPallet] = useState<string | undefined>(undefined);
  // Amounts for charges quoted "to be confirmed", by key; blank leaves one uncharged.
  const [confirmed, setConfirmed] = useState<Readonly<Record<string, string>>>({});
  const [diePicked, setDie] = useState<string | undefined>(undefined);
  const [palletTypePicked, setPalletType] = useState<string | null | undefined>(undefined);
  const [newDiePicked, setNewDie] = useState<boolean | undefined>(undefined);
  const [newPlatesPicked, setNewPlates] = useState<boolean | undefined>(undefined);
  const [boardDecisionPicked, setBoardDecision] = useState<boolean | undefined>(undefined);
  const boardDecisionDefault = useSendForBoardDecision();
  const palletTypes = AsyncResult.getOrElse(useAtomValue(palletTypesAtom), () => []);
  const [addressPicked, setAddress] = useState<number | null | undefined>(undefined);
  // A kitted quote's components (1.4); a piece's or the inner sleeve's board (1.5).
  const [componentRows, setComponentRows] = useState<ReadonlyArray<ComponentRow>>(() =>
    kitRowsOf(quote),
  );
  const quotedParts = useQuotedParts(componentRows, setComponentRows);
  const [piecePicked, setPiece] = useState<Readonly<Record<string, string | null>>>({});
  // Converts at typed prices with no cost behind them; charges the freight beside the price.
  const [acceptNoCost, setAcceptNoCost] = useState(false);
  const [freightPicked, setFreight] = useState<boolean | undefined>(undefined);
  const [innerPicked, setInner] = useState<string | null | undefined>(undefined);
  const [machinePicked, setMachine] = useState<Readonly<Record<string, string | null>>>({});

  const code = quote.customerCode as CustomerCode;
  const account = useAtomValue(queryIf(quote.customerCode !== null, () => customerAtom(code)));
  const customer = AsyncResult.isSuccess(account) ? account.value : null;
  const addressesResult = useAtomValue(
    queryIf(quote.customerCode !== null, () => deliveryAddressesAtom(code)),
  );
  const addresses = (AsyncResult.getOrElse(addressesResult, () => null) ?? []).filter(
    (a) => a.active,
  );
  // The quote's Ship to, else the customer's default, else their only one, as the server picks
  // when none is chosen.
  const shipTo = shipToAddress(addresses, quote.copy.shipToAddressId);
  const addressId = addressPicked !== undefined ? addressPicked : (shipTo?.id ?? null);

  // An account on stop still takes the one order a credit override lets through (PCKs017).
  const stopped = customer?.creditStatus === "on_stop";
  const override = useOpenCreditOverride(quote.customerCode ?? undefined, "order", stopped);
  const onStop = stopped && override === null;
  const withOrder = canOrder && withOrderPicked && !onStop;
  const addTo = withOrder ? addToPicked : null;
  const poRef = poPicked ?? (said.customerPo || (addTo?.customerPo ?? ""));
  /** What the order is billed in: an existing one keeps the currency it was entered in. */
  const orderCurrency = addTo?.currencyCode ?? customer?.currencyCode ?? "CAD";
  /** Billed in another currency: the order takes the quote's C$ prices converted. */
  const usd = orderCurrency !== "CAD";
  /** The prices in both, at the rate the order takes: its own, or the quote's for a new one. */
  const currency = useCadRates().selling(
    addTo ??
      (customer && {
        currencyCode: customer.currencyCode,
        exchangeRate: customer.currencyCode === "USD" ? quote.usdSell : null,
      }),
  );
  const shownPrice = (v: number | null) => formatCadIn(v, currency, unitPriceText);
  const [converted, setConverted] = useState(false);
  // A prospect becomes a customer at its first PO (go-live questionnaire S3): before the order.
  const prospect =
    withOrder && !converted && customer?.accountType === "prospect" ? customer : null;

  // A custom quote of plain costs: nothing on it says whether it is made or bought.
  const askSupply =
    quote.quoteType === "custom" &&
    preview !== null &&
    preview.steps.length === 0 &&
    preview.boardLabel === null &&
    !preview.boardRequired &&
    preview.pieces.length === 0 &&
    !preview.kit &&
    preview.rollGrade === null;
  const supply = supplyPicked ?? "make";
  const making = supply === "make";
  /** The item an earlier version of this quote became: this one adds a version to it. */
  const earlierItem =
    quote.versions
      .flatMap((v) =>
        v.quoteNo !== quote.quoteNo && v.specNo !== null
          ? [{ specNo: String(v.specNo), reference: v.reference }]
          : [],
      )
      .at(-1) ?? null;
  const seesCosts = access.can("costs.view");
  const pieces = making ? (preview?.pieces ?? []) : [];
  const kitted = making && preview?.kit === true;
  const parsedComponents = kitted ? componentsOf(componentRows) : { components: [] };
  const components = "components" in parsedComponents ? parsedComponents.components : [];
  const componentError = "error" in parsedComponents ? parsedComponents.error : null;
  const findBoard = (key: string | null) =>
    preview?.boards.find((b) => boardKey(b) === key) ?? null;
  // A quoted quantity typed is that break, as it is when its button is pressed.
  const typedBreak = quotedPriceFor(breaks, parseWholeQuantity(orderQty) ?? 0).exact;
  const pickedBreak = breaks.find((b) => b.seq === pickedSeq);
  const orderSeq =
    typedBreak && typedBreak.quantity !== pickedBreak?.quantity ? typedBreak.seq : pickedSeq;
  // The quantity ordered, else the item's first, says which supplier's price the quote used.
  const mainSeq =
    withOrder && breaks.some((b) => b.seq === orderSeq)
      ? (orderSeq ?? undefined)
      : breaks.find((b) => chosen.has(b.seq))?.seq;
  /** What is picked for a board of the quote's, the one suggested until then. */
  const toSetUp = (
    quoted: Pick<ConversionPiece, "pricedBy" | "suggestedBoard">,
    picked: string | null | undefined,
    differs: (board: ConversionBoard | null) => string | null,
  ) => {
    const priced = pricedFor(quoted.pricedBy, mainSeq);
    const suggestion = priced?.suggestedBoard ?? quoted.suggestedBoard;
    const suggested = suggestion && boardKey(suggestion);
    const key = picked === undefined ? suggested : picked;
    const board = findBoard(key);
    return {
      key,
      board,
      priced,
      difference: differs(board),
      suggestedDiffers: differs(findBoard(suggested)) !== null,
    };
  };
  const pieceBoards = pieces.map((piece) => ({
    piece,
    ...toSetUp(piece, piecePicked[piece.key], (b) => pieceBoardDifference(piece, b, mainSeq)),
  }));
  const pieceMissing = pieceBoards.some((x) => x.piece.boardRequired && x.board === null);
  const innerQuoted = preview?.innerBoard ?? null;
  const inner =
    innerQuoted &&
    toSetUp(innerQuoted, innerPicked, (b) => innerBoardDifference(innerQuoted, b, mainSeq));
  const innerMissing = making && inner !== null && inner.board === null;
  // Nobody is bought from who was not the one priced without it being said.
  const main =
    preview && toSetUp(preview, boardPicked, (b) => itemBoardDifference(preview, b, mainSeq));
  const board = main?.board ?? null;
  // A job cut from a roll takes the roll grade the quote's roll stock matches.
  const roll = preview?.rollGrade ?? null;
  const boardRequired = preview !== null && needsBoard(preview);
  const boardMissing = making && pieces.length === 0 && boardRequired && board === null;
  // A kit is ordered with its components: the order waits until they are listed.
  const componentsMissing = kitted && components.length === 0;
  // The quote's own style unless another is picked: the server adds it when RL One does not have
  // it in the quote's flute, so it is only sent when somebody changed it.
  const quotedStyle = preview?.suggestedStyle ?? null;
  const styleId = stylePicked !== undefined ? stylePicked : (quotedStyle?.id ?? null);
  const pallet =
    palletPicked ?? (preview && preview.palletQty > 0 ? String(preview.palletQty) : "");
  /** Pieces per pallet; 0 when none is given, null when the text is no whole number. */
  const palletQty = /^0*$/.test(pallet.trim()) ? 0 : parseWholeQuantity(pallet);
  const palletOk = palletQty !== null;
  const dieRef = diePicked ?? preview?.dieRef ?? "";
  const palletType =
    palletTypePicked !== undefined ? palletTypePicked : (preview?.suggestedPalletType ?? null);
  // What goes on Tooling to order: the quote's ticks, and what it charges new tooling for, a die
  // that has its number already included.
  const newDie = newDiePicked ?? (quote.tooling.newDie || preview?.chargedTooling.die === true);
  const newPlates =
    newPlatesPicked ?? (quote.tooling.newPlates || preview?.chargedTooling.plates === true);
  // What the quote leaves open is asked for in the form, and stays there once it is answered.
  const open = {
    board:
      preview !== null &&
      ((preview.suggestedBoard === null && (boardRequired || (roll !== null && !roll.adds))) ||
        // Another supplier's than the one priced: the person picks, or leaves it.
        main?.suggestedDiffers === true),
    inner:
      innerQuoted !== null &&
      (innerQuoted.suggestedBoard === null || inner?.suggestedDiffers === true),
    pieces: pieceBoards.some(
      (x) => (x.piece.boardRequired && x.piece.suggestedBoard === null) || x.suggestedDiffers,
    ),
    palletType:
      preview !== null && preview.palletSize !== "" && preview.suggestedPalletType === null,
  };
  const [asked, setAsked] = useState(open);
  const parts = ["board", "inner", "pieces", "palletType"] as const;
  const newly = parts.filter((part) => open[part] && !asked[part]);
  if (newly.length > 0) {
    setAsked({ ...asked, ...Object.fromEntries(newly.map((part) => [part, true])) });
  }
  /** Whether what comes from the quote is open to change. */
  const [changing, setChanging] = useState(false);
  const boardDecision = boardDecisionPicked ?? boardDecisionDefault;
  // Steps whose rate names no machine: whoever converts picks one, once for each rate.
  const unrouted = making ? stepsWithoutMachine(preview?.steps ?? []) : [];
  const nameless = unrouted.flatMap((s) => s.labels).filter(isNamelessStep).length;
  /** What on the quote looks wrong, though it converts. */
  const doubts = [
    ...(saysChipboardButCorrugated(quote.title, quote.quoteType, quote.inputs as BaseInputs)
      ? [CHIPBOARD_DOUBT]
      : []),
    // A die number typed here says which die it is.
    ...(making && dieRef.trim() === "" ? savedWarnings(quote.results).filter(isDieNotSaid) : []),
    ...(nameless === 0
      ? []
      : [
          nameless === 1
            ? 'A step on the quote has no name, so nobody can tell which machine it is for. Name it on the quote first, or the job sheet says only "Step 1".'
            : `${nameless} steps on the quote have no name, so nobody can tell which machines they are for. Name them on the quote first, or the job sheet says only "Step 1".`,
        ]),
  ];
  const pickedMachines = unrouted.flatMap(({ step }) => {
    const machineCode = machinePicked[step];
    return machineCode ? [{ step, machineCode }] : [];
  });

  const blocked = quote.needsApproval
    ? "This quote needs approval before it can be converted. Submit it for approval first."
    : quote.customerCode === null
      ? "Pick the customer on the quote first: an item belongs to a customer."
      : breaks.length === 0
        ? "This quote has no priced breaks. Add a quantity and save it first."
        : quote.status === "lost"
          ? "This quote is marked lost. Move it back to draft first."
          : null;

  const toggle = (seq: number, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(seq);
    else next.delete(seq);
    setChosen(next);
  };

  const orderBreak = breaks.find((b) => b.seq === orderSeq);
  const qty = parseWholeQuantity(orderQty) ?? 0;
  const qtyOk = qty > 0;
  // A quoted quantity takes its price; one between breaks only offers the break below.
  const quoted = qtyOk ? quotedPriceFor(breaks, qty) : null;
  const below = quoted?.below;
  const priceBreak = quoted?.exact ?? (belowFor === qty ? below : undefined);
  const orderPrice = priced(priceBreak?.unitPrice ?? null);
  /** Takes the price of the break below, for a quantity the quote did not price. */
  const offerBelow = withOrder && below && !priceBreak && (
    <Button
      size="sm"
      variant="outline"
      className="justify-self-start"
      onClick={() => setBelowFor(qty)}
    >
      Use quoted break of {formatInteger(below.quantity)}
      {below.unitPrice === null ? "" : ` (${shownPrice(priced(below.unitPrice))} each)`}
    </Button>
  );

  // Breaks with no material price: ones nobody typed a price for wait for the quote to be put
  // right; ones with a typed price wait for a yes, unless nothing is made from that material.
  const unpriced = (preview?.unpriced ?? []).filter(
    (u) => chosen.has(u.seq) || u.seq === priceBreak?.seq,
  );
  const unpricedWhy = [...new Set(unpriced.map((u) => u.why))].join("; ");
  const cannotPrice = unpriced.some((u) => !u.typed);
  const askNoCost = making && unpriced.length > 0 && !cannotPrice;
  const missingSize = preview?.missingSize ?? null;
  /** What has to be put right on the quote itself before it converts at all. */
  const quoteProblem = [
    ...(missingSize === null ? [] : [missingSize]),
    ...(cannotPrice ? [`The material has no price (${unpricedWhy})`] : []),
  ];
  /** Several addresses and none the usual one: nobody guesses where an order ships. */
  const askAddress = withOrder && addTo === null && addresses.length > 1 && shipTo === null;
  /** Truck freight the quote works out beside its price, for the quantity ordered. */
  const freightEach =
    withOrder && qtyOk ? (preview?.freight.find((f) => f.seq === priceBreak?.seq)?.each ?? 0) : 0;
  // It is part of what was quoted, so leaving it off is somebody's choice.
  const chargeFreight = freightPicked ?? true;

  const amounts = Object.entries(confirmed).flatMap(([key, text]) => {
    const clean = text.replace(/[$,\s]/g, "");
    return clean === "" ? [] : [[key, Number(clean)] as const];
  });
  /** What the order is billed once: the die, the plates and the other one-time charges. */
  const once = oneTimeForQty(storedOneTime(quote.results) ?? [], priceBreak?.quantity).flatMap(
    (c) => {
      const amount = c.toConfirm ? (amounts.find(([key]) => key === c.key)?.[1] ?? 0) : c.amount;
      return amount > 0 ? [{ label: c.label.trim() || c.kind, amount }] : [];
    },
  );
  const onceTotal = once.reduce((sum, c) => sum + c.amount, 0);
  const smallest = Math.min(...breaks.map((b) => b.quantity));
  /** Why it can't be converted as the form stands; said beside the button. */
  const whyNot = () => {
    if (chosen.size === 0) return "Tick at least one price break for the item.";
    if (quoteProblem.length > 0)
      return "Put the quote right first: what it is missing is at the top.";
    if (askNoCost && !acceptNoCost)
      return "The quote's material has no price: tick to convert at its prices, or put the quote right.";
    if (prospect !== null)
      return `${prospect.name} is a prospect: convert it to a customer first, or untick the order.`;
    if (boardMissing || pieceMissing) return "Pick the board the job is cut from.";
    if (askSupply && supplyPicked === undefined)
      return "Say whether it is made here or bought in: the quote has no board and no steps.";
    if (askAddress && addressPicked === undefined) return "Pick where the order ships.";
    if (innerMissing) return "Pick the inner sleeve's board.";
    if (componentError !== null) return componentError;
    if (withOrder && componentsMissing)
      return "List the kit's components to raise its order, or untick the order.";
    if (making && !palletOk) return `Pallet quantity: ${quantityProblem(pallet).toLowerCase()}.`;
    if (amounts.some(([, amount]) => !(Number.isFinite(amount) && amount >= 0)))
      return "Type the charges to be confirmed as amounts, or leave them blank.";
    if (!withOrder) return null;
    if (!qtyOk) return "Type the order's quantity as a whole number.";
    if (priceBreak) return null;
    return `The quote has no price for ${formatInteger(qty)}, so the order can't be raised. ${
      below
        ? `Use the price for ${formatInteger(below.quantity)}`
        : `Order at least ${formatInteger(smallest)}, its smallest break`
    }, or requote for this quantity.`;
  };
  const problem = whyNot();

  const go = async () => {
    // The reason is beside the button; Enter in a field gets here with it showing.
    if (problem !== null) return;
    const allChosen = chosen.size === breaks.length;
    const payload: ConvertQuoteInput = {
      quoteNo: quote.quoteNo,
      ...(twoPrices === null ? {} : { otherPrice }),
      ...(allChosen
        ? {}
        : { breakSeqs: breaks.filter((b) => chosen.has(b.seq)).map((b) => b.seq) }),
      // Without the preview the server falls back to its own suggestions.
      ...(preview === null
        ? {}
        : {
            ...(making && pieces.length === 0 ? choiceOf(board) : {}),
            ...(pieces.length > 0
              ? { pieceBoards: pieceBoards.map((x) => choiceOf(x.board)) }
              : {}),
            ...(making && inner?.board ? { innerBoard: choiceOf(inner.board)! } : {}),
            ...(kitted && components.length > 0 ? { components } : {}),
            ...(stylePicked === undefined ? {} : { styleId: stylePicked }),
            ...(making && pickedMachines.length > 0 ? { machines: pickedMachines } : {}),
            ...(palletQty === null ? {} : { palletQty }),
            dieRef: dieRef.trim(),
            ...(making ? { palletTypeCode: palletType, newTooling: { newDie, newPlates } } : {}),
          }),
      // Only one that was picked: the server knows the quote's Ship to even when we don't.
      ...(addressPicked === undefined ? {} : { deliveryAddressId: addressPicked }),
      ...(withIncrease ? { withIncrease: true } : {}),
      ...(askNoCost && acceptNoCost ? { acceptNoCost: true } : {}),
      ...(making ? {} : { boughtIn: supply }),
      ...(amounts.length > 0 ? { confirmedCharges: Object.fromEntries(amounts) } : {}),
      ...(withOrder && orderBreak
        ? {
            order: {
              breakSeq: orderBreak.seq,
              quantity: qty,
              ...(quoted?.exact || !priceBreak ? {} : { priceBreakSeq: priceBreak.seq }),
              ...(requiredDate === "" ? {} : { requiredDate: requiredDate as IsoDate }),
              ...(poRef.trim() === "" ? {} : { customerOrderRef: poRef.trim() }),
              ...(making && boardDecision ? { sendForBoardDecision: true } : {}),
              ...(freightEach > 0 ? { chargeFreight } : {}),
              ...(addTo === null ? {} : { addToOrderNo: addTo.orderNo }),
            },
          }
        : {}),
    };
    const saved = await convert.run(payload);
    if (!saved) return;
    const r = saved.value;
    toast.success(`Quote ${quote.reference} converted`, {
      description: (
        <span className="flex flex-wrap gap-x-3">
          <ToItem specNo={r.specNo} className="underline underline-offset-4">
            Item {convertedItem(quote, r.specNo)}
          </ToItem>
          {r.pieceSpecNos.length > 0 && (
            <span>
              a kit of {r.pieceSpecNos.length} piece items ({r.pieceSpecNos.join(", ")})
            </span>
          )}
          {r.salesOrderNo !== null ? (
            <Link
              to="/orders/$orderNo"
              params={{ orderNo: String(r.salesOrderNo) }}
              className="underline underline-offset-4"
            >
              {addTo === null ? "Order" : "Added to order"} {r.salesOrderNo}
            </Link>
          ) : (
            <span>
              {access.can("quotes.approve")
                ? "is pending: open it and press Approve, then it can be ordered"
                : `waits for ${whoCan("quotes.approve")} to approve it before it can be ordered`}
            </span>
          )}
        </span>
      ),
      duration: 10_000,
    });
    onConverted(r);
    onClose();
  };

  if (blocked) {
    return (
      <>
        <Callout>{blocked}</Callout>
        <DialogButtons onCancel={onClose} cancel="Close" />
      </>
    );
  }

  const palletTypeText = palletTypes.find((t) => t.code === palletType)?.description ?? palletType;
  const styleText = styles.find((st) => st.id === styleId)?.description ?? quotedStyle?.description;
  const tooling = [newDie ? "new die" : "", newPlates ? "new print plates" : ""].filter(Boolean);
  const address = addresses.find((a) => a.id === addressId);
  /** What the quote fills in, on one line, so nobody has to open it to see that it is right. */
  const fromQuote = [
    making
      ? pieces.length > 0
        ? `a kit of ${pieces.length === 1 ? "its piece" : `${pieces.length} pieces`}`
        : board !== null
          ? boardText(board)
          : (preview?.boardLabel ?? "")
      : supplyLabels[supply].toLowerCase(),
    styleText ?? "",
    making && palletQty !== null && palletQty > 0
      ? `${formatInteger(palletQty)} a pallet${palletTypeText ? ` (${palletTypeText})` : ""}`
      : "",
    making ? tooling.join(" and ") : "",
    chosen.size === 1 ? "1 price break" : `${chosen.size} price breaks`,
    addTo !== null
      ? `ships to order ${addTo.orderNo}'s address`
      : address
        ? `ships to ${addressText(address)}`
        : askAddress && addressPicked === undefined
          ? ""
          : OWN_ADDRESS.toLowerCase(),
  ]
    .filter((part) => part !== "")
    .join(" · ");
  const atMax = chosen.size >= MAX_SPEC_BREAKS;

  // Each of these is asked for when the quote leaves it open, and is under Change otherwise.
  const boardField = making && preview !== null && main && pieces.length === 0 && (
    <BoardField
      id={`${id}-board`}
      label={
        <>
          {roll ? "Roll grade" : "Board"}
          {boardRequired ? "" : " (optional)"}
        </>
      }
      className="sm:col-span-2"
      boards={preview.boards}
      isMatch={(b) => b.matches}
      required={boardRequired}
      empty={roll?.adds ? `${roll.code}, added when it converts` : undefined}
      value={main.key}
      invalid={boardMissing}
      onChange={setBoard}
      difference={main.difference}
      quoted={preview}
      note={roll && board === null && <RollGradeNote roll={roll} />}
    >
      <p className={underBoard(boardMissing)}>
        {preview.boardLabel ? `Quoted on ${preview.boardLabel}.${pricedOnText(main.priced)} ` : ""}
        {boardMissing
          ? roll
            ? "Pick the roll grade the job is sheeted from."
            : "No RL One board matches it: pick the board to buy, so the job reaches Board to order."
          : board?.kind === "stock"
            ? "Cut from stock sheets."
            : board !== null
              ? board.matches && roll && roll.code !== null
                ? "Cut from a roll: the job counts in roll demand, and takes a roll on its Roll panel."
                : "Bought for the job on Board to order."
              : ""}
      </p>
    </BoardField>
  );
  const innerField = making && preview !== null && innerQuoted !== null && inner && (
    <BoardField
      id={`${id}-inner`}
      label="Inner sleeve board"
      className="sm:col-span-2"
      boards={preview.boards}
      isMatch={matchOf(innerQuoted.matchingBoards)}
      required
      value={inner.key}
      invalid={innerMissing}
      onChange={setInner}
      difference={inner.difference}
      quoted={innerQuoted}
    >
      <p className={underBoard(innerMissing)}>
        Quoted on {innerQuoted.boardLabel}.
        {innerMissing
          ? " No RL One board matches it: pick the board the sleeve is cut from."
          : `${pricedOnText(inner.priced)} The job sheet prints it with the sleeve.`}
      </p>
    </BoardField>
  );
  const palletTypeField = making && preview !== null && (
    <Labelled tight id={`${id}-pallet-type`} label="Pallet type" className="content-start">
      <Choice
        value={palletType ?? "none"}
        onChange={(v) => setPalletType(v === "none" ? null : v)}
        options={[
          ["none", "Not set"],
          ...palletTypes
            .filter((t) => t.active || t.code === palletType)
            .map((t) => [t.code, t.description || t.code] as const),
        ]}
        id={`${id}-pallet-type`}
        className="w-full"
      />
      {palletType === null && (
        <Hint>
          {preview.palletSize !== "" && preview.suggestedPalletType === null
            ? `No pallet type matches the quote's ${preview.palletSize}. `
            : ""}
          Without a type its jobs are left out of Pallets to order.
        </Hint>
      )}
    </Labelled>
  );
  const supplyField = (
    <Labelled tight id={`${id}-supply`} label="Supply" className="sm:col-span-2">
      <Choice
        value={askSupply ? (supplyPicked ?? "") : supply}
        onChange={(v) => {
          if (v !== "") setSupply(v);
        }}
        options={Object.entries(supplyLabels) as Array<[Supply, string]>}
        placeholder="Made here, or bought in?"
        id={`${id}-supply`}
        className="w-full"
      />
      {making ? (
        askSupply && (
          <Hint>
            The quote has no board and no steps. Made here, its job waits for a route on Planning.
          </Hint>
        )
      ) : (
        <Hint>
          A bought-in item raises no job: its order line goes to purchasing, with the cost it was
          quoted on. It gets no board or route.
        </Hint>
      )}
    </Labelled>
  );
  const addressField = AsyncResult.isSuccess(addressesResult) && (
    <Labelled tight id={`${id}-address`} label="Delivery address">
      <Choice
        value={askAddress && addressPicked === undefined ? "" : String(addressId ?? "none")}
        onChange={(v) => {
          // Radix clears a value that leaves the list; that is nobody's choice.
          if (v !== "") setAddress(v === "none" ? null : Number(v));
        }}
        options={[
          ["none", "The customer's own address"],
          ...addresses.map(
            (a) =>
              [
                String(a.id),
                `${a.number} · ${addressText(a)}${a.isDefault ? " (default)" : ""}`,
              ] as const,
          ),
        ]}
        placeholder="Pick where it ships"
        id={`${id}-address`}
        className="w-full"
      />
      {askAddress && (
        <Hint>
          The customer has {addresses.length} delivery addresses and none is marked as the default.
        </Hint>
      )}
    </Labelled>
  );
  const piecesField = pieces.length > 0 && preview !== null && (
    <div className="grid gap-3 rounded-md border p-3" data-testid="convert-pieces">
      <p className="text-sm">
        {pieces.length === 1
          ? "Made of several of one piece, cut on its own job: the piece becomes an item, and this item a kit of them. Board to order buys the piece's board."
          : `Made of ${pieces.length} pieces, each cut on its own job: each becomes an item, and this item a kit of them. Board to order buys each piece's board.`}
      </p>
      {pieceBoards.map(({ piece, key, board: picked, priced: by, difference }) => {
        const missing = piece.boardRequired && picked === null;
        return (
          <BoardField
            key={piece.key}
            id={`${id}-board-${piece.key}`}
            label={
              <>
                {piece.label}
                <span className="text-muted-foreground font-normal">
                  {" "}
                  · {formatInteger(piece.perUnit)} a unit · {inchesText(piece.blankW)} ×{" "}
                  {inchesText(piece.blankL)} in
                </span>
              </>
            }
            boards={preview.boards}
            isMatch={matchOf(piece.matchingBoards)}
            required={piece.boardRequired}
            value={key}
            invalid={missing}
            onChange={(v) => setPiece((current) => ({ ...current, [piece.key]: v }))}
            difference={difference}
            quoted={piece}
          >
            {(piece.boardLabel || missing) && (
              <p className={underBoard(missing)}>
                {piece.boardLabel ? `Quoted on ${piece.boardLabel}.${pricedOnText(by)} ` : ""}
                {missing ? "No RL One board matches it: pick the board to buy." : ""}
              </p>
            )}
          </BoardField>
        );
      })}
    </div>
  );

  return (
    <form
      // A column, not a grid: a field that spans both columns under "Change" is asked for here too,
      // and in a grid it would make a second column of everything.
      className="flex flex-col gap-5"
      onSubmit={submits(go)}
    >
      {quote.specNo !== null && (
        <Callout tone="info">
          Already converted to{" "}
          <ToItem specNo={quote.specNo}>item {convertedItem(quote, quote.specNo)}</ToItem>.
          Converting again makes another item.
        </Callout>
      )}

      {quote.specNo === null && earlierItem !== null && (
        <Callout tone="info">
          This makes a new version of{" "}
          <ToItem specNo={earlierItem.specNo}>item {earlierItem.specNo}</ToItem>, already made from
          quote {earlierItem.reference}. The version before it stays as it is.
        </Callout>
      )}
      {said.note !== "" && (
        <Callout tone="info" note="What they said yes to" className="whitespace-pre-wrap">
          <span className="font-medium">They said yes to:</span> {said.note}
        </Callout>
      )}

      {doubts.length > 0 && (
        <Callout as="div" note="Check before converting" className="grid gap-1">
          {doubts.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </Callout>
      )}
      {quoteProblem.length > 0 && (
        <Callout as="div" tone="critical" note="What the quote is missing" className="grid gap-1">
          <p className="font-medium">This quote can't be converted yet.</p>
          {quoteProblem.map((text) => (
            <p key={text}>{text}.</p>
          ))}
          <p>
            <ToQuote quoteNo={quote.quoteNo} onClick={onClose}>
              Put it right on the quote
            </ToQuote>
            {cannotPrice
              ? ": type the material's price, or pick a board a price book sells, and save."
              : ", and save it."}
          </p>
        </Callout>
      )}
      {quoteProblem.length === 0 && askNoCost && (
        <Callout as="div" note="Prices with no cost behind them" className="grid gap-2">
          <p>
            The quote's material has no price ({unpricedWhy}), so the item's cost leaves it out. Its
            selling prices were {quote.approvedWithoutCost ? "approved without it" : "typed"}.{" "}
            <ToQuote quoteNo={quote.quoteNo} onClick={onClose}>
              Put the material right on the quote
            </ToQuote>
            , or convert it as it is.
          </p>
          <TickBox
            checked={acceptNoCost}
            onChange={setAcceptNoCost}
            labelClassName="cursor-pointer font-medium"
            className="gap-3"
            label={<>Convert at the {quote.approvedWithoutCost ? "approved" : "typed"} prices</>}
          />
        </Callout>
      )}

      {increase !== null && (
        <Callout as="div" note="Price increase since this quote" className="grid gap-2">
          <p>
            {quote.customerName ?? "The customer"} has had a price increase since this quote's date
            ({formatDate(quote.quoteDate)}):{" "}
            {increase.increases
              .map(
                (i) => `${i.name}, ${increasePctText(i.pct)} from ${formatDate(i.effectiveDate)}`,
              )
              .join("; ")}
            . The quote's prices are from before it.
          </p>
          <TickBox
            checked={withIncrease}
            onChange={setWithIncrease}
            labelClassName="cursor-pointer font-medium"
            className="gap-3"
            label={<>Convert with the increase ({increasePctText(increase.pct)})</>}
          />
        </Callout>
      )}

      {twoPrices !== null && (
        <Labelled tight id={`${id}-way`} label="Which price the customer took">
          <Choice
            value={otherPrice ? "other" : "own"}
            onChange={(v) => setOther(v === "other")}
            options={[
              ["own", twoPrices.ownLabel],
              ["other", twoPrices.label],
            ]}
            id={`${id}-way`}
            className="w-full sm:w-72"
          />
          <Hint>The item, its route and the order are made at this price.</Hint>
        </Labelled>
      )}

      {customer && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>{customer.name}</span>
          <span className="text-muted-foreground">credit</span>
          <CreditStatusBadge status={customer.creditStatus} />
          {customer.creditStatus !== "clear" && (
            <span className="text-muted-foreground text-xs">{creditStatusHint(customer)}</span>
          )}
        </div>
      )}
      {onStop && canOrder && (
        <Callout tone="critical">
          {customer?.name} is on stop, so no order can be raised. The item can still be made ready.
        </Callout>
      )}
      {prospect && (
        <Callout as="div" className="flex flex-wrap items-center justify-between gap-3">
          <span className="min-w-48 flex-1">
            {prospect.name} is a prospect. Convert it to a customer before raising its first order.
          </span>
          {canConvert && (
            <ConvertProspectDialog customer={prospect} onConverted={() => setConverted(true)} />
          )}
        </Callout>
      )}

      {withOrder ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled tight id={`${id}-qty`} label="Quantity" className="content-start">
            <Input
              id={`${id}-qty`}
              reads="quantity"
              inputMode="numeric"
              value={orderQty}
              aria-invalid={!qtyOk || !priceBreak || undefined}
              onChange={(e) => setOrderQty(e.target.value)}
            />
            {!qtyOk && orderQty.trim() !== "" && (
              <p className="text-destructive text-xs">{quantityProblem(orderQty)}.</p>
            )}
            <div className="flex flex-wrap gap-1.5">
              {breaks.map((b) => (
                <Button
                  key={b.seq}
                  size="xs"
                  variant={qty === b.quantity ? "secondary" : "outline"}
                  aria-pressed={qty === b.quantity}
                  {...fillsBox}
                  onClick={() => {
                    setPickedSeq(b.seq);
                    setOrderQty(String(b.quantity));
                  }}
                >
                  {formatInteger(b.quantity)} @ {shownPrice(priced(b.unitPrice))}
                </Button>
              ))}
            </div>
            {qtyOk && !priceBreak && (
              <p className="text-destructive text-xs">
                The quote has no price for {formatInteger(qty)}.
              </p>
            )}
            {offerBelow}
          </Labelled>
          <Labelled tight id={`${id}-po`} label="Customer PO / reference" className="content-start">
            <Input id={`${id}-po`} value={poRef} onChange={(e) => setPoRef(e.target.value)} />
          </Labelled>
          <Labelled tight id={`${id}-date`} label="Required by" className="content-start">
            <Input
              id={`${id}-date`}
              type="date"
              value={requiredDate}
              onChange={(e) => setDate(e.target.value)}
            />
            {datePicked === undefined && leadDays === null && requiredDate === todayIso() && (
              <p className="text-warning-ink text-xs">
                Neither the quote nor Setup has a lead time, so this is today: type the date.
              </p>
            )}
            <ClosedDayHint dueOn={requiredDate} />
          </Labelled>
          {quote.customerCode !== null && (
            <OrderPicker
              id={`${id}-add-to`}
              customerCode={quote.customerCode}
              value={addTo}
              onChange={setAddTo}
            />
          )}
          {askAddress && <div className="sm:col-span-2">{addressField}</div>}
          {freightEach > 0 && (
            <TickBox
              checked={chargeFreight}
              onChange={setFreight}
              className="gap-3 sm:col-span-2"
              labelClassName="cursor-pointer font-normal"
              label={
                <>
                  Charge the quote's truck freight: {formatCadIn(qty * freightEach, currency)} (
                  {shownPrice(freightEach)} each, not in the price)
                </>
              }
            />
          )}
          <RequiredPoWarning customer={customer} customerPo={poRef} className="sm:col-span-2" />
          <DuplicatePoWarning
            customerCode={quote.customerCode ?? ""}
            customerPo={poRef}
            {...(addTo === null ? {} : { exceptOrderNo: addTo.orderNo })}
            className="sm:col-span-2"
          />
          {priceBreak && orderPrice !== null && (
            <Hint className="sm:col-span-2">
              Order value about{" "}
              {formatBreakTotalIn(
                // At a minimum the amount is what was quoted, whatever the price each rounds to.
                priceBreak.atMinimum && priceBreak.total !== null
                  ? {
                      quantity: qty,
                      unitPrice: orderPrice,
                      total:
                        (priceBreak.total / priceBreak.quantity) *
                        qty *
                        (withIncrease ? increase.factor : 1),
                      atMinimum: true,
                    }
                  : { quantity: qty, unitPrice: orderPrice, total: qty * orderPrice },
                currency,
              )}{" "}
              at {shownPrice(orderPrice)} each
              {quoted?.exact === undefined &&
                ` (the ${formatInteger(priceBreak.quantity)} break's price)`}
              {onceTotal > 0 &&
                `, + ${formatCadIn(onceTotal, currency)} once (${once.map((c) => c.label).join(", ")})`}
              .
              {usd &&
                (addTo === null
                  ? ` The order will be in ${orderCurrency}: these Canadian prices are converted at ${quote.usdSell === null ? "the rate on Setup" : `the quote's rate (÷ ${quote.usdSell})`}.`
                  : ` The order is in ${orderCurrency}: these Canadian prices are converted.`)}
            </Hint>
          )}
        </div>
      ) : (
        <div className="grid justify-items-start gap-2">
          <WaitsForApproval pieces={pieces.length} />
          {canOrder && !onStop && (
            <Button size="sm" variant="outline" onClick={() => setWithOrder(true)}>
              Raise the order too
            </Button>
          )}
        </div>
      )}

      {AsyncResult.isInitial(previewResult) && (
        <p className="text-muted-foreground text-sm">Reading the quote…</p>
      )}
      {AsyncResult.isFailure(previewResult) && (
        <Callout>
          Couldn't read what the quote holds. Converting picks the board and style that match it.
        </Callout>
      )}
      {askSupply && supplyField}
      {asked.board && boardField}
      {asked.inner && innerField}
      {asked.pieces && piecesField}
      {asked.palletType && palletTypeField}
      {kitted && (
        <fieldset className="grid gap-2 rounded-md border p-3">
          <legend className="px-1 text-sm font-medium">Kit components</legend>
          <Hint>
            Check the items and bought-in parts that go into one kit and how many of each, as the
            quote has them: ordering the kit makes or takes each item and proposes the bought-in
            parts to the buyer. Set a part's supplier and buying terms on the item afterwards.
          </Hint>
          <PiecesNotMade quote={quote} quoted={quotedParts} onLeave={onClose} />
          <KitComponentsField
            rows={componentRows}
            customerCode={quote.customerCode}
            onChange={setComponentRows}
            seesCosts={seesCosts}
          />
          {componentError ? (
            <p className="text-destructive text-xs">{componentError}</p>
          ) : (
            withOrder &&
            componentsMissing && (
              <p className="text-destructive text-xs">
                List the kit's components to raise its order, or untick the order under Change and
                add them on the item.
              </p>
            )
          )}
        </fieldset>
      )}
      {preview !== null && preview.unconfirmedCharges.length > 0 && (
        <fieldset className="grid gap-2 rounded-md border p-3">
          <legend className="px-1 text-sm font-medium">Charges to be confirmed</legend>
          <Hint>
            Quoted without an amount. Type what each costs the customer, or leave it blank: it is
            not charged until someone adds it to the order's charges.
          </Hint>
          <div className="grid gap-3 sm:grid-cols-2">
            {preview.unconfirmedCharges.map((c) => (
              <Labelled key={c.key} tight id={`${id}-charge-${c.key}`} label={<>{c.label} ($)</>}>
                <PriceInput
                  twin={foreignTwin(currency)}
                  decimals={2}
                  id={`${id}-charge-${c.key}`}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="Not charged yet"
                  value={confirmed[c.key] ?? ""}
                  onChange={(e) => {
                    const { value } = e.target;
                    setConfirmed((now) => ({ ...now, [c.key]: value }));
                  }}
                />
              </Labelled>
            ))}
          </div>
        </fieldset>
      )}
      {unrouted.length > 0 && (
        <StepMachines
          steps={unrouted}
          picked={machinePicked}
          onPick={(step, code) => setMachine((now) => ({ ...now, [step]: code }))}
        />
      )}

      <div className="grid gap-4 border-t pt-4">
        <div className="flex items-start justify-between gap-4">
          <div className="grid min-w-0 gap-1 text-sm">
            <p className="text-muted-foreground">
              <span className="text-foreground font-medium">From the quote:</span> {fromQuote}.
            </p>
            {making && pieces.length === 0 && board !== null && !asked.board && (
              <p className="text-muted-foreground" data-testid="convert-board">
                <span className="text-foreground font-medium">Board:</span>{" "}
                {board.kind === "stock"
                  ? "cut from sheets in stock"
                  : `bought from ${board.supplierName ?? board.supplierCode ?? "its supplier"}`}
                {boardPriced ? `; the quote was priced on ${boardPriced.supplier}` : ""}.
              </p>
            )}
            {making &&
              !asked.pieces &&
              pieceBoards.map((x) =>
                x.board === null ? null : (
                  <p key={x.piece.key} className="text-muted-foreground">
                    <span className="text-foreground font-medium">{x.piece.label}:</span>{" "}
                    {boardText(x.board)}
                    {x.priced ? `; priced on ${x.priced.supplier}` : ""}.
                  </p>
                ),
              )}
          </div>
          <Button
            size="sm"
            variant="outline"
            aria-expanded={changing}
            onClick={() => setChanging(!changing)}
          >
            {changing ? "Hide" : "Change"}
          </Button>
        </div>
        {changing && (
          <div className="grid gap-5">
            <fieldset className="grid min-w-0 gap-2">
              <legend className="mb-2 text-sm font-medium">
                Price breaks for the item{" "}
                <span className="text-muted-foreground font-normal">
                  ({chosen.size} of {breaks.length}
                  {breaks.length > MAX_SPEC_BREAKS ? `, at most ${MAX_SPEC_BREAKS}` : ""})
                </span>
              </legend>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {breaks.map((b) => {
                  const on = chosen.has(b.seq);
                  return (
                    <label
                      key={b.seq}
                      htmlFor={`${id}-break-${b.seq}`}
                      className="hover:bg-accent/50 flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm"
                    >
                      <Checkbox
                        id={`${id}-break-${b.seq}`}
                        checked={on}
                        disabled={!on && atMax}
                        onCheckedChange={(v) => toggle(b.seq, v === true)}
                      />
                      <span className="tabular-nums">
                        <span className="font-medium">{formatInteger(b.quantity)}</span>
                        <span className="text-muted-foreground">
                          {" "}
                          @ {shownPrice(priced(b.unitPrice))}
                        </span>
                      </span>
                      <span className="text-muted-foreground ml-auto text-xs tabular-nums">
                        {total(
                          withIncrease && b.unitPrice !== null
                            ? (priced(b.unitPrice) ?? 0) * b.quantity
                            : b.total,
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
            <div className="grid gap-3 sm:grid-cols-2">
              {!askSupply && supplyField}
              {!asked.board && boardField}
              {!asked.inner && innerField}
              {preview !== null && (
                <Labelled tight id={`${id}-style`} label="Style">
                  <StylePicker
                    id={`${id}-style`}
                    styles={styles}
                    value={styleId}
                    quoted={stylePicked === undefined ? quotedStyle : null}
                    quoteStyle={preview.style}
                    onChange={setStyle}
                  />
                  {stylePicked === undefined && quotedStyle !== null && quotedStyle.id === null && (
                    <Hint>
                      From the quote. RL One doesn't have it in {quotedStyle.fluteCode} yet:
                      converting adds it to Styles.
                    </Hint>
                  )}
                </Labelled>
              )}
              {making && preview !== null && (
                <Labelled tight id={`${id}-pallet`} label="Pallet quantity">
                  <Input
                    id={`${id}-pallet`}
                    reads="quantity"
                    inputMode="numeric"
                    placeholder="Per pallet"
                    value={pallet}
                    aria-invalid={!palletOk || undefined}
                    onChange={(e) => setPallet(e.target.value)}
                  />
                  {!palletOk && (
                    <p className="text-destructive text-xs">{quantityProblem(pallet)}.</p>
                  )}
                  {quote.copy.palletPrice !== null && (
                    <Hint>
                      The item takes the quote's price per pallet:{" "}
                      {itemPalletPriceText(quote.copy.palletPrice, currency)}.
                    </Hint>
                  )}
                </Labelled>
              )}
              {!asked.palletType && palletTypeField}
              {making && preview?.dieCut && (
                <Labelled tight id={`${id}-die`} label="Die number">
                  <Input
                    id={`${id}-die`}
                    placeholder="New die"
                    value={dieRef}
                    onChange={(e) => setDie(e.target.value)}
                  />
                </Labelled>
              )}
              {preview !== null && preview.colours > 0 && making && (
                <Hint className="sm:col-span-2">
                  {printNote(preview.colours, preview.inkNames)}
                </Hint>
              )}
              {making && preview !== null && (
                <fieldset className="grid gap-2 sm:col-span-2">
                  <legend className="mb-1.5 text-sm font-medium">Tooling to order</legend>
                  {(preview.dieCut || newDie || preview.chargedTooling.die) && (
                    <TickBox checked={newDie} onChange={setNewDie} label="New die" />
                  )}
                  <TickBox checked={newPlates} onChange={setNewPlates} label="New print plates" />
                </fieldset>
              )}
            </div>
            {!asked.pieces && piecesField}
            {!askAddress && addressField}
            {canOrder && (
              <TickBox
                checked={withOrder}
                disabled={onStop}
                onChange={setWithOrder}
                labelClassName="cursor-pointer font-medium"
                className="gap-3"
                label="Also raise a sales order"
              />
            )}
            {withOrder && making && (
              <TickBox
                checked={boardDecision}
                onChange={setBoardDecision}
                label="Send for a board decision: stock sheets or an order, and from which supplier"
              />
            )}
          </div>
        )}
      </div>

      <Refusal id={`${id}-refusal`} message={convert.error} />
      {problem !== null && (
        <Callout as="div" tone="critical" id={`${id}-problem`} role="alert">
          {problem}
        </Callout>
      )}
      <DialogButtons onCancel={onClose} locked={convert.busy}>
        <Button
          type="submit"
          // What the quote leaves open is known once it is read.
          disabled={convert.busy || problem !== null || AsyncResult.isInitial(previewResult)}
          aria-describedby={`${id}-${problem !== null ? "problem" : "refusal"}`}
        >
          {convert.busy
            ? "Converting…"
            : addTo !== null
              ? `Add to order ${addTo.orderNo}`
              : withOrder
                ? "Create order"
                : "Create item"}
        </Button>
      </DialogButtons>
    </form>
  );
}

/**
 * The order the item goes on: a new one, or an open one of the customer's, so several quotes won
 * on one PO are one order. Searched on the server, as a customer can have hundreds open.
 */
function OrderPicker({
  id,
  customerCode,
  value,
  onChange,
}: {
  readonly id: string;
  readonly customerCode: string;
  readonly value: SalesOrderSummary | null;
  readonly onChange: (order: SalesOrderSummary | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const search = useSettled(typed.trim());
  const pick = (order: SalesOrderSummary | null) => {
    if (order?.orderNo !== value?.orderNo) onChange(order);
    setOpen(false);
  };
  return (
    <Labelled tight id={id} label="Order" className="content-start">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            variant="outline"
            role="combobox"
            aria-expanded={open}
            className="w-full justify-between font-normal"
          >
            <span className="truncate">
              {value === null ? "A new order" : `Add to order ${orderText(value)}`}
            </span>
            <ChevronsUpDownIcon className="text-muted-foreground size-4 shrink-0" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-72 p-0">
          <Command shouldFilter={false} picked={value === null ? undefined : String(value.orderNo)}>
            <CommandInput placeholder="Order number or PO" value={typed} onValueChange={setTyped} />
            <CommandList>
              {/* First in the list, so Enter would pick it over the order searched for. */}
              {typed.trim() === "" && (
                <CommandGroup>
                  <CommandItem value="new" onSelect={() => pick(null)}>
                    <CheckIcon className={cn("size-4", value !== null && "opacity-0")} />A new order
                  </CommandItem>
                </CommandGroup>
              )}
              {open && (
                <OpenOrders
                  customerCode={customerCode}
                  search={search}
                  settled={search === typed.trim()}
                  value={value}
                  onPick={pick}
                />
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {value !== null && (
        <Hint>It goes on as another line, and ships to order {value.orderNo}'s address.</Hint>
      )}
    </Labelled>
  );
}

const orderText = (order: SalesOrderSummary) =>
  `${order.orderNo}${order.customerPo === "" ? "" : ` · PO ${order.customerPo}`}`;

function OpenOrders({
  customerCode,
  search,
  settled,
  value,
  onPick,
}: {
  readonly customerCode: string;
  readonly search: string;
  /** Whether `search` has caught up with what is typed. */
  readonly settled: boolean;
  readonly value: SalesOrderSummary | null;
  readonly onPick: (order: SalesOrderSummary) => void;
}) {
  const result = useAtomValue(
    orderBookFirstPage({
      customerCode: customerCode as CustomerCode,
      status: "open",
      ...(search === "" ? {} : { search }),
    }),
  );
  // Until the list is of what is typed, Enter must not pick from the one before it.
  const orders =
    settled && AsyncResult.isSuccess(result)
      ? (result.value as { readonly rows: ReadonlyArray<SalesOrderSummary> }).rows
      : null;
  if (orders === null || orders.length === 0) {
    return (
      <p className="text-muted-foreground px-3 py-2 text-sm">
        {orders !== null
          ? search === ""
            ? "The customer has no open orders."
            : "No open order matches."
          : AsyncResult.isFailure(result)
            ? "Couldn't load the open orders."
            : "Loading…"}
      </p>
    );
  }
  return (
    <CommandGroup heading="Add to an open order">
      {orders.map((order) => (
        <CommandItem
          key={order.orderNo}
          value={String(order.orderNo)}
          onSelect={() => onPick(order)}
        >
          <CheckIcon className={cn("size-4", value?.orderNo !== order.orderNo && "opacity-0")} />
          <span className="min-w-0 flex-1 truncate">{orderText(order)}</span>
          <span className="text-muted-foreground text-xs">
            {formatDate(order.orderDate)} · {order.lineCount}{" "}
            {order.lineCount === 1 ? "line" : "lines"}
          </span>
        </CommandItem>
      ))}
    </CommandGroup>
  );
}

/** Converting without an order leaves a pending spec: say who picks it up (1.3). */
function WaitsForApproval({ pieces }: { readonly pieces: number }) {
  const { can } = useAccess();
  return (
    <p className="text-muted-foreground text-sm">
      The item starts pending.{" "}
      {can("quotes.approve")
        ? "You can approve it: open it when it is made and press Approve."
        : `${whoCan("quotes.approve")} approves it on the item page.`}{" "}
      {can("orders.edit")
        ? "Then the order can be entered from the item."
        : `Then ${whoCan("orders.edit")} enters the order.`}
      {pieces > 0 ? " Approve its piece items too: a kit orders only approved components." : ""}
    </p>
  );
}
