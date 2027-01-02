import { Button } from "@/components/ui/button";

/** What a plain `DataTable` and the list one look like. */
export const tableClass =
  "w-full caption-bottom border-separate border-spacing-0 text-sm compact:text-[13px]";

export const headClass =
  "text-muted-foreground bg-muted/40 h-(--row-head-h) border-y px-(--row-px) text-xs font-medium whitespace-nowrap first:rounded-l-md first:border-l first:pl-(--row-px-edge) last:rounded-r-md last:border-r last:pr-(--row-px-edge) compact:border-r compact:border-foreground/15 compact:bg-muted compact:text-foreground/75 compact:first:rounded-l-none compact:last:rounded-r-none";

/** In compact view every cell is ruled off, like the grids staff used in OrderlineBOX. */
export const cellClass =
  "border-b border-border/70 px-(--row-px) whitespace-nowrap first:pl-(--row-px-edge) last:pr-(--row-px-edge) compact:border-r compact:border-foreground/15 compact:first:border-l";

/** The note under a table that left columns out to fit the screen. */
export const LeftOut = ({
  names,
  onShow,
}: {
  readonly names: ReadonlyArray<string>;
  readonly onShow: () => void;
}) => (
  <p className="text-muted-foreground mt-2 flex flex-wrap items-center gap-x-2 text-xs print:hidden">
    <span>Left out to fit the screen: {names.join(", ")}</span>
    <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={onShow}>
      Show them
    </Button>
  </p>
);
