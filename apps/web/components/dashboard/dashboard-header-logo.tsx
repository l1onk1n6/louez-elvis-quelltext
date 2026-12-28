"use client";

import { useState } from "react";

import Image from "next/image";

import { LogoIcon } from "@louez/ui";

import { canOptimizeImage } from "@/lib/storage/image-optimizer";

/**
 * Elvis (elvis.15): the phone header's mark is the store's own logo, at the
 * header mark's height (26 px), as wide as the logo's proportions ask, at most
 * twice as wide as high so a wide oval stays legible. The monogram tile only
 * without a logo, or when the logo fails to load.
 */
export const DashboardHeaderLogo = ({ logoUrl }: { logoUrl: string | null }) => {
  const [failed, setFailed] = useState(false);
  // Width in px of the 26-px-high box: square until the logo tells its ratio.
  const [width, setWidth] = useState(26);

  if (!logoUrl || failed) {
    return <LogoIcon size={26} className="size-[26px]" />;
  }

  return (
    <span
      data-header-logo=""
      className="relative block h-[26px] shrink-0 overflow-hidden"
      style={{ width }}
    >
      <Image
        src={logoUrl}
        unoptimized={!canOptimizeImage(logoUrl)}
        alt=""
        fill
        sizes="104px"
        className="object-contain"
        onLoad={(event) => {
          const { naturalWidth: w, naturalHeight: h } = event.currentTarget;
          if (h > 0) setWidth(Math.round(Math.min(52, Math.max(26, (26 * w) / h))));
        }}
        onError={() => setFailed(true)}
      />
    </span>
  );
};
