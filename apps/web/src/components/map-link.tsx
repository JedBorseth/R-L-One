import type { ReactNode } from "react";

/** An address that opens in Google Maps, which on a phone is the way there. */
export function MapLink({
  lines,
  children,
}: {
  /** The address to look for: its lines, then the city, province and postal code. */
  readonly lines: ReadonlyArray<string>;
  readonly children: ReactNode;
}) {
  return (
    <a
      href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(lines.join(", "))}`}
      target="_blank"
      rel="noreferrer"
      title="Open in Google Maps"
      className="block w-fit underline-offset-4 hover:underline"
    >
      {children}
    </a>
  );
}
