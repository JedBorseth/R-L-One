import { useAtomSet } from "@effect/atom-react";
import {
  CreateSupplierContactInput,
  type SupplierContact,
  UpdateSupplierContactInput,
} from "@rl-one/domain";
import type * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { EllipsisIcon, PencilIcon, StarIcon, Trash2Icon, UserPlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useAppForm } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { describeExit } from "@/lib/errors";
import { endOn } from "@/lib/sentence";
import {
  createSupplierContactAtom,
  deleteSupplierContactAtom,
  supplierKey,
  updateSupplierContactAtom,
} from "@/rpc/suppliers";

const ContactForm = Schema.Struct({
  salutation: Schema.String,
  forename: Schema.String,
  surname: Schema.String.check(Schema.isPattern(/\S/, { message: "Enter a last name" })),
  jobTitle: Schema.String,
  contactCode: Schema.String.check(Schema.isMaxLength(6, { message: "At most 6 characters" })),
  phone: Schema.String,
  mobile: Schema.String,
  fax: Schema.String,
  email: Schema.String.check(
    Schema.isPattern(/^$|^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: "Enter a valid email" }),
  ),
  notes: Schema.String,
  isMain: Schema.Boolean,
  isRemittance: Schema.Boolean,
  getsPurchaseOrders: Schema.Boolean,
  getsQuoteRequests: Schema.Boolean,
});
type ContactForm = typeof ContactForm.Type;

const decodeCreate = Schema.decodeUnknownSync(CreateSupplierContactInput);
const decodeUpdate = Schema.decodeUnknownSync(UpdateSupplierContactInput);

export const contactName = (c: {
  readonly salutation?: string;
  readonly forename: string;
  readonly surname: string;
}) => [c.salutation, c.forename, c.surname].filter(Boolean).join(" ");

