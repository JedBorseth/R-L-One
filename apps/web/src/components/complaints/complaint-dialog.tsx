import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  COMPLAINT_LINK_KINDS,
  COMPLAINT_LINK_LABELS,
  COMPLAINT_TEXT_MAX,
  type Complaint,
  type ComplaintLinkKind,
  type IsoDate,
} from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Loader2Icon } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import type { ComplaintAbout } from "@/components/complaints/complaints";
import { OrderPicker } from "@/components/orders/number-pickers";
import { ErrorNote } from "@/components/purchasing/supplier-returns";
import { CustomerPicker } from "@/components/quotes/quote-header";
import { useSharedEdit } from "@/components/shared-edit";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { todayIso } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import {
  complaintReasonsAtom,
  complaintsKey,
  createComplaintAtom,
  linkComplaintAtom,
  updateComplaintAtom,
} from "@/rpc/complaints";

/** A typed BOL or record number: null when blank, undefined when it isn't one. */
const numberOf = (typed: string): number | null | undefined => {
  if (typed.trim() === "") return null;
  const no = Number(typed);
  return Number.isInteger(no) && no > 0 ? no : undefined;
};

interface Draft {
  readonly customerCode: string | null;
  readonly orderNo: number | null;
  readonly despatchNo: string;
  readonly reasonCode: string;
  readonly raisedOn: string;
  readonly notes: string;
}

const draftOf = (about: ComplaintAbout | undefined, complaint: Complaint | undefined): Draft => ({
  customerCode: complaint?.customerCode ?? about?.customerCode ?? null,
  orderNo: complaint ? complaint.orderNo : (about?.orderNo ?? null),
  despatchNo: String(complaint ? (complaint.despatchNo ?? "") : (about?.despatchNo ?? "")),
  reasonCode: complaint?.reasonCode ?? "",
  raisedOn: complaint?.raisedOn ?? todayIso(),
  notes: complaint?.notes ?? about?.notes ?? "",
});

/** What a change to a complaint sends, its notes trimmed. */
const sentOf = (draft: Draft) => ({
  orderNo: draft.orderNo,
  despatchNo: numberOf(draft.despatchNo) ?? null,
  reasonCode: draft.reasonCode,
  ...(draft.raisedOn ? { raisedOn: draft.raisedOn as IsoDate } : {}),
  notes: draft.notes.trim(),
});

/** Stands for the record while the form raises one: nobody else can have it open. */
const NEW_COMPLAINT = {} as Complaint;

/**
 * Raise a complaint, about the record it is opened from (`about`) or any customer, or change
 * what one says (`complaint`). A new one opens its page, where what was done is linked.
 */
