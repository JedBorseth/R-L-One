import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

export type Whose = "mine" | "everyone";

/** Mine / Everyone, for a list that opens on the viewer's own. */
export function WhoseToggle({
  label,
  whose,
  onChange,
}: {
  readonly label: string;
  /** Null when it is neither: somebody else's are listed. */
  readonly whose: Whose | null;
  readonly onChange: (whose: Whose) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      aria-label={label}
      value={whose ?? ""}
      onValueChange={(v) => {
        if (v === "mine" || v === "everyone") onChange(v);
      }}
    >
      <ToggleGroupItem value="mine" className="h-7 px-2 text-xs">
        Mine
      </ToggleGroupItem>
      <ToggleGroupItem value="everyone" className="h-7 px-2 text-xs">
        Everyone
      </ToggleGroupItem>
    </ToggleGroup>
  );
}
