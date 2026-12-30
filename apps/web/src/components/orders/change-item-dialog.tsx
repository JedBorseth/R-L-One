import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  isItemNo,
  itemNumber,
  type OrderLineItemChanged,
  type OrderLineItemChangePreview,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PrinterIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { usePriceUnits } from "@/hooks/use-price-units";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { each as formatEach } from "@/lib/format";
import { palletPriceText } from "@/lib/pallet-charge";
import { cn } from "@/lib/utils";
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

/**
 * Put an open line on another item (`changeOrderLineItem`): the corrected version of its item
 * (when the fix was made as a new version) or another of the customer's items.
 * Its job follows while nothing has been done on it, so the job sheet prints the new design.
 * Before the change it shows what would happen (`previewOrderLineItemChange`): a refusal, what to
 * check, and the line's price and cost beside the new item's, with "Use new price".
 */
export function ChangeItemDialog({
  line,
  versionNo,
  open,
  onOpenChange,
}: {
  readonly line: ChangeableLine;
  /** The version to propose; the item's latest when left out. */
  readonly versionNo?: number;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {open && (
          <ChangeItem line={line} versionNo={versionNo} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

const statusLabel = (status: string) =>
  `${status.charAt(0).toUpperCase()}${status.slice(1).replace("_", " ")}`;

function ChangeItem({
  line,
  versionNo,
  onDone,
}: {
  readonly line: ChangeableLine;
  readonly versionNo: number | undefined;
  readonly onDone: () => void;
}) {
  const id = useId();
  const change = useAtomSet(changeOrderLineItemAtom, { mode: "promiseExit" });
  const [itemText, setItemText] = useState(line.specNo ?? "");
  const itemNo = itemText.trim().toUpperCase();
  const [chosenVersion, setChosenVersion] = useState<number | null>(versionNo ?? null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<OrderLineItemChanged | null>(null);

  if (done) return <Changed line={line} changed={done} onDone={onDone} />;

  const save = async (versionNo: number | undefined, useNewPrice: boolean) => {
    setPending(true);
    setError(null);
    const exit = await change({
      payload: {
        lineId: line.id,
        specNo: itemNo,
        ...(versionNo === undefined ? {} : { versionNo }),
        ...(useNewPrice ? { useNewPrice } : {}),
      },
      reactivityKeys: [salesOrdersKey, productionKey, specsKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Line ${line.lineNo} is now for ${exit.value.line.partNo}`);
      setDone(exit.value);
    } else {
      setError(describeExit(exit) ?? "The server did not answer.");
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Change line {line.lineNo}'s item</DialogTitle>
        <DialogDescription>
          Line {line.lineNo} is for <Code>{line.partNo}</Code>. Put it on the corrected version of
          the item, or on another of the customer's items. The quantity and dates stay, and the
          price stays unless you choose the new one. Its job moves with it if nothing has been
          booked on it yet.
        </DialogDescription>
      </DialogHeader>
      <form
        noValidate
        className="grid gap-5"
        onSubmit={(e) => {
          e.preventDefault();
        }}
      >
        <div className="grid gap-2">
          <Label htmlFor={`${id}-item`}>Item</Label>
          <Input
            id={`${id}-item`}
            value={itemText}
            autoComplete="off"
            className="w-40 uppercase"
            onChange={(e) => {
              setItemText(e.target.value);
              setChosenVersion(null);
              setError(null);
            }}
          />
        </div>
        {isItemNo(itemNo) ? (
          <VersionPicker
            id={`${id}-version`}
            itemNo={itemNo}
            line={line}
            chosen={chosenVersion}
            onChoose={(v) => {
              setChosenVersion(v);
              setError(null);
            }}
            pending={pending}
            error={error}
            onCancel={onDone}
            onSave={save}
          />
        ) : (
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onDone}>
              Keep item
            </Button>
            <Button type="button" disabled>
              Change item
            </Button>
          </DialogFooter>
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
  pending,
  error,
  onCancel,
  onSave,
}: {
  readonly id: string;
  readonly itemNo: string;
  readonly line: ChangeableLine;
  readonly chosen: number | null;
  readonly onChoose: (versionNo: number) => void;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onCancel: () => void;
  readonly onSave: (versionNo: number | undefined, useNewPrice: boolean) => void;
}) {
  const spec = useAtomValue(specQuery(itemNo));
  const detail = AsyncResult.isSuccess(spec) ? spec.value : null;
  const versions = detail ? [...detail.versions].sort((a, b) => b.versionNo - a.versionNo) : [];
  const versionNo = chosen ?? detail?.latestVersion ?? null;
  const same = itemNo === line.specNo && versionNo === line.versionNo;
  const notFound = AsyncResult.isFailure(spec);
  const [useNewPrice, setUseNewPrice] = useState(false);
  const previewing = detail !== null && versionNo !== null && !same;
  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor={id}>Version</Label>
        {detail === null ? (
          <p className="text-muted-foreground text-sm">
            {notFound ? `No item ${itemNo}.` : "Loading versions…"}
          </p>
        ) : (
          <Select
            value={versionNo === null ? "" : String(versionNo)}
            onValueChange={(value) => onChoose(Number(value))}
          >
            <SelectTrigger id={id} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {versions.map((v) => (
                <SelectItem key={v.versionNo} value={String(v.versionNo)}>
                  {itemNumber(itemNo, v.versionNo)} · {statusLabel(v.status)}
                  {itemNo === line.specNo && v.versionNo === line.versionNo ? " · on the line" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {same && (
          <p className="text-muted-foreground text-sm">
            The line is already for this version. If the design needs changing, raise a new version
            on the item, approve it, then choose it here.
          </p>
        )}
      </div>
      {previewing ? (
        <ChangePreview
          id={id}
          line={line}
          itemNo={itemNo}
          versionNo={versionNo}
          useNewPrice={useNewPrice}
          onUseNewPrice={setUseNewPrice}
        >
          {(preview) => (
            <Footer
              error={error}
              pending={pending}
              onCancel={onCancel}
              disabled={preview === null || preview.refusal !== null}
              onSave={() => onSave(versionNo, useNewPrice && (preview?.priceDiffers ?? false))}
            />
          )}
        </ChangePreview>
      ) : (
        <Footer
          error={error}
          pending={pending}
          onCancel={onCancel}
          disabled
          onSave={() => undefined}
        />
      )}
    </>
  );
}

function Footer({
  error,
  pending,
  disabled,
  onCancel,
  onSave,
}: {
  readonly error: string | null;
  readonly pending: boolean;
  readonly disabled: boolean;
  readonly onCancel: () => void;
  readonly onSave: () => void;
}) {
  return (
    <>
      {error && (
        <p role="alert" className="bg-critical-soft text-critical-ink rounded-lg px-4 py-3 text-sm">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          Keep item
        </Button>
        <Button type="submit" disabled={pending || disabled} onClick={onSave}>
          {pending ? "Changing…" : "Change item"}
        </Button>
      </DialogFooter>
    </>
  );
}

/** What the change would do, worked out by the server and rolled back. */
function ChangePreview({
  id,
  line,
  itemNo,
  versionNo,
  useNewPrice,
  onUseNewPrice,
  children,
}: {
  readonly id: string;
  readonly line: ChangeableLine;
  readonly itemNo: string;
  readonly versionNo: number;
  readonly useNewPrice: boolean;
  readonly onUseNewPrice: (use: boolean) => void;
  readonly children: (preview: OrderLineItemChangePreview | null) => ReactNode;
}) {
  const result = useAtomValue(orderLineItemChangePreviewQuery(line.id, itemNo, versionNo));
  const { can } = useAccess();
  const { unitPrice } = usePriceUnits();
  const preview = AsyncResult.isSuccess(result) ? result.value : null;
  if (preview === null) {
    return (
      <>
        {AsyncResult.isFailure(result) ? (
          <p className="text-muted-foreground text-sm">Couldn't work out what the change does.</p>
        ) : (
          <Skeleton className="h-16" />
        )}
        {children(null)}
      </>
    );
  }
  const mayChangePrice = can("prices.edit");
  return (
    <>
      {preview.refusal !== null ? (
        <p
          role="alert"
          data-testid="change-item-refusal"
          className="bg-warning-soft text-warning-ink rounded-lg px-4 py-3 text-sm"
        >
          {preview.fromPartNo} can't be changed to {preview.toPartNo}: {preview.refusal}.
        </p>
      ) : (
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
                {preview.price !== null && (
                  <tr>
                    <td>Price</td>
                    <td className="text-right">
                      {unitPrice(preview.price, preview.priceUnitCode, line)}
                    </td>
                    <td className="text-right">
                      {preview.newPrice === null
                        ? "—"
                        : unitPrice(preview.newPrice, preview.priceUnitCode, line)}
                    </td>
                  </tr>
                )}
                {(preview.palletPrice !== null || preview.newPalletPrice !== null) && (
                  <tr>
                    <td>Pallets</td>
                    <td className="text-right">{palletPriceText(preview.palletPrice, line)}</td>
                    <td className="text-right">{palletPriceText(preview.newPalletPrice, line)}</td>
                  </tr>
                )}
                {preview.costPrice !== null && (
                  <tr>
                    <td>Cost each</td>
                    <td className="text-right">{formatEach(preview.costPrice)}</td>
                    <td className="text-right">{formatEach(preview.newCostPrice)}</td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
          {preview.newPriceNote && preview.price !== null && (
            <p className="text-muted-foreground text-xs">New price: {preview.newPriceNote}</p>
          )}
          {preview.priceDiffers ? (
            <div className="grid gap-1.5">
              <div className="flex items-center gap-2.5">
                <Checkbox
                  id={`${id}-new-price`}
                  checked={useNewPrice}
                  onCheckedChange={(checked) => onUseNewPrice(checked === true)}
                />
                <Label htmlFor={`${id}-new-price`} className="font-normal">
                  Use new price
                </Label>
              </div>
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
              <ul className="bg-muted/40 grid list-disc gap-1 rounded-lg border py-3 pr-4 pl-8">
                {preview.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      {children(preview)}
    </>
  );
}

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
      <DialogHeader>
        <DialogTitle>
          Line {line.lineNo} is now for {changed.line.partNo}
        </DialogTitle>
        <DialogDescription>
          {changed.jobFollowed
            ? "Its job moved with it."
            : "It has no open job to move; documents raised from now on show the new item."}
          {changed.price === "changed" && " It is on the new item's price."}
          {changed.price === "awaiting_approval" &&
            " It keeps its price until someone who can change prices approves the new one."}
        </DialogDescription>
      </DialogHeader>
      {changed.notes.length > 0 && (
        <ul className="bg-muted/40 grid list-disc gap-1 rounded-lg border py-3 pr-4 pl-8 text-sm">
          {changed.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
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
