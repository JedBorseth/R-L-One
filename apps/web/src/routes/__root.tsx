import interLatin from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url";
import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { brandMarkSvg } from "@/components/app/brand-mark";
import { servedDay } from "@/lib/served-day";
import { ThemeProvider, themeInitScript } from "@/lib/theme";
import { getAppName } from "@/server/app-name";
import styles from "../styles.css?url";

export const Route = createRootRoute({
  loader: () => getAppName(),
  // The same for the whole visit, so going from page to page never asks again.
  staleTime: Number.POSITIVE_INFINITY,
  // Every page: no other site may show RL One in a frame (RL One's own file previews may),
  // and the browser never guesses a type the server didn't send.
  headers: () => ({
    "Content-Security-Policy": "frame-ancestors 'self'",
    "X-Frame-Options": "SAMEORIGIN",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  }),
  head: ({ loaderData: appName = "RL One" }) => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: appName },
      // Installed as an app (docs/notifications.md): its window's colour and the iPhone's
      // Home Screen name.
      { name: "theme-color", content: "#ffffff" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: appName },
      { name: "apple-mobile-web-app-status-bar-style", content: "default" },
    ],
    links: [
      { rel: "stylesheet", href: styles },
      // The body font, so text does not wait for the stylesheet to be parsed to fetch it.
      {
        rel: "preload",
        href: interLatin,
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous",
      },
      {
        rel: "icon",
        type: "image/svg+xml",
        href: `data:image/svg+xml,${encodeURIComponent(brandMarkSvg)}`,
      },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/icons/apple-touch-icon.png" },
    ],
    scripts: [{ children: themeInitScript }],
  }),
  component: RootComponent,
});

function RootComponent() {
  return (
    <Document>
      <ThemeProvider>
        <Outlet />
      </ThemeProvider>
    </Document>
  );
}

function Document({ children }: Readonly<{ children: ReactNode }>) {
  return (
    // The theme script sets `class="dark"` before hydration.
    <html lang="en" data-today={servedDay()} suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body className="min-h-screen">
        {children}
        <Scripts />
      </body>
    </html>
  );
}
