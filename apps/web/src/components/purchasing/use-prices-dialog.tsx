import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { BoardSpec, Quote, SupplierRequest } from "@rl-one/domain";
import { boardSpecOf } from "@rl-one/domain/quoting";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useId, useState } from "react";
import { toast } from "sonner";
import { AddBoardDialog } from "@/components/quotes/add-board-dialog";
import { NumberInput, SelectInput } from "@/components/quotes/fields";
import { useQuotingContextFor, useQuotingSetup } from "@/components/quotes/use-quoting";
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
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatMoney, formatNumber, price as priceText } from "@/lib/format";
import { boardPlaces, perMsf, pricedBySheet, withBoardAt } from "@/lib/supplier-price";
import { queryIf } from "@/rpc/allowed";
import { quoteKeys, quoteQuery, saveQuoteMutation } from "@/rpc/quotes";
import { supplierAtom } from "@/rpc/suppliers";

/**
 * "Use these prices" on a supplier's reply: takes one of its prices as the board price of a
 * draft quote, or puts it on the board list for everyone (staff who may change the list). The
 * second step is the quote's own "Add a board" form, filled in from the reply.
 */
export function UsePricesDialog({
  request,
  onClose,
}: {
  readonly request: SupplierRequest;
  readonly onClose: () => void;
}) {
  const id = useId();
  const navigate = useNavigate();
  const { canCall } = useAccess();
  const mayQuote = canCall("saveQuote") && canCall("getQuote");
  const mayList = canCall("addBoard");
  const save = useAtomSet(saveQuoteMutation, { mode: "promiseExit" });
  const setup = useQuotingSetup();
  const ctx = useQuotingContextFor(AsyncResult.isSuccess(setup) ? setup.value : undefined);
  const supplier = useAtomValue(supplierAtom(request.supplierCode));
  const priced = request.breaks.filter((b) => b.price !== null);
  const [seq, setSeq] = useState(String(priced[0]?.seq ?? ""));
  const [width, setWidth] = useState<number | null>(null);
  const [length, setLength] = useState<number | null>(null);
  const [typedQuote, setTypedQuote] = useState(request.quoteNo ? String(request.quoteNo) : "");
  const [place, setPlace] = useState("0");
  const [target, setTarget] = useState<"quote" | "list" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const quoteNo = /^\d+$/.test(typedQuote.trim()) ? Number(typedQuote.trim()) : 0;
  const quoteResult = useAtomValue(queryIf(mayQuote && quoteNo > 0, () => quoteQuery(quoteNo)));
  const quote: Quote | undefined = AsyncResult.isSuccess(quoteResult)
    ? (quoteResult.value ?? undefined)
    : undefined;
  const places = quote ? boardPlaces(quote.inputs) : [];
  const chosen = priced.find((b) => String(b.seq) === seq);
  const needsSheet = chosen !== undefined && pricedBySheet(chosen.unitCode);
  const msfPrice =
    chosen === undefined || chosen.price === null
      ? null
      : perMsf(
          { price: chosen.price, unitCode: chosen.unitCode, quantity: chosen.quantity },
          width !== null && length !== null ? { width, length } : null,
        );
  const currency =
    AsyncResult.isSuccess(supplier) && supplier.value.currencyCode === "USD" ? "USD" : "CAD";

  const next = (to: "quote" | "list") => {
    if (msfPrice === null || !(msfPrice > 0)) {
      return setProblem(
        needsSheet
          ? "Type the size of the sheet it is a price for."
          : "That price can't be turned into a price per MSF.",
      );
    }
    if (to === "quote") {
      if (quoteNo === 0) return setProblem("Type the quote's number.");
      if (AsyncResult.isFailure(quoteResult)) return setProblem(`Quote ${quoteNo} was not found.`);
      if (!quote) return setProblem("The quote is still loading. Try again.");
      if (quote.status !== "draft") {
        return setProblem(
          `Quote ${quote.reference} is ${quote.status}: requote it first, then use the price on the new draft.`,
        );
      }
      if (places.length === 0) {
        return setProblem(
          `Quote ${quote.reference} has no board to price. Open it and type the price where it belongs.`,
        );
      }
    }
    setProblem(null);
    setTarget(to);
  };

  const base: BoardSpec =
    (target === "quote" ? places[Number(place)]?.board : undefined) ??
    boardSpecOf({ ect: 32, wall: "SW", flute: "C", liner: "kraft" });
  const board: BoardSpec = {
    ...base,
    custom: {
      perMSF: msfPrice ?? 0,
      ...(currency === "USD" ? { currency } : {}),
      supplierCode: request.supplierCode as NonNullable<BoardSpec["custom"]>["supplierCode"] &
        string,
      supplierName: request.supplierName,
    },
  };

  const putOnQuote = async (used: BoardSpec) => {
    const at = places[Number(place)];
    if (!quote || !at) return;
    const exit = await save({
      payload: {
        quoteNo: quote.quoteNo,
        inputs: withBoardAt(quote.inputs, at.path, used) as Quote["inputs"],
      },
      reactivityKeys: quoteKeys(quote.quoteNo),
    });
    if (Exit.isFailure(exit)) {
      toast.error("Couldn't put the price on the quote", { description: describeExit(exit) });
      return;
    }
    toast.success(`Quote ${quote.reference} now uses the price`);
    onClose();
    void navigate({ to: "/quotes/$quoteNo", params: { quoteNo: String(quote.quoteNo) } });
  };

  if (target !== null) {
    return (
      <AddBoardDialog
        open
        onOpenChange={(open) => !open && setTarget(null)}
        board={board}
        ctx={ctx}
        {...(target === "quote"
          ? { onUse: (used: BoardSpec) => void putOnQuote(used) }
          : {
              listOnly: (added: { readonly bookName: string }) => {
                toast.success(`Added to ${added.bookName}`);
                onClose();
              },
            })}
      />
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Use these prices</DialogTitle>
          <DialogDescription>
            Takes one of {request.supplierName}'s prices as a board price
            {mayList ? ", on a quote or on the board list for everyone" : " on a quote"}. You check
            the board on the next step.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <SelectInput
            label="Price"
            value={seq}
            onChange={setSeq}
            options={priced.map((b) => {
              const item = request.items.find((i) => i.seq === b.itemSeq);
              return {
                value: String(b.seq),
                label: `${request.items.length > 1 && item ? `${item.description}: ` : ""}${priceText(b.price)} / ${b.unitCode} at ${formatNumber(b.quantity)}`,
              };
            })}
          />
          {needsSheet && (
            <div className="grid grid-cols-2 gap-3">
              <NumberInput
                label="Sheet width"
                suffix="in"
                value={width}
                onChange={setWidth}
                allowBlank
                min={0}
              />
              <NumberInput
                label="Sheet length"
                suffix="in"
                value={length}
                onChange={setLength}
                allowBlank
                min={0}
              />
            </div>
          )}
          {msfPrice !== null && (
            <p className="text-sm" aria-live="polite">
              {formatMoney(msfPrice)} {currency} per MSF
            </p>
          )}
          {mayQuote && (
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-quote`}>Quote number</Label>
              <Input
                id={`${id}-quote`}
                inputMode="numeric"
                autoComplete="off"
                value={typedQuote}
                onChange={(e) => {
                  setTypedQuote(e.target.value);
                  setPlace("0");
                }}
              />
              {quote && (
                <p className="text-muted-foreground text-xs">
                  {quote.reference}
                  {quote.customerName ? ` for ${quote.customerName}` : ""}: {quote.description}
                </p>
              )}
            </div>
          )}
          {places.length > 1 && (
            <SelectInput
              label="Which of its boards"
              value={place}
              onChange={setPlace}
              options={places.map((p, i) => ({
                value: String(i),
                label: ctx.board.label(p.board),
              }))}
            />
          )}
          {problem && (
            <p role="alert" className="text-destructive text-sm">
              {problem}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          {mayList && (
            <Button type="button" variant="outline" onClick={() => next("list")}>
              Add to the board list
            </Button>
          )}
          {mayQuote && (
            <Button type="button" onClick={() => next("quote")}>
              Use on the quote
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
