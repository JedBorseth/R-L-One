import {
  COMPLAINT_LINK_KINDS,
  COMPLAINT_LINK_LABELS,
  COMPLAINT_TEXT_MAX,
  type Complaint,
  type ComplaintLinkKind,
  type IsoDate,
} from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import type { ComplaintAbout } from "@/components/complaints/complaints";
import { useListed } from "@/components/customers/code-choices";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { FieldBox, InputField } from "@/components/field-box";
import { OrderPicker } from "@/components/orders/number-pickers";
import { Refusal } from "@/components/refusal";
import { useSharedEdit } from "@/components/shared-edit";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { todayIso } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import { type Save, useSave } from "@/lib/use-save";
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
  ...(draft.raisedOn && { raisedOn: draft.raisedOn as IsoDate }),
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
  const create = useSave(createComplaintAtom, [complaintsKey]);
  const update = useSave(updateComplaintAtom, [complaintsKey]);
  const { busy, error, refuse } = complaint ? update : create;
  const reasons = useListed(complaintReasonsAtom);
  const [draft, setDraft] = useState(() => draftOf(about, complaint));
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
    const { customerCode, orderNo, reasonCode, raisedOn } = draft;
    const despatchNo = numberOf(draft.despatchNo);
    if (customerCode === null) return refuse("Pick the customer.");
    if (despatchNo === undefined) return refuse("Enter the BOL number, or leave it blank.");
    if (!reasonCode) return refuse("Pick what the complaint is about.");
    if (raisedOn > todayIso()) return refuse("The complaint date can't be in the future.");
    const saved = complaint
      ? // Only what was retyped: phone numbers in the notes may be hidden from this person,
        // and sending them back as shown would lose them.
        await update.run({ complaintNo: complaint.complaintNo, ...sending() })
      : await create.run({
          customerCode,
          ...(orderNo !== null && { orderNo }),
          ...(despatchNo !== null && { despatchNo }),
          ...(about?.returnNo && { returnNo: about.returnNo }),
          reasonCode,
          notes: draft.notes.trim(),
          ...(raisedOn && { raisedOn: raisedOn as IsoDate }),
        });
    if (!saved) return shared.refused();
    onOpenChange(false);
    const { complaintNo } = saved.value;
    toast.success(`Complaint ${complaintNo} ${complaint ? "saved" : "raised"}`);
    if (!complaint) {
      void navigate({
        to: "/complaints/$complaintNo",
        params: { complaintNo: String(complaintNo) },
      });
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        refuse(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-lg" dirty={shared.dirty}>
        <DialogHead
          title={complaint ? `Edit complaint ${complaint.complaintNo}` : "Raise a complaint"}
        >
          {complaint
            ? `From ${endOn(complaint.customerName)}`
            : about
              ? `From ${about.returnNo ? `${about.customerName}, with return ${about.returnNo} linked.` : endOn(about.customerName)} Link what was done about it on the complaint's page.`
              : "Link what was done about it (a return, a redo, a credit note) on the complaint's page."}
        </DialogHead>
        <div className="grid gap-4">
          {!about && !complaint && (
            <FieldBox id={`${id}-customer`} label="Customer">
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
            </FieldBox>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <FieldBox id={`${id}-reason`} label="Reason">
              <Choice
                value={draft.reasonCode}
                onChange={(reasonCode) => set({ reasonCode })}
                options={choices.map((r) => [r.code, r.label])}
                placeholder="Pick a reason"
                id={`${id}-reason`}
                aria-label="Reason"
              />
            </FieldBox>
            <InputField
              label="Raised on"
              type="date"
              max={todayIso()}
              value={draft.raisedOn}
              onValue={(value) => set({ raisedOn: value })}
            />
            <FieldBox id={`${id}-order`} label="Order or their PO">
              <OrderPicker
                id={`${id}-order`}
                customerCode={draft.customerCode}
                value={draft.orderNo}
                onChange={(order) =>
                  set(
                    order
                      ? { orderNo: order.orderNo, customerCode: order.customerCode }
                      : { orderNo: null },
                  )
                }
              />
            </FieldBox>
            <InputField
              label="BOL"
              reads="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder="Optional"
              value={draft.despatchNo}
              onValue={(value) => set({ despatchNo: value })}
            />
          </div>
          <FieldBox id={`${id}-notes`} label="Notes">
            <Textarea
              id={`${id}-notes`}
              rows={4}
              maxLength={COMPLAINT_TEXT_MAX}
              placeholder="What the customer said"
              value={draft.notes}
              onChange={(e) => set({ notes: e.target.value })}
            />
          </FieldBox>
        </div>
        {shared.notice}
        <Refusal message={error} />
        <DialogButtons
          onCancel={() => onOpenChange(false)}
          cancel="Close"
          save={complaint ? "Save" : "Raise complaint"}
          busy={busy}
          onSave={run}
        />
      </DialogContent>
    </Dialog>
  );
}

interface Opened {
  readonly complaint: Complaint;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

/** A small dialog on a complaint that saves one thing: `onSave` answers once it is saved. */
function SmallDialog({
  title,
  description,
  action,
  open,
  onOpenChange,
  save: { busy, error, refuse },
  onSave,
  children,
}: Omit<Opened, "complaint"> & {
  readonly title: string;
  readonly description: string;
  readonly action: string;
  readonly save: Omit<Save<never, unknown>, "run">;
  readonly onSave: () => Promise<unknown>;
  readonly children: ReactNode;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        refuse(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHead title={title}>{description}</DialogHead>
        <div className="grid gap-4">{children}</div>
        <Refusal message={error} />
        <DialogButtons
          onCancel={() => onOpenChange(false)}
          save={action}
          busy={busy}
          onSave={async () => {
            if (await onSave()) onOpenChange(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

/** Link the return, redo order or job, or credit note that answers a complaint, by its number. */
export function LinkComplaintDialog({ complaint, ...dialog }: Opened) {
  const id = useId();
  const save = useSave(linkComplaintAtom, [complaintsKey]);
  const [kind, setKind] = useState<ComplaintLinkKind>("return");
  const [typed, setTyped] = useState("");
  return (
    <SmallDialog
      title={`Link to complaint ${complaint.complaintNo}`}
      description="What was done about it. Linking changes nothing on the return, order, job or credit note."
      action="Link"
      {...dialog}
      save={save}
      onSave={async () => {
        const no = numberOf(typed);
        if (!no) return save.refuse("Enter its number.");
        const linked = await save.run({ complaintNo: complaint.complaintNo, kind, no });
        if (!linked) return;
        toast.success(`${COMPLAINT_LINK_LABELS[kind]} ${no} linked`);
        setTyped("");
        return linked;
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <FieldBox id={`${id}-kind`} label="What">
          <Choice
            value={kind}
            onChange={setKind}
            options={COMPLAINT_LINK_KINDS.map((value) => [value, COMPLAINT_LINK_LABELS[value]])}
            id={`${id}-kind`}
            aria-label="What"
          />
        </FieldBox>
        <InputField
          label="Number"
          reads="text"
          inputMode="numeric"
          autoComplete="off"
          value={typed}
          onValue={setTyped}
        />
      </div>
    </SmallDialog>
  );
}

/** Close a complaint, saying what was done about it. */
export function CloseComplaintDialog({ complaint, ...dialog }: Opened) {
  const id = useId();
  const save = useSave(updateComplaintAtom, [complaintsKey]);
  const [outcome, setOutcome] = useState(complaint.outcome);
  return (
    <SmallDialog
      title={`Close complaint ${complaint.complaintNo}?`}
      description="It stays listed and can be opened again."
      action="Close complaint"
      {...dialog}
      save={save}
      onSave={async () => {
        const closed = await save.run({
          complaintNo: complaint.complaintNo,
          status: "closed",
          // As with the notes: only when retyped.
          ...(outcome !== complaint.outcome && { outcome: outcome.trim() }),
        });
        if (closed) toast.success(`Complaint ${complaint.complaintNo} closed`);
        return closed;
      }}
    >
      <FieldBox id={id} label="What was done about it">
        <Textarea
          id={id}
          rows={3}
          maxLength={COMPLAINT_TEXT_MAX}
          placeholder="e.g. Remade and shipped, 200 credited"
          value={outcome}
          onChange={(e) => setOutcome(e.target.value)}
        />
      </FieldBox>
    </SmallDialog>
  );
}
