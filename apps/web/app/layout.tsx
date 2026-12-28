import { isLocale, defaultLocale } from "@/i18n/config";
import { cookies, headers } from "next/headers";
import { DEMO_LOCALE_HEADER, DEMO_ROUTE_HEADER } from "@/lib/landing-demos/policy";
import { isDemoRequest } from "@/lib/demo/demo-request";
import type { Metadata } from "next";
import dynamic from "next/dynamic";
import { connection } from "next/server";
import { getLocale } from "next-intl/server";

import { NuqsAdapter } from "nuqs/adapters/next/app";

import { AnchoredToastProvider, ToastProvider } from "@louez/ui";

import { EvlogProvider } from "@/components/evlog-provider";
import { InstanceProvider } from "@/components/instance-provider";
import { MarketingTrackers } from "@/components/marketing-trackers";
import { PostHogBootstrap } from "@/components/shared/posthog-bootstrap";
import { PublicEnvProvider } from "@/components/shared/public-env-provider";

import { getPublicEnv } from "@/env";
import { getInstanceConfig } from "@/lib/deployment";
import { ORPCProvider } from "@/lib/orpc/provider";
import { NO_INDEX_ROBOTS, isSearchIndexingEnabled } from "@/lib/search-indexing";
import { clientTrackingFor } from "@/lib/util.client-tracking";


import "./globals.css";

// Development only: `?statuts=<id>` swaps the reservation status palette app-wide
// (components/dev/status-palette-switcher.tsx). The condition is folded at build time, so
// neither the component nor its stylesheet reaches a production bundle.
const StatusPaletteSwitcher =
  process.env.NODE_ENV === "development"
    ? dynamic(() =>
        import("@/components/dev/status-palette-switcher").then(
          (loaded) => loaded.StatusPaletteSwitcher,
        ),
      )
    : null;

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const instant = false;

const baseMetadata: Metadata = {
  title: {
    default: "Elvis Vermietung",
    template: `%s | Elvis Vermietung`,
  },
  // Marke statt Herstellertext: die fr.json-Zeile liess jede Seite ohne
  // eigene Beschreibung franzoesisch erscheinen (gemessen 30.11.2026).
  description:
    "Lieferwagen, PKW und Anhänger mieten bei Elvis Balic Vermietung in Lüchingen — Region St. Gallen, Rheintal.",
icons: {
    icon: [{ url: "/icons/elvis-kunden-192.png", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/icons/elvis-kunden-apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
    shortcut: "/icons/elvis-kunden-192.png",
  },
};

// Read at request time, so the prebuilt image honors LOUEZ_SEARCH_INDEXING. A page
// that sets its own robots (lib/seo.tsx) applies the switch itself.
export async function generateMetadata(): Promise<Metadata> {
  await connection();
  if (isSearchIndexingEnabled()) return baseMetadata;
  return { ...baseMetadata, robots: NO_INDEX_ROBOTS };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Instance capabilities are injected into the prebuilt Docker image at
  // runtime. Without this request boundary, Cache Components can freeze the
  // build host's default LOUEZ_MODE into the static shell and hydrate the
  // client with the wrong deployment mode.
  await connection();
  const requestHeaders = await headers();
  const isPublicDemo = requestHeaders.get(DEMO_ROUTE_HEADER) === "1";
  const browserDemo = requestHeaders.get(DEMO_ROUTE_HEADER) === "browser";
  const inDemoStore =
    browserDemo || (await isDemoRequest({ headers: requestHeaders, cookies: await cookies() }));
  const tracking = clientTrackingFor({ headers: requestHeaders, isPublicDemo, inDemoStore });
  const instanceConfig = getInstanceConfig();
  const publicEnv = getPublicEnv();
  // Drives the document language for screen readers and translation tools.
  const demoLocale = requestHeaders.get(DEMO_LOCALE_HEADER);
  const locale = isPublicDemo
    ? isLocale(demoLocale)
      ? demoLocale
      : defaultLocale
    : await getLocale();

  const app = (
    <ORPCProvider>
      <ToastProvider position="top-center">
        <AnchoredToastProvider>{children}</AnchoredToastProvider>
      </ToastProvider>
    </ORPCProvider>
  );

  return (
    <>
      {/* {process.env.NODE_ENV === 'development' && <Agentation />} */}

      <html lang={locale} suppressHydrationWarning className="overscroll-none">
        {tracking.marketingTrackers && <MarketingTrackers />}

        <head>
          <link
            rel="preload"
            href="/fonts/Inter-4.1/web/InterVariable.woff2"
            as="font"
            type="font/woff2"
            crossOrigin="anonymous"
          />
        </head>
        <body className="font-body antialiased">
          <PublicEnvProvider config={publicEnv}>
            {isPublicDemo ? (
              children
            ) : (
              <>
                {tracking.productAnalytics && <PostHogBootstrap />}
                <InstanceProvider config={instanceConfig}>
                  <NuqsAdapter>
                    {tracking.productAnalytics ? <EvlogProvider>{app}</EvlogProvider> : app}
                  </NuqsAdapter>
                </InstanceProvider>
              </>
            )}
          </PublicEnvProvider>
          {StatusPaletteSwitcher && <StatusPaletteSwitcher />}
        </body>
      </html>
    </>
  );
}
