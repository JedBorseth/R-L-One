import {
  type IsoDate,
  QUOTE_REQUEST_DETAILS_MAX,
  type QuoteRequest,
  StaffEmail,
} from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { FieldBox, InputField } from "@/components/field-box";
import { ContactSelect } from "@/components/quotes/quote-header";
import { Refusal } from "@/components/refusal";
import { StaffInput } from "@/components/staff-input";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { useAccess } from "@/lib/access";
import { useSave } from "@/lib/use-save";
import {
  createQuoteRequestAtom,
  quoteRequestsKey,
  updateQuoteRequestAtom,
} from "@/rpc/quote-requests";
import { IntakeFields, intakeDraftOf, intakeOf } from "./intake-fields";
import { AreaField, RequestFrame } from "./request-parts";

const isStaffEmail = Schema.is(StaffEmail);

const draftOf = (r: QuoteRequest | undefined, customerCode: string | null) => {
  // With a contact picked, the request's name, email and phone are the contact's.
  const typed = r?.contactId === null ? r : undefined;
  return {
    customerCode: r === undefined ? customerCode : (r.customerCode as string | null),
    company: r !== undefined && r.customerCode === null ? r.company : "",
    contactId: r?.contactId ?? null,
    contactName: typed?.contactName ?? "",
    contactEmail: typed?.contactEmail ?? "",
    contactPhone: typed?.contactPhone ?? "",
    title: r?.title ?? "",
    details: r?.details ?? "",
    intake: intakeDraftOf(r?.intake ?? {}),
    dueOn: (r?.dueOn ?? "") as string,
    assignedTo: (r?.assignedTo ?? "") as string,
  };
};
type Draft = ReturnType<typeof draftOf>;

