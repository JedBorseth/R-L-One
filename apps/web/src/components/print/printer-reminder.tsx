import { PrinterIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PRINTER_USE_LABEL, type PrinterUse, usePreferredPrinter } from "@/lib/printers";
import { cn } from "@/lib/utils";

/**
 * Beside a print page's Print button: the printer this device prints `use` to, to pick in the
 * print window (a web page can't pick it itself), and a way to set or change it. Screen only.
 */
export function PrinterReminder({
  use,
  className,
}: {
  readonly use: PrinterUse;
  readonly className?: string;
}) {
  const [printer, setPrinter] = usePreferredPrinter(use);
  const [draft, setDraft] = useState(printer ?? "");
  const [open, setOpen] = useState(false);
  const id = `printer-${use}`;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setDraft(printer ?? "");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          data-testid="printer-reminder"
          className={cn("max-w-72 justify-start", !printer && "text-muted-foreground", className)}
        >
          <PrinterIcon />
          <span className="truncate">
            {printer ? (
              <>
                Pick <span className="font-semibold">{printer}</span>
              </>
            ) : (
              "Set this device's printer"
            )}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-3">
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            setPrinter(draft);
            setOpen(false);
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor={id}>Printer for {PRINTER_USE_LABEL[use]} on this device</Label>
            <Input
              id={id}
              value={draft}
              maxLength={80}
              placeholder="As the print window names it"
              onChange={(event) => setDraft(event.target.value)}
            />
            <p className="text-muted-foreground text-xs">
              Remembered in this browser. Pick it in the print window; to print another time to
              another printer, just pick that one there.
            </p>
          </div>
          <div className="flex justify-end gap-2">
            {printer && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setPrinter(null);
                  setOpen(false);
                }}
              >
                Forget
              </Button>
            )}
            <Button type="submit">Save</Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
