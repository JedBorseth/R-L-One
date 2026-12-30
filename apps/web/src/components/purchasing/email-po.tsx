import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type Attachment,
  emailedPurchaseOrdersName,
  MAX_EMAILED_TOGETHER,
  type PurchaseOrder,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { MailIcon, XIcon } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { drawingLabel } from "@/components/app/drawing-badge";
import { DocumentEmailDialog } from "@/components/email/document-email-dialog";
import { useMayEmail } from "@/components/email/email-access";
import { type EmailStep, EmailSteps, emailsByAccount } from "@/components/email/email-steps";
import { signOff } from "@/components/email/sign-off";
import { useMadePdf } from "@/components/pdf/kit/pdf-frame";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { useAccess } from "@/lib/access";
import { attachmentsQuery } from "@/rpc/attachments";
import { documentEmailKeys, emailPurchaseOrdersMutation } from "@/rpc/document-emails";
import { companySettingsAtom } from "@/rpc/invoices";
import { purchaseOrdersToPrintAtom } from "@/rpc/purchasing";
import { makePurchaseOrdersPdf, usePoPdfInputs } from "./pdf/use-po-pdf";
import { MissingDrawings } from "./po-actions";
import { orderPoRef } from "./po-wording";
import { filesToSend } from "./tooling-po";

/**
 * Email POs to their suppliers, from a PO's page or a print run: one email for each supplier,
 * with theirs. Once it has gone each send is recorded and the POs lock.
 */
