import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { CompanySettings, DespatchDetail } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ClipboardCopyIcon, Loader2Icon, PackageCheckIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DocumentEmailDialog } from "@/components/email/document-email-dialog";
import { useMayEmail } from "@/components/email/email-access";
import { EmailLog, useDocumentEmails } from "@/components/email/email-log";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime, formatPlace, qty } from "@/lib/format";
import { despatchKey, setReadyForPickupAtom } from "@/rpc/despatch";
import { documentEmailKeys, emailPickupReadyMutation } from "@/rpc/document-emails";
import { companySettingsAtom } from "@/rpc/invoices";
import { palletCount } from "./bol-copy";

/** What to tell the customer, to paste into an email or a text, or read out. */
export const pickupMessage = (d: DespatchDetail, company: CompanySettings | null): string => {
  const pos = [...new Set(d.lines.map((l) => l.customerPo).filter((po) => po !== ""))];
  const pallets = palletCount(d);
  return [
    `Your order${pos.length === 0 ? "" : ` (PO ${pos.join(", ")})`} is ready for pickup.`,
    "",
    ...d.lines.map((l) => `- ${qty(l.quantity)} × ${l.customerRef || l.partNo} ${l.description}`),
    "",
    ...(pallets === 0 ? [] : [`${pallets} pallet${pallets === 1 ? "" : "s"}`]),
    ...(d.grossWeight === null ? [] : [`About ${qty(Math.round(d.grossWeight))} lb`]),
    `Please quote BOL ${d.despatchNo}.`,
    ...(company === null
      ? []
      : [
          "",
          "Pick up from:",
          company.name,
          ...company.addressLines,
          ...formatPlace(company),
          company.phone,
        ].filter((line, i) => i === 0 || line !== "")),
  ].join("\n");
};

/**
 * A customer pickup packed and waiting (docs/transport.md, "Ready for pickup"). Marking it tells
 * the staff who look after the customer; the customer is told by a person, who emails the
 * message here from orders@ or copies it. RL One never emails it by itself.
 */
export function ReadyForPickup({ despatch: d }: { readonly despatch: DespatchDetail }) {
  if (d.status !== "confirmed" || d.deliveryMethod !== "pickup") return null;
  return d.delivery === null ? <Waiting despatch={d} /> : <PastEmails despatchNo={d.despatchNo} />;
}

/** Who was told it was ready, once it has been picked up. Hidden when nobody was emailed. */
function PastEmails({ despatchNo }: { readonly despatchNo: number }) {
  const emails = useDocumentEmails("pickup", despatchNo);
  return emails.length === 0 ? null : (
    <section aria-label="Pickup emails">
      <EmailLog emails={emails} />
    </section>
  );
}