/** "Add contact" on a supplier's page. */
export function AddSupplierContactDialog({
  supplierCode,
  supplierName,
  firstContact,
}: {
  readonly supplierCode: string;
  readonly supplierName: string;
  /** The supplier has no contacts yet: the new one starts as the main contact. */
  readonly firstContact: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-8">
          <UserPlusIcon />
          Add contact
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add contact</DialogTitle>
          <DialogDescription>A person at {endOn(supplierName)}</DialogDescription>
        </DialogHeader>
        {open && (
          <ContactFields
            supplierCode={supplierCode}
            startAsMain={firstContact}
            onDone={() => setOpen(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Edit, make main and delete on a row of the supplier's contacts. */
export function SupplierContactActions({ contact }: { readonly contact: SupplierContact }) {
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const setOpen = (which: "edit" | "delete") => (open: boolean) => setDialog(open ? which : null);
  const updateContact = useAtomSet(updateSupplierContactAtom, { mode: "promiseExit" });
  const name = contactName(contact);
  const makeMain = async () => {
    const exit = await updateContact({
      payload: { id: contact.id, isMain: true },
      reactivityKeys: [supplierKey(contact.supplierCode)],
    });
    const error = describeExit(exit);
    if (error) toast.error(error);
    else toast.success(`${name} is now the main contact`);
  };
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={`Actions for ${name}`}
            title="Contact actions"
          >
            <EllipsisIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem onSelect={() => setDialog("edit")}>
            <PencilIcon />
            Edit
          </DropdownMenuItem>
          {!contact.isMain && (
            <DropdownMenuItem onSelect={makeMain}>
              <StarIcon />
              Make main contact
            </DropdownMenuItem>
          )}
          <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete")}>
            <Trash2Icon />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={dialog === "edit"} onOpenChange={setOpen("edit")}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit contact</DialogTitle>
            <DialogDescription>{name}</DialogDescription>
          </DialogHeader>
          {dialog === "edit" && (
            <ContactFields
              supplierCode={contact.supplierCode}
              contact={contact}
              onDone={() => setDialog(null)}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={dialog === "delete"} onOpenChange={setOpen("delete")}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete {name}?</DialogTitle>
            <DialogDescription>The contact is removed from the supplier.</DialogDescription>
          </DialogHeader>
          {dialog === "delete" && (
            <DeleteContactFields contact={contact} onDone={() => setDialog(null)} />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function DeleteContactFields({
  contact,
  onDone,
}: {
  readonly contact: SupplierContact;
  readonly onDone: () => void;
}) {
  const deleteContact = useAtomSet(deleteSupplierContactAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const remove = async () => {
    setBusy(true);
    setFormError(null);
    const exit = await deleteContact({
      payload: { id: contact.id },
      reactivityKeys: [supplierKey(contact.supplierCode)],
    });
    setBusy(false);
    const error = describeExit(exit);
    if (error) {
      setFormError(error);
      return;
    }
    toast.success(`${contactName(contact)} deleted`);
    onDone();
  };
  return (
    <div className="grid gap-5">
      {formError && (
        <p role="alert" className="text-destructive text-sm">
          {formError}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" variant="destructive" disabled={busy} onClick={remove}>
          Delete
        </Button>
      </DialogFooter>
    </div>
  );
}

function ContactFields({
  supplierCode,
  contact,
  startAsMain = false,
  onDone,
}: {
  readonly supplierCode: string;
  readonly contact?: SupplierContact;
  readonly startAsMain?: boolean;
  readonly onDone: () => void;
}) {
  const createContact = useAtomSet(createSupplierContactAtom, { mode: "promiseExit" });
  const updateContact = useAtomSet(updateSupplierContactAtom, { mode: "promiseExit" });
  const [formError, setFormError] = useState<string | null>(null);
  const defaultValues: ContactForm = {
    salutation: contact?.salutation ?? "",
    forename: contact?.forename ?? "",
    surname: contact?.surname ?? "",
    jobTitle: contact?.jobTitle ?? "",
    contactCode: contact?.contactCode ?? "",
    phone: contact?.phone ?? "",
    mobile: contact?.mobile ?? "",
    fax: contact?.fax ?? "",
    email: contact?.email ?? "",
    notes: contact?.notes ?? "",
    isMain: contact?.isMain ?? startAsMain,
    isRemittance: contact?.isRemittance ?? false,
    getsPurchaseOrders: contact?.getsPurchaseOrders ?? false,
    getsQuoteRequests: contact?.getsQuoteRequests ?? false,
  };
  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(ContactForm) },
    onSubmit: async ({ value }) => {
      setFormError(null);
      const { isMain, isRemittance, getsPurchaseOrders, getsQuoteRequests, ...text } = value;
      const trimmed = Object.fromEntries(
        Object.entries(text).map(([k, v]) => [k, v.trim()] as const),
      );
      const reactivityKeys = [supplierKey(supplierCode)];
      const exit: Exit.Exit<SupplierContact, unknown> = contact
        ? await updateContact({
            payload: decodeUpdate({
              ...trimmed,
              isMain,
              isRemittance,
              getsPurchaseOrders,
              getsQuoteRequests,
              id: contact.id,
            }),
            reactivityKeys,
          })
        : await createContact({
            payload: decodeCreate({
              ...Object.fromEntries(Object.entries(trimmed).filter(([, v]) => v !== "")),
              ...(isMain ? { isMain } : {}),
              ...(isRemittance ? { isRemittance } : {}),
              ...(getsPurchaseOrders ? { getsPurchaseOrders } : {}),
              ...(getsQuoteRequests ? { getsQuoteRequests } : {}),
              supplierCode,
            }),
            reactivityKeys,
          });
      if (exit._tag === "Success") {
        toast.success(`${contactName(exit.value)} ${contact ? "saved" : "added"}`);
        onDone();
        return;
      }
      setFormError(describeExit(exit));
    },
  });

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <form.AppField name="forename">
          {(f) => <f.TextField label="First name" autoFocus autoComplete="off" />}
        </form.AppField>
        <form.AppField name="surname">
          {(f) => <f.TextField label="Last name" autoComplete="off" />}
        </form.AppField>
        <form.AppField name="salutation">
          {(f) => <f.TextField label="Salutation" autoComplete="off" placeholder="Mr, Ms…" />}
        </form.AppField>
        <form.AppField name="jobTitle">
          {(f) => <f.TextField label="Job title" autoComplete="off" />}
        </form.AppField>
        <form.AppField name="phone">
          {(f) => <f.TextField label="Phone" type="tel" autoComplete="off" />}
        </form.AppField>
        <form.AppField name="mobile">
          {(f) => <f.TextField label="Mobile" type="tel" autoComplete="off" />}
        </form.AppField>
        <form.AppField name="fax">
          {(f) => <f.TextField label="Fax" type="tel" autoComplete="off" />}
        </form.AppField>
        <form.AppField name="email">
          {(f) => <f.TextField label="Email" type="email" autoComplete="off" />}
        </form.AppField>
        <form.AppField name="contactCode">
          {(f) => (
            <f.TextField
              label="Contact code"
              autoComplete="off"
              maxLength={6}
              className="font-mono"
              description="Up to 6 characters."
            />
          )}
        </form.AppField>
        <form.AppField name="notes">
          {(f) => <f.TextareaField label="Notes" rows={2} className="sm:col-span-2" />}
        </form.AppField>
        <form.AppField name="getsPurchaseOrders">
          {(f) => (
            <f.CheckboxField
              label="Gets purchase orders"
              description="Offered when a PO is emailed, in place of the supplier's own address."
              className="sm:col-span-2"
            />
          )}
        </form.AppField>
        <form.AppField name="getsQuoteRequests">
          {(f) => (
            <f.CheckboxField
              label="Gets quote requests"
              description="Offered when a request for prices is emailed."
              className="sm:col-span-2"
            />
          )}
        </form.AppField>
        <form.AppField name="isMain">
          {(f) => (
            <f.CheckboxField
              label="Main contact"
              description="Replaces the supplier's current main contact."
              className="sm:col-span-2"
            />
          )}
        </form.AppField>
        <form.AppField name="isRemittance">
          {(f) => (
            <f.CheckboxField
              label="Remittances"
              description="Who we tell when we pay them."
              className="sm:col-span-2"
            />
          )}
        </form.AppField>
      </div>
      {formError && (
        <p role="alert" className="text-destructive text-sm">
          {formError}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>{contact ? "Save" : "Add contact"}</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
