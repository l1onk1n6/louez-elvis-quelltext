import { cn } from "@louez/utils";

import { isPixmaticAnnouncement, type WhatsNewAnnouncement } from "@/lib/whats-new.constants";

/**
 * pixmatic brand values, measured on pixmatic.ch: yellow #E8D400, tint at 10 %,
 * tint border at 30 %, ink #13131f. Yellow never carries text on the light
 * dashboard (1.4:1 on white); there the ink sits on the tint. Only the dark mode
 * prints the yellow itself, on a near-black ground.
 */
export const PIXMATIC_ACCENT_RAIL_CLASS =
  "before:pointer-events-none before:absolute before:inset-y-4 before:left-1 before:w-0.5 before:rounded-full before:bg-[#E8D400] before:content-['']";

interface WhatsNewPublisherBadgeProps {
  announcement: Pick<WhatsNewAnnouncement, "publisher">;
  className?: string;
}

/** Renders nothing for Louez upstream entries. */
export const WhatsNewPublisherBadge = ({ announcement, className }: WhatsNewPublisherBadgeProps) => {
  if (!isPixmaticAnnouncement(announcement)) return null;

  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md border px-1.5 py-0.5 text-xs leading-none font-semibold",
        "border-[rgba(232,212,0,0.30)] bg-[rgba(232,212,0,0.10)] text-[#13131f]",
        "dark:text-[#E8D400]",
        className,
      )}
      data-publisher="pixmatic"
    >
      pixmatic
    </span>
  );
};
