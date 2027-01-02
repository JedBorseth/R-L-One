import { type ComponentProps, useState } from "react";
import { Button } from "@/components/ui/button";
import { StockSheetDialog } from "../stock-sheet-dialog.tsx";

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
