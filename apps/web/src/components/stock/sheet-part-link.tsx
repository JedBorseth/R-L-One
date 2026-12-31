import { PartLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { describePartNo } from "@/lib/units";

/**
 * A row's part, linked to its page. Board reads as its grade and sheet size in inches, not the
 * sixteenths of its part number, which is in the tooltip (and what the CSV holds).
 */
export function SheetPartLink({
  part,
}: {
  readonly part: { readonly partId: number | null; readonly partNo?: string | null };
}) {
  const { partId, partNo } = part;
  if (partId === null) return <OneLine text={partNo} />;
  return (
    <OneLine text={partNo ?? String(partId)} className="max-w-60">
      <PartLink partId={partId}>{partNo ? describePartNo(partNo) : partId}</PartLink>
    </OneLine>
  );
}
