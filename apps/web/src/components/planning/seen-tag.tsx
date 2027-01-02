import type { SeenAs } from "./seen-steps";

export function SeenTag({ as }: { readonly as: SeenAs }) {
  if (as === "seen") return null;
  return (
    <span
      title={
        as === "new"
          ? "Planned since you opened this, so it is not ticked"
          : "Moved since you opened this, so it is not ticked"
      }
      className="bg-info-soft text-info-ink rounded px-1 text-[10px] font-semibold uppercase"
    >
      {as === "new" ? "New" : "Moved"}
    </span>
  );
}
