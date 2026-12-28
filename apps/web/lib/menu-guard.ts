import "server-only";

import { redirect } from "next/navigation";

import { hasMenuAccess } from "@/lib/store-context";

/**
 * Elvis: Seitensperre nach Menuerechten (packages/utils menu-access). Steht in
 * den Abschnitts-Layouts des Dashboards, damit eine direkt eingegebene
 * Adresse nicht weiter reicht als die Seitenleiste. Die Daten selbst sperren
 * die Prozeduren (packages/api platform/menu-access.ts).
 */
export async function requireMenuAccess(...menuKeys: string[]): Promise<void> {
  if (!(await hasMenuAccess(...menuKeys))) redirect("/dashboard");
}
