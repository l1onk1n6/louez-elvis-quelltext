import type { ReactNode } from "react";

import { requireMenuAccess } from "@/lib/menu-guard";

// Elvis: Menuerechte serverseitig (lib/menu-guard.ts).
export default async function MenuGuardedLayout({ children }: { children: ReactNode }) {
  await requireMenuAccess("reservations", "quotes");
  return children;
}