export function EmailPosButton({ orders }: { readonly orders: ReadonlyArray<PurchaseOrder> }) {
  const mayEmail = useMayEmail("purchase_order");
  const [open, setOpen] = useState(false);
  const going = orders.filter((o) => o.status !== "cancelled");
  if (!mayEmail || going.length === 0) return null;
  const suppliers = new Set(going.map((o) => o.supplierCode)).size;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <MailIcon />
        {suppliers === 1 ? "Email supplier" : "Email suppliers"}
      </Button>
      {open && <EmailPoBatch orders={going} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Each supplier's email in turn, looked over and sent or skipped. */
function EmailPoBatch({
  orders,
  onClose,
}: {
  readonly orders: ReadonlyArray<PurchaseOrder>;
  readonly onClose: (finished: boolean) => void;
}) {
  return (
    <EmailSteps
      items={emailsByAccount(orders, (o) => o.supplierCode, MAX_EMAILED_TOGETHER)}
      onClose={onClose}
    >
      {(group, step, stop) => <EmailPos key={step.at} orders={group} step={step} onClose={stop} />}
    </EmailSteps>
  );
}

/** The most POs one pick loads (`listPurchaseOrdersToPrint`). */
export const MAX_PICKED_POS = 100;

/** The floating bar over the PO list once some are ticked: email them to their suppliers. */
export function PoBatchBar({
  poNos,
  onClear,
}: {
  readonly poNos: ReadonlyArray<number>;
  readonly onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  if (poNos.length === 0) return null;
  return (
    <>
      <div
        role="toolbar"
        aria-label="Selected purchase orders"
        className="bg-popover text-popover-foreground shadow-lg ring-border animate-in fade-in-0 slide-in-from-bottom-2 fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-xl p-1.5 pl-3 ring-1 md:left-[calc(50%+var(--sidebar-width,0px)/2)]"
      >
        <span className="text-sm font-medium tabular whitespace-nowrap">
          {poNos.length} selected
        </span>
        <Separator orientation="vertical" className="mx-2 h-5" />
        <Button
          size="sm"
          variant="ghost"
          disabled={poNos.length > MAX_PICKED_POS}
          onClick={() => setOpen(true)}
        >
          <MailIcon />
          {poNos.length > MAX_PICKED_POS
            ? `Email at most ${MAX_PICKED_POS} at once`
            : "Email suppliers"}
        </Button>
        <Separator orientation="vertical" className="mx-1 h-5" />
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          onClick={onClear}
          aria-label="Clear selection"
        >
          <XIcon />
        </Button>
      </div>
      {open && (
        <EmailPickedPos
          poNos={poNos}
          onClose={(finished) => {
            setOpen(false);
            if (finished) onClear();
          }}
        />
      )}
    </>
  );
}

/** The POs picked in the list, loaded with their lines, then emailed supplier by supplier. */
function EmailPickedPos({
  poNos,
  onClose,
}: {
  readonly poNos: ReadonlyArray<number>;
  readonly onClose: (finished: boolean) => void;
}) {
  const result = useAtomValue(purchaseOrdersToPrintAtom({ poNos }));
  const orders = AsyncResult.isSuccess(result) ? result.value : null;
  if (orders !== null && orders.length > 0) {
    return <EmailPoBatch orders={orders} onClose={onClose} />;
  }
  return (
    <Dialog open onOpenChange={(next) => !next && onClose(false)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Email suppliers</DialogTitle>
          <DialogDescription>
            {orders !== null
              ? "None of these can be emailed: they have been cancelled."
              : AsyncResult.isFailure(result)
                ? "The purchase orders couldn't be loaded. Close this and try again."
                : "Loading the purchase orders…"}
          </DialogDescription>
        </DialogHeader>
      </DialogContent>
    </Dialog>
  );
}

/** One email of a supplier's POs, in one PDF, with the files ticked. */
function EmailPos({
  orders,
  step,
  onClose,
}: {
  readonly orders: ReadonlyArray<PurchaseOrder>;
  readonly step: EmailStep;
  readonly onClose: () => void;
}) {
  const noteId = useId();
  const { user } = useAccess();
  const send = useAtomSet(emailPurchaseOrdersMutation, { mode: "promiseExit" });
  const company = AsyncResult.getOrElse(useAtomValue(companySettingsAtom), () => null);
  const pdf = useMadePdf(usePoPdfInputs(orders), makePurchaseOrdersPdf);
  const filesAtom = useMemo(
    () =>
      Atom.readable((get) =>
        orders.flatMap((order) =>
          filesToSend(
            AsyncResult.getOrElse(
              get(attachmentsQuery("purchaseOrder", String(order.poNo))),
              (): ReadonlyArray<Attachment> => [],
            ),
          ).map((file) => ({ file, order })),
        ),
      ),
    [orders],
  );
  const files = useAtomValue(filesAtom);
  // A tooling PO is made from its drawings, so they go unless unticked; any other PO's files
  // may be RL's own, so they go only when ticked.
  const [changed, setChanged] = useState<ReadonlyMap<number, boolean>>(new Map());
  const goes = ({ file, order }: (typeof files)[number]) =>
    changed.get(file.id) ?? order.type === "tooling";
  const going = files.filter(goes).map((f) => f.file);
  const [note, setNote] = useState("");
  const numbers = orders.map((o) => o.poNo);
  const several = orders.length > 1;
  const [only] = orders;
  const ref = only && !several ? orderPoRef(only) : "";
  return (
    <DocumentEmailDialog
      open
      onOpenChange={(next) => !next && onClose()}
      title={several ? `Email ${only?.supplierName}` : `Email PO ${only?.poNo}`}
      description={`To ${only?.supplierName}. Look it over: nothing goes until you press Send email. Once it has gone ${several ? "the send is recorded on each PO and they are locked" : "the send is recorded and the PO is locked"}.`}
      document="purchase_order"
      numbers={numbers}
      name={several ? `${orders.length} POs` : `PO ${only?.poNo}`}
      subject={several ? emailedPurchaseOrdersName(numbers) : `Purchase order ${ref}`}
      body={[
        "Hello,",
        "",
        ...(several
          ? [
              `Attached are our ${orders.length} purchase orders, in one PDF:`,
              ...orders.map((o) => `- ${orderPoRef(o)}`),
            ]
          : [`Attached is our purchase order ${ref}.`]),
        ...(going.length > 0 ? [`With it: ${going.map((f) => f.fileName).join(", ")}.`] : []),
        "",
        signOff(user.name, company),
      ].join("\n")}
      pdf={pdf}
      pdfName={emailedPurchaseOrdersName(numbers)}
      files={going}
      step={step}
      options={
        <>
          {orders.map((o) => (
            <MissingDrawings key={o.poNo} order={o} />
          ))}
          {files.length > 0 && (
            <fieldset className="grid gap-1.5">
              <legend className="mb-1.5 text-sm font-medium">Files to send with it</legend>
              {files.map((f) => (
                <div key={f.file.id} className="flex items-center gap-2">
                  <Checkbox
                    id={`${noteId}-${f.file.id}`}
                    checked={goes(f)}
                    onCheckedChange={(checked) =>
                      setChanged(new Map(changed).set(f.file.id, checked === true))
                    }
                  />
                  <Label
                    htmlFor={`${noteId}-${f.file.id}`}
                    className="min-w-0 text-sm font-normal break-all"
                  >
                    {f.file.fileName}
                    {(several || drawingLabel(f.file)) && (
                      <span className="text-muted-foreground text-xs">
                        {[several ? `PO ${f.order.poNo}` : null, drawingLabel(f.file)]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    )}
                  </Label>
                </div>
              ))}
            </fieldset>
          )}
          <div className="grid gap-2">
            <Label htmlFor={noteId}>
              Note <span className="text-muted-foreground font-normal">(optional)</span>
            </Label>
            <Input
              id={noteId}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Kept with the send, not in the email"
              autoComplete="off"
            />
          </div>
        </>
      }
      send={(message) =>
        send({
          payload: {
            ...message,
            poNos: numbers,
            attachmentIds: going.map((f) => f.id),
            ...(note.trim() === "" ? {} : { note: note.trim() }),
          },
          reactivityKeys: documentEmailKeys("purchase_order", numbers),
        })
      }
    />
  );
}
