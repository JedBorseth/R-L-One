import { type Ref, useEffect, useImperativeHandle, useRef } from "react";
import { Button } from "@/components/ui/button";

export interface SignaturePadHandle {
  /** The signature as drawn, or null while the pad is empty. */
  readonly canvas: () => HTMLCanvasElement | null;
  readonly clear: () => void;
}

/**
 * A pad to sign on with a finger or stylus. The canvas keeps its drawing at the device's
 * pixel ratio so the signature stays sharp on the receipt.
 */
export function SignaturePad({
  ref,
  onInk,
  label = "Signature",
}: {
  readonly ref: Ref<SignaturePadHandle>;
  readonly onInk: (hasInk: boolean) => void;
  readonly label?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inked = useRef(false);
  const drawing = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = window.devicePixelRatio || 1;
    // Its size as laid out: a dialog still zooming in would measure smaller.
    canvas.width = Math.round(canvas.clientWidth * ratio);
    canvas.height = Math.round(canvas.clientHeight * ratio);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#111";
  }, []);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const { clientLeft, clientTop } = e.currentTarget;
    return { x: e.clientX - rect.left - clientLeft, y: e.clientY - rect.top - clientTop };
  };

  const clear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
    }
    inked.current = false;
    onInk(false);
  };

  useImperativeHandle(ref, () => ({
    canvas: () => (inked.current ? canvasRef.current : null),
    clear,
  }));

  return (
    <div className="grid gap-2">
      <canvas
        ref={canvasRef}
        aria-label={`${label}: sign with a finger or stylus`}
        className="bg-background h-44 w-full touch-none rounded-lg border-2 border-dashed"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const ctx = e.currentTarget.getContext("2d");
          if (!ctx) return;
          drawing.current = true;
          const { x, y } = point(e);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + 0.1, y + 0.1);
          ctx.stroke();
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = e.currentTarget.getContext("2d");
          if (!ctx) return;
          const { x, y } = point(e);
          ctx.lineTo(x, y);
          ctx.stroke();
          if (!inked.current) {
            inked.current = true;
            onInk(true);
          }
        }}
        onPointerUp={() => {
          drawing.current = false;
        }}
        onPointerCancel={() => {
          drawing.current = false;
        }}
      />
      <div>
        <Button type="button" variant="outline" size="sm" onClick={clear}>
          Clear signature
        </Button>
      </div>
    </div>
  );
}