export function ComplaintDialog({
  about,
  complaint,
  open,
  onOpenChange,
}: {
  readonly about?: ComplaintAbout | undefined;
  readonly complaint?: Complaint;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const id = useId();
  const navigate = useNavigate();
  const create = useAtomSet(createComplaintAtom, { mode: "promiseExit" });
  const update = useAtomSet(updateComplaintAtom, { mode: "promiseExit" });
  const reasons = AsyncResult.getOrElse(useAtomValue(complaintReasonsAtom), () => []);
  const [draft, setDraft] = useState(() => draftOf(about, complaint));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setDraft((prev) => ({ ...prev, ...patch }));
  const { can } = useAccess();
  const shared = useSharedEdit<Complaint, Draft>({
    record: complaint ?? NEW_COMPLAINT,
    valuesOf: (record) => draftOf(about, record === NEW_COMPLAINT ? undefined : record),
    values: draft,
    onValues: set,
    fields: {
      customerCode: { name: "Customer", show: (code) => code ?? "" },
      orderNo: { name: "Order", show: (no) => (no === null ? "" : String(no)) },
      despatchNo: { name: "BOL", show: (no) => no },
      reasonCode: {
        name: "Reason",
        show: (code) => reasons.find((r) => r.code === code)?.description || code,
      },
      raisedOn: { name: "Raised on", show: (day) => day },
      notes: { name: "Notes", show: (notes) => notes },
    },
  });
  const sending = () => {
    const { opened, ...changes } = shared.changes(sentOf);
    // Phone numbers in the notes are hidden from some: what they were shown isn't what is kept.
    const { notes: _, ...rest } = opened;
    return { ...changes, opened: can("contacts.view") ? opened : rest };
  };

  // Opened again: from the record as it is now, not as it was typed last time.
  useEffect(() => {
    if (open) setDraft(draftOf(about, complaint));
  }, [open]);

  // A complaint keeps a reason that has been retired since.
  const choices = [
    ...reasons.map((r) => ({ code: r.code, label: r.description || r.code })),
    ...(complaint && !reasons.some((r) => r.code === complaint.reasonCode)
      ? [{ code: complaint.reasonCode, label: complaint.reason }]
      : []),
  ];

  const run = async () => {
    const { customerCode, reasonCode, raisedOn } = draft;
    const { orderNo } = draft;
    const despatchNo = numberOf(draft.despatchNo);
    if (customerCode === null) return setError("Pick the customer.");
    if (despatchNo === undefined) return setError("Enter the BOL number, or leave it blank.");
    if (!reasonCode) return setError("Pick what the complaint is about.");
    if (raisedOn > todayIso()) return setError("The complaint date can't be in the future.");
    setBusy(true);
    setError(null);
    const exit = complaint
      ? await update({
          payload: {
            complaintNo: complaint.complaintNo,
            // Only what was retyped: phone numbers in the notes may be hidden from this person,
            // and sending them back as shown would lose them.
            ...sending(),
          },
          reactivityKeys: [complaintsKey],
        })
      : await create({
          payload: {
            customerCode,
            ...(orderNo === null ? {} : { orderNo }),
            ...(despatchNo === null ? {} : { despatchNo }),
            ...(about?.returnNo ? { returnNo: about.returnNo } : {}),
            reasonCode,
            notes: draft.notes.trim(),
            ...(raisedOn ? { raisedOn: raisedOn as IsoDate } : {}),
          },
          reactivityKeys: [complaintsKey],
        });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      shared.refused();
      return setError(describeExit(exit));
    }
    onOpenChange(false);
    if (complaint) {
      toast.success(`Complaint ${complaint.complaintNo} saved`);
      return;
    }
    toast.success(`Complaint ${exit.value.complaintNo} raised`);
    void navigate({
      to: "/complaints/$complaintNo",
      params: { complaintNo: String(exit.value.complaintNo) },
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        setError(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-lg" dirty={shared.dirty}>
        <DialogHeader>
          <DialogTitle>
            {complaint ? `Edit complaint ${complaint.complaintNo}` : "Raise a complaint"}
          </DialogTitle>
          <DialogDescription>
            {complaint
              ? `From ${endOn(complaint.customerName)}`
              : about
                ? `From ${about.returnNo ? `${about.customerName}, with return ${about.returnNo} linked.` : endOn(about.customerName)} Link what was done about it on the complaint's page.`
                : "Link what was done about it (a return, a redo, a credit note) on the complaint's page."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          {!about && !complaint && (
            <Field>
              <FieldLabel htmlFor={`${id}-customer`}>Customer</FieldLabel>
              <CustomerPicker
                id={`${id}-customer`}
                value={draft.customerCode}
                // Another customer has other orders.
                onChange={(customerCode) =>
                  set({
                    customerCode,
                    ...(customerCode === draft.customerCode ? {} : { orderNo: null }),
                  })
                }
                placeholder="Pick a customer"
                allowNone={false}
              />
            </Field>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor={`${id}-reason`}>Reason</FieldLabel>
              <Select value={draft.reasonCode} onValueChange={(reasonCode) => set({ reasonCode })}>
                <SelectTrigger id={`${id}-reason`} aria-label="Reason">
                  <SelectValue placeholder="Pick a reason" />
                </SelectTrigger>
                <SelectContent>
                  {choices.map((r) => (
                    <SelectItem key={r.code} value={r.code}>
                      {r.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-on`}>Raised on</FieldLabel>
              <Input
                id={`${id}-on`}
                type="date"
                max={todayIso()}
                value={draft.raisedOn}
                onChange={(e) => set({ raisedOn: e.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-order`}>Order or their PO</FieldLabel>
              <OrderPicker
                id={`${id}-order`}
                customerCode={draft.customerCode}
                value={draft.orderNo}
                onChange={(order) =>
                  set(
                    order === null
                      ? { orderNo: null }
                      : { orderNo: order.orderNo, customerCode: order.customerCode },
                  )
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-bol`}>BOL</FieldLabel>
              <Input
                reads="text"
                id={`${id}-bol`}
                inputMode="numeric"
                autoComplete="off"
                placeholder="Optional"
                value={draft.despatchNo}
                onChange={(e) => set({ despatchNo: e.target.value })}
              />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor={`${id}-notes`}>Notes</FieldLabel>
            <Textarea
              id={`${id}-notes`}
              rows={4}
              maxLength={COMPLAINT_TEXT_MAX}
              placeholder="What the customer said"
              value={draft.notes}
              onChange={(e) => set({ notes: e.target.value })}
            />
          </Field>
        </div>
        {shared.notice}
        <ErrorNote message={error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button type="button" disabled={busy} onClick={run}>
            {busy && <Loader2Icon className="animate-spin" />}
            {complaint ? "Save" : "Raise complaint"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A small dialog on a complaint that saves one thing: `onSave` answers with what stopped it. */
function SmallDialog({
  title,
  description,
  action,
  open,
  onOpenChange,
  onSave,
  children,
}: {
  readonly title: string;
  readonly description: string;
  readonly action: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSave: () => Promise<string | null>;
  readonly children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    const refused = await onSave();
    setBusy(false);
    setError(refused);
    if (refused === null) onOpenChange(false);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        setError(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">{children}</div>
        <ErrorNote message={error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" disabled={busy} onClick={run}>
            {busy && <Loader2Icon className="animate-spin" />}
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Link the return, redo order or job, or credit note that answers a complaint, by its number. */
export function LinkComplaintDialog({
  complaint,
  open,
  onOpenChange,
}: {
  readonly complaint: Complaint;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const id = useId();
  const link = useAtomSet(linkComplaintAtom, { mode: "promiseExit" });
  const [kind, setKind] = useState<ComplaintLinkKind>("return");
  const [typed, setTyped] = useState("");
  return (
    <SmallDialog
      title={`Link to complaint ${complaint.complaintNo}`}
      description="What was done about it. Linking changes nothing on the return, order, job or credit note."
      action="Link"
      open={open}
      onOpenChange={onOpenChange}
      onSave={async () => {
        const no = numberOf(typed);
        if (!no) return "Enter its number.";
        const exit = await link({
          payload: { complaintNo: complaint.complaintNo, kind, no },
          reactivityKeys: [complaintsKey],
        });
        if (Exit.isFailure(exit)) return describeExit(exit);
        toast.success(`${COMPLAINT_LINK_LABELS[kind]} ${no} linked`);
        setTyped("");
        return null;
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field>
          <FieldLabel htmlFor={`${id}-kind`}>What</FieldLabel>
          <Select value={kind} onValueChange={(next) => setKind(next as ComplaintLinkKind)}>
            <SelectTrigger id={`${id}-kind`} aria-label="What">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {COMPLAINT_LINK_KINDS.map((value) => (
                <SelectItem key={value} value={value}>
                  {COMPLAINT_LINK_LABELS[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-no`}>Number</FieldLabel>
          <Input
            reads="text"
            id={`${id}-no`}
            inputMode="numeric"
            autoComplete="off"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        </Field>
      </div>
    </SmallDialog>
  );
}

/** Close a complaint, saying what was done about it. */
export function CloseComplaintDialog({
  complaint,
  open,
  onOpenChange,
}: {
  readonly complaint: Complaint;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const id = useId();
  const update = useAtomSet(updateComplaintAtom, { mode: "promiseExit" });
  const [outcome, setOutcome] = useState(complaint.outcome);
  return (
    <SmallDialog
      title={`Close complaint ${complaint.complaintNo}?`}
      description="It stays listed and can be opened again."
      action="Close complaint"
      open={open}
      onOpenChange={onOpenChange}
      onSave={async () => {
        const exit = await update({
          payload: {
            complaintNo: complaint.complaintNo,
            status: "closed",
            // As with the notes: only when retyped.
            ...(outcome === complaint.outcome ? {} : { outcome: outcome.trim() }),
          },
          reactivityKeys: [complaintsKey],
        });
        if (Exit.isFailure(exit)) return describeExit(exit);
        toast.success(`Complaint ${complaint.complaintNo} closed`);
        return null;
      }}
    >
      <Field>
        <FieldLabel htmlFor={id}>What was done about it</FieldLabel>
        <Textarea
          id={id}
          rows={3}
          maxLength={COMPLAINT_TEXT_MAX}
          placeholder="e.g. Remade and shipped, 200 credited"
          value={outcome}
          onChange={(e) => setOutcome(e.target.value)}
        />
      </Field>
    </SmallDialog>
  );
}
