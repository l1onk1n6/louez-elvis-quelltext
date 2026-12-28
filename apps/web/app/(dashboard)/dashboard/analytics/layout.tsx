import { AnalyticsLayoutContent } from "@/app/(dashboard)/dashboard/analytics/analytics-layout-content";

import { requireMenuAccess } from "@/lib/menu-guard";

import { ExploreWithAi } from "./explore-with-ai";
import { UnifiedPeriodFilter } from "./unified-period-filter";

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const instant = false;

/**
 * Header shared by the analytics sub-pages (sales, traffic): the title and the
 * period filter stay put while only the section below swaps.
 */
export default async function AnalyticsLayout({ children }: { children: React.ReactNode }) {
  // Elvis: Menuerechte serverseitig (lib/menu-guard.ts).
  await requireMenuAccess("analytics");
  return (
    <AnalyticsLayoutContent
      periodFilter={
        // The assistant's door first, then the period it will read.
        <div className="flex flex-wrap items-center gap-m">
          <ExploreWithAi />
          <UnifiedPeriodFilter className="shrink-0 max-md:flex-1" />
        </div>
      }
    >
      {children}
    </AnalyticsLayoutContent>
  );
}
