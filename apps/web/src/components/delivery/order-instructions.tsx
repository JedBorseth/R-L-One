import type { OrderInstructions } from "@rl-one/domain";

/**
 * Orders' special instructions ("before 10, tail lift") for whoever ships or drives them. The
 * order is named only when there are several with instructions.
 */
export function OrderInstructionsText({
  instructions,
  className,
}: {
  readonly instructions: ReadonlyArray<OrderInstructions>;
  readonly className?: string;
}) {
  return instructions.map((i) => (
    <p key={i.orderNo} className={className}>
      {instructions.length > 1 && <span className="font-mono text-xs">{i.orderNo}: </span>}
      <span className="whitespace-pre-line">{i.text}</span>
    </p>
  ));
}

/** Each order's special instructions once, from its lines. */
export const instructionsOf = (
  lines: ReadonlyArray<{ readonly orderNo: number; readonly specialInstructions: string }>,
): ReadonlyArray<OrderInstructions> => {
  const byOrder = new Map(
    lines
      .filter((l) => l.specialInstructions.trim() !== "")
      .map((l) => [l.orderNo, l.specialInstructions.trim()]),
  );
  return [...byOrder].map(([orderNo, text]) => ({ orderNo, text }));
};
