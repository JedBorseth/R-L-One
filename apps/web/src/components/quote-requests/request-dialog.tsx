import { useAtomSet } from "@effect/atom-react";
import {
  type IsoDate,
  QUOTE_REQUEST_DETAILS_MAX,
  type QuoteRequest,
  StaffEmail,
} from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { Loader2Icon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/purchasing/supplier-returns";
import { ContactSelect, CustomerPicker } from "@/components/quotes/quote-header";
import { StaffInput } from "@/components/staff-input";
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
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import {
  createQuoteRequestAtom,
  quoteRequestsKey,
  updateQuoteRequestAtom,
} from "@/rpc/quote-requests";

import { type IntakeDraft, IntakeFields, intakeDraftOf, intakeOf } from "./intake-fields";

const isStaffEmail = Schema.is(StaffEmail);

interface Draft {
  readonly customerCode: string | null;
  readonly company: string;
  readonly contactId: number | null;
  readonly contactName: string;
  readonly contactEmail: string;
  readonly contactPhone: string;
  readonly title: string;
  readonly details: string;
  readonly intake: IntakeDraft;
  readonly dueOn: string;
  readonly assignedTo: string;
}

const draftOf = (r: QuoteRequest | undefined, customerCode: string | null): Draft => ({
  customerCode: r === undefined ? customerCode : r.customerCode,
  company: r !== undefined && r.customerCode === null ? r.company : "",
  contactId: r?.contactId ?? null,
  // With a contact picked, the request's name, email and phone are the contact's.
  contactName: r?.contactId === null ? r.contactName : "",
  contactEmail: r?.contactId === null ? r.contactEmail : "",
  contactPhone: r?.contactId === null ? r.contactPhone : "",
  title: r?.title ?? "",
  details: r?.details ?? "",
  intake: intakeDraftOf(r?.intake ?? {}),
  dueOn: r?.dueOn ?? "",
  assignedTo: r?.assignedTo ?? "",
});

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
  const create = useAtomSet(createQuoteRequestAtom, { mode: "promiseExit" });
  const update = useAtomSet(updateQuoteRequestAtom, { mode: "promiseExit" });
  const [draft, setDraft] = useState(() => draftOf(request, customerCode));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
    if (draft.title.trim() === "") return setError("Say what is wanted, in a line.");
    if (draft.customerCode === null && draft.company.trim() === "")
      return setError("Pick the customer, or type the company's name.");
    if (assignedTo !== "" && !isStaffEmail(assignedTo))
      return setError("Assign it to one of our own people, by work email, or leave it blank.");
    const asked = intakeOf(draft.intake);
    if ("error" in asked) return setError(asked.error);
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
    setBusy(true);
    setError(null);
    // An edit sends only what was retyped: contact details may be hidden from this person, and
    // sending them back as shown would lose them.
    const exit = request
      ? await update({
          payload: {
            requestNo: request.requestNo,
            ...(Object.fromEntries(changed.map((k) => [k, all[k]])) as Partial<typeof all>),
          },
          reactivityKeys: [quoteRequestsKey],
        })
      : await create({ payload: all, reactivityKeys: [quoteRequestsKey] });
    setBusy(false);
    if (Exit.isFailure(exit)) return setError(describeExit(exit));
    onOpenChange(false);
    if (request) {
      toast.success(`Quote request ${request.requestNo} saved`);
      return;
    }
    toast.success(`Quote request ${exit.value.requestNo} recorded`);
    void navigate({
      to: "/quote-requests/$requestNo",
      params: { requestNo: String(exit.value.requestNo) },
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
      <DialogContent
        className="max-h-[92vh] overflow-y-auto sm:max-w-2xl"
        dirty={changed.length > 0}
      >
        <DialogHeader>
          <DialogTitle>
            {request ? `Edit quote request ${request.requestNo}` : "New quote request"}
          </DialogTitle>
          <DialogDescription>
            {request
              ? "Quotes already started from it stay as they are."
              : "Add drawings, photos and emails on its page once it is recorded."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor={`${id}-customer`}>Customer or prospect</FieldLabel>
              <CustomerPicker
                id={`${id}-customer`}
                value={draft.customerCode}
                fallbackName={request?.customerCode ? request.company : undefined}
                onChange={(next) => set({ customerCode: next, contactId: null })}
                placeholder="Not on file"
                noneLabel="Not on file"
              />
            </Field>
            {draft.customerCode === null ? (
              <Field>
                <FieldLabel htmlFor={`${id}-company`}>Company</FieldLabel>
                <Input
                  id={`${id}-company`}
                  value={draft.company}
                  maxLength={120}
                  onChange={(e) => set({ company: e.target.value })}
                />
              </Field>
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
                <Field key={key}>
                  <FieldLabel htmlFor={`${id}-${key}`}>{label}</FieldLabel>
                  <Input
                    id={`${id}-${key}`}
                    value={draft[key]}
                    maxLength={maxLength}
                    placeholder="Optional"
                    onChange={(e) => set({ [key]: e.target.value })}
                  />
                </Field>
              ))}
            </div>
          )}
          <Field>
            <FieldLabel htmlFor={`${id}-title`}>What is wanted</FieldLabel>
            <Input
              id={`${id}-title`}
              value={draft.title}
              maxLength={200}
              placeholder="e.g. Shipper for 12 × 750 ml"
              onChange={(e) => set({ title: e.target.value })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-details`}>Details</FieldLabel>
            <Textarea
              id={`${id}-details`}
              rows={5}
              value={draft.details}
              maxLength={QUOTE_REQUEST_DETAILS_MAX}
              placeholder="Anything else they said"
              onChange={(e) => set({ details: e.target.value })}
            />
          </Field>
          <IntakeFields
            value={draft.intake}
            onChange={(patch) =>
              setDraft((prev) => ({ ...prev, intake: { ...prev.intake, ...patch } }))
            }
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor={`${id}-assigned`}>Assigned to</FieldLabel>
              <StaffInput
                id={`${id}-assigned`}
                fill="email"
                value={draft.assignedTo}
                placeholder="Nobody yet"
                onChange={(assignedTo) => set({ assignedTo })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-due`}>Price due by</FieldLabel>
              <Input
                id={`${id}-due`}
                type="date"
                value={draft.dueOn}
                onChange={(e) => set({ dueOn: e.target.value })}
              />
            </Field>
          </div>
        </div>
        <ErrorNote message={error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" disabled={busy} onClick={run}>
            {busy && <Loader2Icon className="animate-spin" />}
            {request ? "Save" : "Record request"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
  const update = useAtomSet(updateQuoteRequestAtom, { mode: "promiseExit" });
  const [closeNote, setCloseNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    const exit = await update({
      payload: { requestNo: request.requestNo, closed: true, closeNote: closeNote.trim() },
      reactivityKeys: [quoteRequestsKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) return setError(describeExit(exit));
    toast.success(`Quote request ${request.requestNo} closed`);
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Close quote request {request.requestNo}?</DialogTitle>
          <DialogDescription>
            It leaves the queue and can be opened again. Its quotes are not changed.
          </DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor={`${id}-note`}>Why</FieldLabel>
          <Textarea
            id={`${id}-note`}
            rows={3}
            maxLength={1000}
            value={closeNote}
            placeholder="Optional"
            onChange={(e) => setCloseNote(e.target.value)}
          />
        </Field>
        <ErrorNote message={error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" disabled={busy} onClick={run}>
            {busy && <Loader2Icon className="animate-spin" />}
            Close request
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
