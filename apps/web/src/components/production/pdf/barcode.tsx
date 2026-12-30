import { Rect, Svg } from "@react-pdf/renderer";
import { code128Bars } from "@/lib/barcode";

/**
 * A Code 128 barcode of `value` as PDF vector bars, from the same encoder the web `Barcode`
 * uses (lib/barcode.ts): the bars stretch to `width` × `height` points, quiet zones included,
 * as the web one's `preserveAspectRatio="none"` does.
 */
export function PdfBarcode({
  value,
  width,
  height,
}: {
  readonly value: string;
  readonly width: number;
  readonly height: number;
}) {
  const { bars, total } = code128Bars(value);
  const modules = 48;
  return (
    <Svg
      width={width}
      height={height}
      viewBox={`0 0 ${total} ${modules}`}
      preserveAspectRatio="none"
    >
      <Rect x={0} y={0} width={total} height={modules} fill="#ffffff" />
      {bars.map(([x, w]) => (
        <Rect key={x} x={x} y={0} width={w} height={modules} fill="#000000" />
      ))}
    </Svg>
  );
}
