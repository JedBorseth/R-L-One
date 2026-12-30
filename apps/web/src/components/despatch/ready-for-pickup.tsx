import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { CompanySettings, DespatchDetail } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ClipboardCopyIcon, Loader2Icon, PackageCheckIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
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
import { companySettingsAtom } from "@/rpc/invoices";

/** What to tell the customer, to paste into an email or a text, or read out. */
export const pickupMessage = (d: DespatchDetail, company: CompanySettings | null): string => {
  const pos = [...new Set(d.lines.map((l) => l.customerPo).filter((po) => po !== ""))];
  return [
    `Your order${pos.length === 0 ? "" : ` (PO ${pos.join(", ")})`} is ready for pickup.`,
    "",
    ...d.lines.map((l) => `- ${qty(l.quantity)} × ${l.customerRef || l.partNo} ${l.description}`),
    "",
    ...(d.palletCount === null ? [] : [`${d.palletCount} pallet${d.palletCount === 1 ? "" : "s"}`]),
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
 * the staff who look after the customer; the customer is told by a person, with the message
 * here to copy. RL One emails customers nothing about a pickup.
 */
export function ReadyForPickup({ despatch: d }: { readonly despatch: DespatchDetail }) {
  const { canCall, can } = useAccess();
  const setReady = useAtomSet(setReadyForPickupAtom, { mode: "promiseExit" });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (d.status !== "confirmed" || d.deliveryMethod !== "pickup" || d.delivery !== null) return null;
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
      <Dialog open={open} onOpenChange={setOpen}>
        {open && <PickupMessage despatch={d} />}
      </Dialog>
    </section>
  );
}

function PickupMessage({ despatch: d }: { readonly despatch: DespatchDetail }) {
  const company = AsyncResult.getOrElse(useAtomValue(companySettingsAtom), () => null);
  // Until it is typed over, it follows the company's details as they load.
  const [typed, setTyped] = useState<string | null>(null);
  const message = typed ?? pickupMessage(d, company);
  const contact = [
    d.deliveryAddress?.contactName,
    d.proofEmailing.recipient,
    d.deliveryAddress?.phone || d.invoiceAddress.phone,
  ].filter(Boolean);
  return (
    <DialogContent className="sm:max-w-lg" dirty={typed !== null}>
      <DialogHeader>
        <DialogTitle>Tell {d.customerName} it is ready</DialogTitle>
        <DialogDescription>
          RL One does not email the customer about pickups. Copy this and send it, or phone them.
        </DialogDescription>
      </DialogHeader>
      <p className="text-sm">
        {contact.length > 0
          ? `Contact: ${contact.join(" · ")}`
          : "No contact on the delivery address or the order."}
      </p>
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
