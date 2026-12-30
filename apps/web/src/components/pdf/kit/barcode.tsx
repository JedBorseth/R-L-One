import { Rect, Svg } from "@react-pdf/renderer";
import { code128Bars } from "@/lib/barcode";

/** Bar height in modules, as `Barcode` in components/print/print-page.tsx draws it. */
const MODULES = 48;

/**
 * A Code 128 barcode of `value` as vectors, stretched to `width` × `height` points, with no
 * text under it: the same bars as the screen's `Barcode` (lib/barcode.ts).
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
  return (
    <Svg
      width={width}
      height={height}
      viewBox={`0 0 ${total} ${MODULES}`}
      preserveAspectRatio="none"
    >
      {bars.map(([x, w]) => (
        <Rect key={x} x={x} y={0} width={w} height={MODULES} fill="#000000" />
      ))}
    </Svg>
  );
}
