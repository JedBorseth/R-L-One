import { useAtomValue } from "@effect/atom-react";
import {
  isItemNo,
  itemNumber,
  type OrderLineItemChanged,
  type OrderLineItemChangePreview,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PrinterIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { Choice } from "@/components/choice";
import { condensedTable } from "@/components/data-table/condensed";
import { DialogButtons, DialogHead, dialogWhen } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { TickBox } from "@/components/tick-box";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { usePriceUnits } from "@/hooks/use-price-units";
import { useAccess } from "@/lib/access";
import { each as formatEach, label } from "@/lib/format";
import { given } from "@/lib/given";
import { palletPriceText } from "@/lib/pallet-charge";
import { type Save, useSave } from "@/lib/use-save";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { orderLineItemChangePreviewQuery } from "@/rpc/item-versions";
import { changeOrderLineItemAtom, salesOrdersKey } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";
import { specQuery, specsKey } from "@/rpc/specs";

/** What the dialog needs of a line: an order line, or a line on an older version's notice. */
export interface ChangeableLine {
  readonly id: number;
  readonly lineNo: number;
  readonly partNo: string;
  readonly specNo: string | null;
  readonly versionNo: number | null;
  /** The order's, which the line's prices are in, at its rate. */
  readonly currencyCode: string;
  readonly exchangeRate: number | null;
}

function ChangeItem({
  line,
  versionNo,
  onDone,
}: {
  readonly line: ChangeableLine;
  /** The version to propose; the item's latest when left out. */
  readonly versionNo?: number;
  readonly onDone: () => void;
}) {
  const id = useId();
  const change = useSave(changeOrderLineItemAtom, [salesOrdersKey, productionKey, specsKey]);
  const [itemText, setItemText] = useState(line.specNo ?? "");
  const itemNo = itemText.trim().toUpperCase();
  const [chosenVersion, setChosenVersion] = useState<number | null>(versionNo ?? null);
  const [done, setDone] = useState<OrderLineItemChanged | null>(null);

  if (done) return <Changed line={line} changed={done} onDone={onDone} />;

  const save = async (versionNo: number | undefined, useNewPrice: boolean) => {
    const exit = await change.run({
      lineId: line.id,
      specNo: itemNo,
      ...given({ versionNo }),
      ...(useNewPrice ? { useNewPrice } : {}),
    });
    if (!exit) return;
    toast.success(`Line ${line.lineNo} is now for ${exit.value.line.partNo}`);
    setDone(exit.value);
  };

  return (
    <>
      <DialogHead title={<>Change line {line.lineNo}'s item</>}>
        Line {line.lineNo} is for <Code>{line.partNo}</Code>. Put it on the corrected version of the
        item, or on another of the customer's items. The quantity and dates stay, and the price
        stays unless you choose the new one. Its job moves with it if nothing has been booked on it
        yet.
      </DialogHead>
      <form noValidate className="grid gap-5" onSubmit={(e) => e.preventDefault()}>
        <Labelled id={`${id}-item`} label="Item">
          <Input
            id={`${id}-item`}
            value={itemText}
            autoComplete="off"
            className="w-40 uppercase"
            onChange={(e) => {
              setItemText(e.target.value);
              setChosenVersion(null);
              change.refuse(null);
            }}
          />
        </Labelled>
        {isItemNo(itemNo) ? (
          <VersionPicker
            id={`${id}-version`}
            itemNo={itemNo}
            line={line}
            chosen={chosenVersion}
            onChoose={(v) => {
              setChosenVersion(v);
              change.refuse(null);
            }}
            state={change}
            onCancel={onDone}
            onSave={save}
          />
        ) : (
          <DialogButtons onCancel={onDone} cancel="Keep item">
            <Button disabled>Change item</Button>
          </DialogButtons>
        )}
      </form>
    </>
  );
}

function VersionPicker({
  id,
  itemNo,
  line,
  chosen,
  onChoose,
  state,
  onCancel,
  onSave,
}: {
  readonly id: string;
  readonly itemNo: string;
  readonly line: ChangeableLine;
  readonly chosen: number | null;
  readonly onChoose: (versionNo: number) => void;
  readonly state: Pick<Save<never, unknown>, "busy" | "error">;
  readonly onCancel: () => void;
  readonly onSave: (versionNo: number | undefined, useNewPrice: boolean) => void;
}) {
  const spec = useAtomValue(specQuery(itemNo));
  const detail = AsyncResult.isSuccess(spec) ? spec.value : null;
  const versions = detail ? [...detail.versions].sort((a, b) => b.versionNo - a.versionNo) : [];
  const versionNo = chosen ?? detail?.latestVersion ?? null;
  const same = itemNo === line.specNo && versionNo === line.versionNo;
  const [useNewPrice, setUseNewPrice] = useState(false);
  const previewing = detail !== null && versionNo !== null && !same;
  const result = useAtomValue(
    queryIf(previewing, () => orderLineItemChangePreviewQuery(line.id, itemNo, versionNo!)),
  );
  const preview = AsyncResult.isSuccess(result) ? result.value : null;
  return (
    <>
      <Labelled id={id} label="Version">
        {detail === null ? (
          <p className="text-muted-foreground text-sm">
            {AsyncResult.isFailure(spec) ? `No item ${itemNo}.` : "Loading versions…"}
          </p>
        ) : (
          <Choice
            value={versionNo === null ? "" : String(versionNo)}
            onChange={(value) => onChoose(Number(value))}
            options={versions.map((v) => [
              String(v.versionNo),
              <>
                {itemNumber(itemNo, v.versionNo)} · {label(v.status)}
                {itemNo === line.specNo && v.versionNo === line.versionNo ? " · on the line" : ""}
              </>,
            ])}
            id={id}
            className="w-full"
          />
        )}
        {same && (
          <p className="text-muted-foreground text-sm">
            The line is already for this version. If the design needs changing, raise a new version
            on the item, approve it, then choose it here.
          </p>
        )}
      </Labelled>
      {preview !== null ? (
        <ChangePreview
          line={line}
          preview={preview}
          useNewPrice={useNewPrice}
          onUseNewPrice={setUseNewPrice}
        />
      ) : (
        previewing &&
        (AsyncResult.isFailure(result) ? (
          <p className="text-muted-foreground text-sm">Couldn't work out what the change does.</p>
        ) : (
          <Skeleton className="h-16" />
        ))
      )}
      <Refusal message={state.error} />
      <DialogButtons onCancel={onCancel} locked={state.busy} cancel="Keep item">
        <Button
          type="submit"
          disabled={state.busy || preview === null || preview.refusal !== null}
          onClick={() =>
            onSave(versionNo ?? undefined, useNewPrice && (preview?.priceDiffers ?? false))
          }
        >
          {state.busy ? "Changing…" : "Change item"}
        </Button>
      </DialogButtons>
    </>
  );
}

/** What the change would do, worked out by the server and rolled back. */
function ChangePreview({
  line,
  preview,
  useNewPrice,
  onUseNewPrice,
}: {
  readonly line: ChangeableLine;
  readonly preview: OrderLineItemChangePreview;
  readonly useNewPrice: boolean;
  readonly onUseNewPrice: (use: boolean) => void;
}) {
  const mayChangePrice = useAccess().can("prices.edit");
  const { unitPrice } = usePriceUnits();
  if (preview.refusal !== null) {
    return (
      <p
        role="alert"
        data-testid="change-item-refusal"
        className="bg-warning-soft text-warning-ink rounded-lg px-4 py-3 text-sm"
      >
        {preview.fromPartNo} can't be changed to {preview.toPartNo}: {preview.refusal}.
      </p>
    );
  }
  const priced = (price: number | null) =>
    price === null ? "—" : unitPrice(price, preview.priceUnitCode, line);
  const rows = [
    preview.price !== null && ["Price", priced(preview.price), priced(preview.newPrice)],
    (preview.palletPrice !== null || preview.newPalletPrice !== null) && [
      "Pallets",
      palletPriceText(preview.palletPrice, line),
      palletPriceText(preview.newPalletPrice, line),
    ],
    preview.costPrice !== null && [
      "Cost each",
      formatEach(preview.costPrice),
      formatEach(preview.newCostPrice),
    ],
  ].filter((row) => row !== false);
  return (
    <div className="grid gap-3 text-sm" data-testid="change-item-preview">
      {(preview.price !== null || preview.costPrice !== null) && (
        <table className={cn("w-full text-sm", condensedTable)}>
          <thead className="text-muted-foreground text-xs">
            <tr>
              <th className="text-left font-normal" />
              <th className="text-right font-normal">Line now ({preview.fromPartNo})</th>
              <th className="text-right font-normal">{preview.toPartNo}</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {rows.map(([what, now, next]) => (
              <tr key={what}>
                <td>{what}</td>
                <td className="text-right">{now}</td>
                <td className="text-right">{next}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {preview.newPriceNote && preview.price !== null && (
        <p className="text-muted-foreground text-xs">New price: {preview.newPriceNote}</p>
      )}
      {preview.priceDiffers ? (
        <div className="grid gap-1.5">
          <TickBox
            className="gap-2.5"
            label="Use new price"
            checked={useNewPrice}
            onChange={onUseNewPrice}
          />
          <p className="text-muted-foreground text-xs">
            {mayChangePrice
              ? "Ticked, the line takes the new item's price, and its price per pallet. Left clear, it keeps its own."
              : "You can't change prices: ticked, the line keeps its price for now and the new one waits for someone who can to approve it."}
          </p>
        </div>
      ) : (
        preview.price !== null &&
        preview.newPrice !== null && (
          <p className="text-muted-foreground text-xs">The new item's price is the same.</p>
        )
      )}
      <p>
        {preview.jobFollows
          ? "Its job moves with it: the job sheet will show the new item's size, scores, drawing, board and route."
          : "No open job moves with it."}
      </p>
      {preview.notes.length > 0 && (
        <div className="grid gap-1">
          <p className="text-muted-foreground text-xs">After the change:</p>
          <Notes notes={preview.notes} />
        </div>
      )}
    </div>
  );
}

const Notes = ({
  notes,
  className,
}: {
  readonly notes: ReadonlyArray<string>;
  readonly className?: string;
}) => (
  <ul
    className={cn("bg-muted/40 grid list-disc gap-1 rounded-lg border py-3 pr-4 pl-8", className)}
  >
    {notes.map((note) => (
      <li key={note}>{note}</li>
    ))}
  </ul>
);

function Changed({
  line,
  changed,
  onDone,
}: {
  readonly line: ChangeableLine;
  readonly changed: OrderLineItemChanged;
  readonly onDone: () => void;
}) {
  const { canCall } = useAccess();
  const woNo = changed.line.worksOrderNo;
  return (
    <>
      <DialogHead
        title={
          <>
            Line {line.lineNo} is now for {changed.line.partNo}
          </>
        }
      >
        {changed.jobFollowed
          ? "Its job moved with it."
          : "It has no open job to move; documents raised from now on show the new item."}
        {changed.price === "changed" && " It is on the new item's price."}
        {changed.price === "awaiting_approval" &&
          " It keeps its price until someone who can change prices approves the new one."}
      </DialogHead>
      {changed.notes.length > 0 && <Notes notes={changed.notes} className="text-sm" />}
      <DialogFooter>
        {changed.jobFollowed && woNo !== null && canCall("markJobSheetPrinted") && (
          <Button variant="outline" asChild>
            <Link to="/production/$woNo/print" params={{ woNo: String(woNo) }}>
              <PrinterIcon />
              Print job sheet
            </Link>
          </Button>
        )}
        <Button onClick={onDone}>Done</Button>
      </DialogFooter>
    </>
  );
}

/**
 * Put an open line on the corrected version of its item, or on another of the customer's items.
 * Its job follows while nothing has been done on it, so the job sheet prints the new design. What
 * the change would do is shown first: a refusal, what to check, and the line's price and cost
 * beside the new item's.
 */
export const ChangeItemDialog = dialogWhen("sm:max-w-lg", ChangeItem);
