import { type ComponentProps, useState } from "react";
import { Button } from "@/components/ui/button";
import { StockSheetDialog } from "../stock-sheets-card.tsx";

/** The popup that picks a stock sheet: what opens it, its usual button and the popup itself. */
export function useStockSheetDialog(
  props: Omit<ComponentProps<typeof StockSheetDialog>, "open" | "onOpenChange">,
) {
  const [open, setOpen] = useState(false);
  const choose = () => setOpen(true);
  return {
    pieces: props.pieces,
    choose,
    button: (
      <Button variant="outline" size="sm" onClick={choose}>
        Choose from stock…
      </Button>
    ),
    dialog: <StockSheetDialog open={open} onOpenChange={setOpen} {...props} />,
  };
}
