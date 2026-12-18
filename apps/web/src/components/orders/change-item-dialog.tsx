import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  isItemNo,
  itemNumber,
  type OrderLineItemChanged,
  type SalesOrderLine,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PrinterIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { changeOrderLineItemAtom, salesOrdersKey } from "@/rpc/orders";
import { productionKey } from "@/rpc/production";
import { specQuery, specsKey } from "@/rpc/specs";

/**
 * Put an open line on another item (`changeOrderLineItem`): the corrected version of its item
 * (an ordered version is frozen, so a fix is a new version) or another of the customer's items.
 * Its job follows while nothing has been done on it, so the job sheet prints the new design;
 * what to check after (a sheet to reprint, steps replaced, board on order) is listed.
 */
export function ChangeItemDialog({
  line,
  open,
  onOpenChange,
}: {
  readonly line: SalesOrderLine;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open && <ChangeItem line={line} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

const statusLabel = (status: string) =>
  `${status.charAt(0).toUpperCase()}${status.slice(1).replace("_", " ")}`;

function ChangeItem({
  line,
  onDone,
}: {
  readonly line: SalesOrderLine;
  readonly onDone: () => void;
}) {
  const id = useId();
  const change = useAtomSet(changeOrderLineItemAtom, { mode: "promiseExit" });
  const [itemText, setItemText] = useState(line.specNo ?? "");
  const itemNo = itemText.trim().toUpperCase();
  const [chosenVersion, setChosenVersion] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<OrderLineItemChanged | null>(null);

  if (done) return <Changed line={line} changed={done} onDone={onDone} />;

  const save = async (versionNo: number | undefined) => {
    setPending(true);
    setError(null);
    const exit = await change({
      payload: {
        lineId: line.id,
        specNo: itemNo,
        ...(versionNo === undefined ? {} : { versionNo }),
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
          the item, or on another of the customer's items. The quantity, price and dates stay. Its
          job moves with it if nothing has been booked on it yet.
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
            onChoose={setChosenVersion}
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
  readonly line: SalesOrderLine;
  readonly chosen: number | null;
  readonly onChoose: (versionNo: number) => void;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onCancel: () => void;
  readonly onSave: (versionNo: number | undefined) => void;
}) {
  const spec = useAtomValue(specQuery(itemNo));
  const detail = AsyncResult.isSuccess(spec) ? spec.value : null;
  const versions = detail ? [...detail.versions].sort((a, b) => b.versionNo - a.versionNo) : [];
  const versionNo = chosen ?? detail?.latestVersion ?? null;
  const same = itemNo === line.specNo && versionNo === line.versionNo;
  const notFound = AsyncResult.isFailure(spec);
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
      {error && (
        <p role="alert" className="bg-critical-soft text-critical-ink rounded-lg px-4 py-3 text-sm">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          Keep item
        </Button>
        <Button
          type="submit"
          disabled={pending || detail === null || versionNo === null || same}
          onClick={() => onSave(versionNo ?? undefined)}
        >
          {pending ? "Changing…" : "Change item"}
        </Button>
      </DialogFooter>
    </>
  );
}

function Changed({
  line,
  changed,
  onDone,
}: {
  readonly line: SalesOrderLine;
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
