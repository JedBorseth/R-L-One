import { BrandMark } from "./brand";

/** The dark panel beside the sign-in and connect-Claude forms on wide screens. */
export function BrandPanel() {
  return (
    <div className="relative hidden overflow-hidden p-3 lg:block">
      <div className="relative flex h-full flex-col justify-between overflow-hidden rounded-2xl bg-[oklch(0.24_0.02_60)] p-10 text-[oklch(0.96_0.01_75)]">
        {/* Corrugated flute pattern, in the brand amber. */}
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.16]"
          aria-hidden
        >
          <defs>
            <pattern id="flutes" width="28" height="14" patternUnits="userSpaceOnUse">
              <path
                d="M0 7 Q7 0 14 7 T28 7"
                fill="none"
                stroke="oklch(0.75 0.14 60)"
                strokeWidth="1.2"
              />
            </pattern>
            <radialGradient id="fade" cx="80%" cy="10%" r="90%">
              <stop offset="0" stopColor="white" stopOpacity="1" />
              <stop offset="1" stopColor="white" stopOpacity="0" />
            </radialGradient>
            <mask id="fade-mask">
              <rect width="100%" height="100%" fill="url(#fade)" />
            </mask>
          </defs>
          <rect width="100%" height="100%" fill="url(#flutes)" mask="url(#fade-mask)" />
        </svg>
        <div className="absolute -top-32 -right-24 size-96 rounded-full bg-[oklch(0.66_0.15_55)] opacity-25 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <BrandMark className="size-9" />
          <span className="text-lg font-semibold tracking-tight">RL One</span>
        </div>
        <div className="relative max-w-md">
          <p className="text-[2rem] leading-[1.15] font-semibold tracking-[-0.03em]">
            Every quote, job, pallet and invoice in one place.
          </p>
          <p className="mt-4 text-sm text-[oklch(0.8_0.01_75)]">
            The order book, the machine schedule and the stock room for RL Packaging.
          </p>
        </div>
        <div className="relative flex gap-8 text-xs text-[oklch(0.75_0.01_75)]">
          <span>Estimating</span>
          <span>Sales</span>
          <span>Production</span>
          <span>Despatch</span>
          <span>Invoicing</span>
        </div>
      </div>
    </div>
  );
}
