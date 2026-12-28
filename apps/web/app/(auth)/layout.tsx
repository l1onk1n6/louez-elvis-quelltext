import type { Metadata } from "next";
import { Suspense } from "react";

import { GraphicalEditorRoot } from "@/graphical/editor-root";

import { AuthLayoutContent } from "./auth-layout-content";

export const metadata: Metadata = {
  manifest: "/manifest-elvis-verwaltung.webmanifest",
  appleWebApp: {
    capable: true,
    title: "Elvis Verwaltung",
    statusBarStyle: "default",
  },
icons: {
    icon: [{ url: "/icons/elvis-verwaltung-192.png", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/icons/elvis-verwaltung-apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
    shortcut: "/icons/elvis-verwaltung-192.png",
  },
};

// Session and referral state must resolve before the auth flow can render.
export const instant = false;

const AuthLayout = ({ children }: { children: React.ReactNode }) => {
  return (
    <Suspense fallback={null}>
      {/* The Graphical editor, in development only (graphical/editor-root.tsx). */}
      <GraphicalEditorRoot>
        <AuthLayoutContent>{children}</AuthLayoutContent>
      </GraphicalEditorRoot>
    </Suspense>
  );
};

export default AuthLayout;
