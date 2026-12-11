import { RegistryProvider } from "@effect/atom-react";
import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider, themeInitScript } from "@/lib/theme";
import styles from "../styles.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "RL One" },
    ],
    links: [
      { rel: "stylesheet", href: styles },
      {
        rel: "icon",
        type: "image/svg+xml",
        href: `data:image/svg+xml,${encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#d0782f"/><path d="M8 12.5 16 8l8 4.5v9L16 26l-8-4.5v-9ZM8 12.5 16 17l8-4.5M16 17v9" fill="none" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>',
        )}`,
      },
    ],
    scripts: [{ children: themeInitScript }],
  }),
  component: RootComponent,
});

function RootComponent() {
  return (
    <Document>
      <ThemeProvider>
        {/* One atom registry for the app; every AtomRpc query resolves here. */}
        <RegistryProvider>
          <TooltipProvider delayDuration={300}>
            <Outlet />
            <Toaster position="bottom-right" />
          </TooltipProvider>
        </RegistryProvider>
      </ThemeProvider>
    </Document>
  );
}

function Document({ children }: Readonly<{ children: ReactNode }>) {
  return (
    // The theme script sets `class="dark"` before hydration.
    <html lang="en" suppressHydrationWarning>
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
