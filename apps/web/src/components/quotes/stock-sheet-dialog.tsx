import { stockBoardQuery, stockBoardText } from "@rl-one/domain/quoting";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { StockSheetList, type StockSheetListProps } from "./stock-sheets-card.tsx";

/**
 * The popup picking "Stock sheet" opens on a quote (Trello: "Stock sheet pick requirement"):
 * the same list as the Stock sheets card, every sheet, so the sheet is chosen there and then.
 * Use writes it into the quote and closes; closing without one keeps the typed stock size.
 */
export function StockSheetDialog({
  open,
  onOpenChange,
  onUse,
  closeLabel = "Type a size instead",
  ...props
}: StockSheetListProps & {
  readonly open: boolean;
  /** What closing without a sheet does. */
  readonly closeLabel?: string;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHead title="Choose a stock sheet">
          Full sheets on hand of {stockBoardText(stockBoardQuery(props.board))}
          {props.pieces.length > 0
            ? ", least trim first, with the share of each sheet the job uses."
            : ", most on hand first."}
        </DialogHead>
        <div className="-mx-1 max-h-[60vh] overflow-y-auto px-1">
          <StockSheetList
            {...props}
            onUse={(sheet) => {
              onUse(sheet);
              onOpenChange(false);
            }}
          />
        </div>
        <DialogButtons quiet onCancel={() => onOpenChange(false)} cancel={closeLabel} />
      </DialogContent>
    </Dialog>
  );
}