function Waiting({ despatch: d }: { readonly despatch: DespatchDetail }) {
  const { canCall, can } = useAccess();
  const setReady = useAtomSet(setReadyForPickupAtom, { mode: "promiseExit" });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const mayEmail = useMayEmail("pickup");
  const emails = useDocumentEmails("pickup", d.despatchNo);
  const mayMark = canCall("setReadyForPickup");
  const ready = d.readyForPickupAt;
  if (ready === null && !mayMark) return null;

  const mark = async (next: boolean) => {
    setBusy(true);
    const exit = await setReady({
      payload: { despatchNo: d.despatchNo, ready: next },
      reactivityKeys: [despatchKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      toast.error(describeExit(exit) ?? "Could not save it");
      return;
    }
    if (next) setOpen(true);
    else toast.success(`BOL ${d.despatchNo} is not ready for pickup after all`);
  };

  return (
    <section
      aria-label="Customer pickup"
      className="bg-muted/50 flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-3 text-sm"
    >
      {ready === null ? (
        <p>The customer picks this up. Mark it once it is packed and waiting.</p>
      ) : (
        <p>
          <span className="font-medium">Ready for pickup</span> since {dateTime(ready)}
          {d.readyForPickupBy && <> · by {d.readyForPickupBy}</>}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {ready === null ? (
          <Button size="sm" disabled={busy} onClick={() => void mark(true)}>
            {busy ? <Loader2Icon className="animate-spin" /> : <PackageCheckIcon />}
            Ready for pickup
          </Button>
        ) : (
          <>
            {can("contacts.view") && (
              <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
                Message for the customer
              </Button>
            )}
            {mayMark && (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void mark(false)}>
                Not ready after all
              </Button>
            )}
          </>
        )}
      </div>
      {emails.length > 0 && (
        <div className="basis-full">
          <EmailLog emails={emails} />
        </div>
      )}
      {mayEmail ? (
        open && <EmailPickup despatch={d} onClose={() => setOpen(false)} />
      ) : (
        <Dialog open={open} onOpenChange={setOpen}>
          {open && <PickupMessage despatch={d} />}
        </Dialog>
      )}
    </section>
  );
}

/** Who to ask for at the customer, and the phone number, to tell them another way. */
const pickupContact = (d: DespatchDetail): string => {
  const contact = [
    d.deliveryAddress?.contactName,
    d.proofEmailing.recipient,
    d.deliveryAddress?.phone || d.invoiceAddress.phone,
  ].filter(Boolean);
  return contact.length > 0
    ? `Contact: ${contact.join(" · ")}`
    : "No contact on the delivery address or the order.";
};

/** Email the customer that it is ready, or copy the message to tell them another way. */
function EmailPickup({
  despatch: d,
  onClose,
}: {
  readonly despatch: DespatchDetail;
  readonly onClose: () => void;
}) {
  const send = useAtomSet(emailPickupReadyMutation, { mode: "promiseExit" });
  const company = AsyncResult.getOrElse(useAtomValue(companySettingsAtom), () => null);
  return (
    <DocumentEmailDialog
      open
      onOpenChange={(next) => !next && onClose()}
      title={`Tell ${d.customerName} it is ready`}
      description="Nothing goes until you press Send email. Or copy the message for a text, or phone them."
      document="pickup"
      numbers={[d.despatchNo]}
      name={`the pickup notice for BOL ${d.despatchNo}`}
      subject={`Ready for pickup: BOL ${d.despatchNo}`}
      body={pickupMessage(d, company)}
      options={<p className="text-sm">{pickupContact(d)}</p>}
      copyable
      send={({ recipients, subject, body }) =>
        send({
          payload: { despatchNo: d.despatchNo, recipients, subject, body },
          reactivityKeys: documentEmailKeys("pickup", [d.despatchNo]),
        })
      }
    />
  );
}

/** The message alone, for staff who can't email the customer. */
function PickupMessage({ despatch: d }: { readonly despatch: DespatchDetail }) {
  const company = AsyncResult.getOrElse(useAtomValue(companySettingsAtom), () => null);
  // Until it is typed over, it follows the company's details as they load.
  const [typed, setTyped] = useState<string | null>(null);
  const message = typed ?? pickupMessage(d, company);
  return (
    <DialogContent className="sm:max-w-lg" dirty={typed !== null}>
      <DialogHeader>
        <DialogTitle>Tell {d.customerName} it is ready</DialogTitle>
        <DialogDescription>
          Your role can't email the customer from here. Copy this and send it, or phone them.
        </DialogDescription>
      </DialogHeader>
      <p className="text-sm">{pickupContact(d)}</p>
      <div className="grid gap-2">
        <Label htmlFor="pickup-message">Message</Label>
        <Textarea
          id="pickup-message"
          rows={12}
          value={message}
          onChange={(e) => setTyped(e.currentTarget.value)}
        />
      </div>
      <DialogFooter>
        <Button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(message);
              toast.success("Message copied: paste it into an email or a text");
            } catch {
              toast.error("Couldn't copy: your browser blocked the clipboard");
            }
          }}
        >
          <ClipboardCopyIcon />
          Copy message
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
