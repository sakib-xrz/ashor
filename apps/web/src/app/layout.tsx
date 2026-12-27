import "@fontsource-variable/anek-latin/standard.css";
import "@fontsource-variable/anek-bangla/standard.css";
import type { Metadata, Viewport } from "next";
import { SiteHeader } from "@/components/site-header";
import { Providers } from "./providers";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Ashor", template: "%s | Ashor" },
  description: "Choose your own seats for live events in Bangladesh.",
};
export const viewport: Viewport = { themeColor: "#d9eadf" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="flex min-h-dvh flex-col antialiased">
        <a href="#content" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-card focus:p-3">
          Skip to content
        </a>
        <Providers>
          <SiteHeader />
          <main id="content" className="flex-1">
            {children}
          </main>
        </Providers>
      </body>
    </html>
  );
}
