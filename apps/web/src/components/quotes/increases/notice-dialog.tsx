import type { PriceIncrease, PriceIncreaseCustomer } from "@rl-one/domain";
import { CopyIcon, PrinterIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { SelectInput } from "@/components/quotes/fields";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { todayIso } from "@/lib/format";
import { longDate, pctText } from "./increase-meta";

const COMPANY = "RL Packaging";

/** The customer notice: the increase % and when it starts. Never costs or margins. */
export const noticeText = (
  increase: PriceIncrease,
  customer: PriceIncreaseCustomer,
  signedBy: string,
): string =>
  [
    longDate(todayIso()),
    "",
    customer.customerName ?? customer.customerCode,
    "",
    `Price adjustment effective ${longDate(increase.effectiveDate)}`,
    "",
    "Hello,",
    "",
    `Thank you for your business with ${COMPANY}. We are writing to let you know about a price adjustment on your orders.`,
    "",
    "Over the past year our corrugated board suppliers have raised their prices, and costs for labour, freight and other materials have gone up as well. We have held our prices as long as we could and kept this change as small as possible.",
    "",
    `Starting ${longDate(increase.effectiveDate)}, prices on your items will increase by ${pctText(customer.pct)}. Orders we receive before that date will be billed at your current pricing.`,
    "",
    "If you have any questions, or would like to talk about order quantities or scheduling that could help offset the change, please give us a call.",
    "",
    "We appreciate working with you.",
    "",
    signedBy,
    COMPANY,
  ].join("\n");

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Prints letters in a new window, one per page, without the app around them. */
const printLetters = (title: string, letters: ReadonlyArray<string>) => {
  const w = window.open("", "_blank", "width=800,height=900");
  if (!w) {
    toast.error("Allow pop-ups for this site to print the notices");
    return;
  }
  const pages = letters
    .map((l) => `<section>${escapeHtml(l).replace(/\n/g, "<br>")}</section>`)
    .join("");
  w.document.write(`<!doctype html><html><head><title>${escapeHtml(title)}</title><style>
    body{font:12pt/1.5 Inter,system-ui,sans-serif;color:#111;margin:0}
    section{padding:1in;max-width:6.5in;page-break-after:always;break-after:page}
    section:last-child{page-break-after:auto;break-after:auto}
  </style></head><body>${pages}</body></html>`);
  w.document.close();
  w.focus();
  w.print();
};

/**
 * Customer notices for an increase: pick a customer to read, copy or print their letter, or
 * print one for every customer whose prices go up.
 */
export function NoticeDialog({
  increase,
  open,
  onOpenChange,
  signedBy,
}: {
  readonly increase: PriceIncrease;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly signedBy: string;
}) {
  const raised = increase.customers.filter((c) => c.pct > 0);
  const [code, setCode] = useState(raised[0]?.customerCode ?? "");
  const customer = raised.find((c) => c.customerCode === code) ?? raised[0];
  const text = customer ? noticeText(increase, customer, signedBy) : "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Customer notices</DialogTitle>
          <DialogDescription>
            A letter for each customer whose prices go up: the increase and when it starts.
          </DialogDescription>
        </DialogHeader>
        {raised.length === 0 ? (
          <p className="text-muted-foreground text-sm">No customer's prices go up.</p>
        ) : (
          <div className="space-y-3">
            <SelectInput
              label="Customer"
              value={customer?.customerCode ?? ""}
              onChange={setCode}
              options={raised.map((c) => ({
                value: c.customerCode,
                label: `${c.customerName ?? c.customerCode} (${pctText(c.pct)})`,
              }))}
            />
            <div className="bg-muted max-h-[50vh] overflow-y-auto rounded-lg p-4 text-sm leading-relaxed whitespace-pre-wrap">
              {text}
            </div>
          </div>
        )}
        <DialogFooter className="gap-2">
          <Button
            variant="outline"
            disabled={raised.length === 0}
            onClick={() =>
              printLetters(
                `${increase.name}: customer notices`,
                raised.map((c) => noticeText(increase, c, signedBy)),
              )
            }
          >
            <PrinterIcon />
            Print all ({raised.length})
          </Button>
          <Button
            variant="outline"
            disabled={!customer}
            onClick={() =>
              navigator.clipboard
                .writeText(text)
                .then(() => toast.success("Notice copied"))
                .catch(() => toast.error("Couldn't copy the notice"))
            }
          >
            <CopyIcon />
            Copy
          </Button>
          <Button
            disabled={!customer}
            onClick={() =>
              customer &&
              printLetters(`${increase.name}: ${customer.customerName ?? customer.customerCode}`, [
                text,
              ])
            }
          >
            <PrinterIcon />
            Print
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
