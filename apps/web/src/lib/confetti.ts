import { toast } from "sonner";

export type Celebration = "confetti" | "boxes" | "rolo";

/** What someone who has asked for reduced motion sees instead: nothing that moves across the screen. */
const stillVersion: Record<Celebration, string> = {
  confetti: "🎉 Hooray!",
  boxes: "📦 Boxes!",
  rolo: "🍫 Rolo!",
};

/** Draws over everything, dialogs included. */
const zIndex = 100;

/** Counts celebrations, so a clean-up never cuts short one that started after it. */
let started = 0;

/** Plays a celebration over the whole page. The library loads on first use. */
export const celebrate = async (celebration: Celebration) => {
  const run = ++started;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    // They asked for it, so they still get something.
    toast(stillVersion[celebration]);
    return;
  }
  try {
    if (celebration === "rolo") {
      const { danceRolo } = await import("./rolo/show");
      return await danceRolo();
    }
    const { default: confetti } = await import("canvas-confetti");
    switch (celebration) {
      case "confetti": {
        // From both bottom corners.
        const burst = { particleCount: 120, spread: 70, startVelocity: 60, zIndex };
        void confetti({ ...burst, angle: 60, origin: { x: 0, y: 0.9 } });
        void confetti({ ...burst, angle: 120, origin: { x: 1, y: 0.9 } });
        return;
      }
      case "boxes": {
        // A few at a time from all along the top for a few seconds, falling fast and
        // upright: tumbling squashes the emoji until it no longer reads as a box.
        const scalar = 5;
        const box = confetti.shapeFromText({ text: "📦", scalar });
        const until = Date.now() + 4000;
        const drop = () => {
          void confetti({
            shapes: [box],
            scalar,
            flat: true,
            particleCount: 7,
            angle: 270,
            spread: 40,
            startVelocity: 20,
            gravity: 2.5,
            drift: Math.random() - 0.5,
            ticks: 250,
            origin: { x: Math.random(), y: -0.05 },
            zIndex,
          });
          if (Date.now() < until) window.setTimeout(drop, 70);
        };
        drop();
        // Boxes live for a number of frames, so on a slow computer they would hang around long
        // after the rain stops. Clear the last of them by the clock instead.
        window.setTimeout(() => {
          if (run === started) confetti.reset();
        }, 8000);
        return;
      }
    }
  } catch {
    toast.error("Couldn't load the celebration");
  }
};
