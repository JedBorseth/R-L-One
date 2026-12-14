/*
 * The arrow of R&L Packaging's logo (see brand.tsx). On its own so the root route can build
 * the favicon without bundling the whole logo into the entry chunk.
 */

export const LOGO_RED = "#ee0000";

/** The arrow pieces that are black in the artwork. */
export const MARK_DARK =
  "M84.36 54.19L124.96 54.19L200.55 127.16L160.14 127.16ZM51.99 95.2L92.8 95.2L107.57 109.97L87.07 130.48ZM91.39 133.59L132 133.59L141.75 143.34L122.05 163.04Z";

/** The arrow pieces that are red in the artwork. */
export const MARK_RED =
  "M199.85 130L159.24 130L83.65 202.97L124.06 202.97ZM125.16 97.21L145.27 117.31L131.2 131.18L89.38 131.18ZM88.04 132.51L108.14 152.61L94.07 166.48L52.25 166.48Z";

/** The arrow as a standalone SVG document, for the favicon; the black turns white in dark tab bars. */
export const brandMarkSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="51.9 54.1 148.8 148.8"><style>path.d{fill:#000}@media (prefers-color-scheme:dark){path.d{fill:#fff}}</style><path class="d" d="${MARK_DARK}"/><path fill="${LOGO_RED}" d="${MARK_RED}"/></svg>`;