/** Record a quote request, or change one. A new one opens its page, where files are added. */
export function QuoteRequestDialog({
  request,
  customerCode = null,
  open,
  onOpenChange,
}: {
  readonly request?: QuoteRequest;
  /** The customer a new one starts with. */
  readonly customerCode?: string | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const id = useId();
  const navigate = useNavigate();
  const seesContacts = useAccess().can("contacts.view");
  const create = useSave(createQuoteRequestAtom, [quoteRequestsKey]);
  const update = useSave(updateQuoteRequestAtom, [quoteRequestsKey]);
  const save = request ? update : create;
  const [draft, setDraft] = useState(() => draftOf(request, customerCode));
  const set = (patch: Partial<Draft>) => setDraft((prev) => ({ ...prev, ...patch }));
  const opened = draftOf(request, customerCode);
  const changed = (Object.keys(opened) as Array<keyof Draft>).filter((k) =>
    k === "intake"
      ? JSON.stringify(draft.intake) !== JSON.stringify(opened.intake)
      : draft[k] !== opened[k],
  );

  // Opened again: from the request as it is now, not as it was typed last time.
  useEffect(() => {
    if (open) setDraft(draftOf(request, customerCode));
  }, [open]);

  const run = async () => {
    const assignedTo = draft.assignedTo.trim().toLowerCase();
    if (draft.title.trim() === "") return save.refuse("Say what is wanted, in a line.");
    if (draft.customerCode === null && draft.company.trim() === "")
      return save.refuse("Pick the customer, or type the company's name.");
    if (assignedTo !== "" && !isStaffEmail(assignedTo))
      return save.refuse("Assign it to one of our own people, by work email, or leave it blank.");
    const asked = intakeOf(draft.intake);
    if ("error" in asked) return save.refuse(asked.error);
    const all = {
      customerCode: draft.customerCode as QuoteRequest["customerCode"],
      company: draft.customerCode === null ? draft.company.trim() : "",
      contactId: draft.contactId,
      contactName: draft.contactName.trim(),
      contactEmail: draft.contactEmail.trim(),
      contactPhone: draft.contactPhone.trim(),
      title: draft.title.trim(),
      details: draft.details.trim(),
      intake: asked.intake,
      dueOn: draft.dueOn === "" ? null : (draft.dueOn as IsoDate),
      assignedTo: assignedTo === "" ? null : assignedTo,
    };
    if (request) {
      // Only what was retyped: contact details may be hidden from this person, and sending them
      // back as shown would lose them.
      const saved = await update.run({
        requestNo: request.requestNo,
        ...(Object.fromEntries(changed.map((k) => [k, all[k]])) as Partial<typeof all>),
      });
      if (!saved) return;
      onOpenChange(false);
      toast.success(`Quote request ${request.requestNo} saved`);
      return;
    }
    const added = await create.run(all);
    if (!added) return;
    const { requestNo } = added.value;
    onOpenChange(false);
    toast.success(`Quote request ${requestNo} recorded`);
    void navigate({
      to: "/quote-requests/$requestNo",
      params: { requestNo: String(requestNo) },
    });
  };

  return (
    <RequestFrame
      open={open}
      onOpenChange={onOpenChange}
      dirty={changed.length > 0}
      title={request ? `Edit quote request ${request.requestNo}` : "New quote request"}
      about={
        request
          ? "Quotes already started from it stay as they are."
          : "Add drawings, photos and emails on its page once it is recorded."
      }
      busy={save.busy}
      save={save}
      label={request ? "Save" : "Record request"}
      onSave={run}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <FieldBox id={`${id}-customer`} label="Customer or prospect">
          <CustomerPicker
            id={`${id}-customer`}
            value={draft.customerCode}
            fallbackName={request?.customerCode ? request.company : undefined}
            onChange={(next) => set({ customerCode: next, contactId: null })}
            placeholder="Not on file"
            noneLabel="Not on file"
          />
        </FieldBox>
        {draft.customerCode === null ? (
          <InputField
            id={`${id}-company`}
            label="Company"
            value={draft.company}
            maxLength={120}
            onValue={(company) => set({ company })}
          />
        ) : (
          <Field>
            <FieldLabel>Contact</FieldLabel>
            <ContactSelect
              customerCode={draft.customerCode}
              value={draft.contactId}
              onChange={(contactId) => set({ contactId })}
              disabled={false}
            />
          </Field>
        )}
      </div>
      {seesContacts && draft.contactId === null && (
        <div className="grid gap-3 sm:grid-cols-3">
          {(
            [
              ["contactName", "Who asked", 120],
              ["contactEmail", "Their email", 200],
              ["contactPhone", "Their phone", 60],
            ] as const
          ).map(([key, label, maxLength]) => (
            <InputField
              key={key}
              id={`${id}-${key}`}
              label={label}
              value={draft[key]}
              maxLength={maxLength}
              placeholder="Optional"
              onValue={(value) => set({ [key]: value })}
            />
          ))}
        </div>
      )}
      <InputField
        id={`${id}-title`}
        label="What is wanted"
        value={draft.title}
        maxLength={200}
        placeholder="e.g. Shipper for 12 × 750 ml"
        onValue={(title) => set({ title })}
      />
      <AreaField
        id={`${id}-details`}
        label="Details"
        rows={5}
        value={draft.details}
        maxLength={QUOTE_REQUEST_DETAILS_MAX}
        placeholder="Anything else they said"
        onValue={(details) => set({ details })}
      />
      <IntakeFields
        value={draft.intake}
        onChange={(patch) =>
          setDraft((prev) => ({ ...prev, intake: { ...prev.intake, ...patch } }))
        }
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <FieldBox id={`${id}-assigned`} label="Assigned to">
          <StaffInput
            id={`${id}-assigned`}
            fill="email"
            value={draft.assignedTo}
            placeholder="Nobody yet"
            onChange={(assignedTo) => set({ assignedTo })}
          />
        </FieldBox>
        <InputField
          id={`${id}-due`}
          label="Price due by"
          type="date"
          value={draft.dueOn}
          onValue={(dueOn) => set({ dueOn })}
        />
      </div>
    </RequestFrame>
  );
}

/** Close a request, saying why: priced by phone, went elsewhere, changed their mind. */
export function CloseQuoteRequestDialog({
  request,
  open,
  onOpenChange,
}: {
  readonly request: QuoteRequest;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const id = useId();
  const save = useSave(updateQuoteRequestAtom, [quoteRequestsKey]);
  const [closeNote, setCloseNote] = useState("");
  const run = async () => {
    const closed = await save.run({
      requestNo: request.requestNo,
      closed: true,
      closeNote: closeNote.trim(),
    });
    if (!closed) return;
    toast.success(`Quote request ${request.requestNo} closed`);
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !save.busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHead title={<>Close quote request {request.requestNo}?</>}>
          It leaves the queue and can be opened again. Its quotes are not changed.
        </DialogHead>
        <AreaField
          id={`${id}-note`}
          label="Why"
          rows={3}
          maxLength={1000}
          value={closeNote}
          placeholder="Optional"
          onValue={setCloseNote}
        />
        <Refusal message={save.error} />
        <DialogButtons
          onCancel={() => onOpenChange(false)}
          save="Close request"
          busy={save.busy}
          onSave={run}
        />
      </DialogContent>
    </Dialog>
  );
}
