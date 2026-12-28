"use client";

import { createContext, type ReactNode, useContext, useMemo, useState } from "react";

import { ShareModal } from "@/components/dashboard/home/share-modal";
import { usePublicEnv } from "@/components/shared/public-env-provider";
import { useStorefrontUrl } from "@/hooks/use-storefront-url";

interface StoreShareContextValue {
  /** The public address to share; null when there is none yet. */
  url: string | null;
  /** Opens the share sheet: link, WhatsApp, e-mail, SMS and QR code. */
  open: () => void;
}

const StoreShareContext = createContext<StoreShareContextValue | null>(null);

interface StoreShareProviderProps {
  storeSlug: string;
  storeName: string;
  /** A store that came from reeent has no Louez storefront to promote. */
  isFromReeent: boolean;
  /** Its reeent listing, while it is published there. */
  listingUrl: string | null;
  /** The store's logo and colour, for its QR code "à votre image". */
  logoUrl?: string | null;
  accentColor?: string | null;
  children: ReactNode;
}

/**
 * One share sheet for the whole back office: the sidebar's store card, the
 * "Nouvelle réservation" menu and the home all open this one. The address is
 * the store's public page — its Louez storefront, or for a store from reeent
 * its listing there, and nothing to share until that listing is live.
 * Elvis (elvis.13, G10a): a store whose public face is its own website
 * (`NEXT_PUBLIC_WEBSITE_URL`, the switch that also closes the shop pages) shares
 * that address everywhere; without the variable nothing changes.
 */
export const StoreShareProvider = ({
  storeSlug,
  storeName,
  isFromReeent,
  listingUrl,
  logoUrl,
  accentColor,
  children,
}: StoreShareProviderProps) => {
  const { getAbsoluteUrl } = useStorefrontUrl(storeSlug);
  const [isOpen, setIsOpen] = useState(false);
  const { NEXT_PUBLIC_WEBSITE_URL: websiteUrl } = usePublicEnv();
  const configuredWebsiteUrl = websiteUrl?.replace(/\/+$/, "") || null;
  const url = configuredWebsiteUrl ?? (isFromReeent ? listingUrl : getAbsoluteUrl());
  const value = useMemo(() => ({ url, open: () => setIsOpen(true) }), [url]);

  return (
    <StoreShareContext.Provider value={value}>
      {children}
      {url && (
        <ShareModal
          open={isOpen}
          onOpenChange={setIsOpen}
          storeUrl={url}
          storeName={storeName}
          logoUrl={logoUrl}
          accentColor={accentColor}
        />
      )}
    </StoreShareContext.Provider>
  );
};

/** Outside the provider (demos, isolated stories) there is nothing to share. */
export const useStoreShare = (): StoreShareContextValue =>
  useContext(StoreShareContext) ?? { url: null, open: () => undefined };
