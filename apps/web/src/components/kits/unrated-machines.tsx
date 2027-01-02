/** Why a kit's assembly labour is nothing, or less than it takes: machines Setup has no rate for. */
export function UnratedMachines({ machines }: { readonly machines: ReadonlyArray<string> }) {
  if (machines.length === 0) return null;
  return (
    <p className="text-warning-ink text-xs">
      {`No labour rate in Setup › Machines for ${machines.join(", ")}, so that labour counts as nothing here. An item made from a quote has that quote's labour in its price breaks.`}
    </p>
  );
}
