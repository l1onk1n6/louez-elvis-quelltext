"use server";

import { revalidatePath } from "next/cache";

import { buildRateLimitKey, checkRateLimit } from "@/lib/customer-auth/rate-limit";
import { hashCustomerIntakeToken } from "@/lib/customer-intake/security";
import { log } from "@/lib/evlog";
import { submitCustomerReturn, type CustomerReturnInput } from "@/lib/reservations/customer-return.server";
import { isReturnLinkTokenShape } from "@/lib/reservations/return-link-model";

/**
 * Elvis (elvis.19): Abschluss der Rueckgabe durch den Kunden per Link. Die Arbeit macht
 * lib/reservations/customer-return.server.ts; hier nur die Bremse gegen wiederholtes
 * Abschicken (Speicher-Bremse wie das Kontaktformular: 10 Versuche je 15 Minuten und Link).
 */
export async function submitReturnLink(storeSlug: string, token: string, input: CustomerReturnInput) {
  if (!isReturnLinkTokenShape(token)) return { error: "Ungültiger Link." };
  const decision = checkRateLimit("returnLink", buildRateLimitKey(String(storeSlug), hashCustomerIntakeToken(token)));
  if (!decision.allowed) return { error: "Zu viele Versuche. Bitte warten Sie einige Minuten und versuchen Sie es erneut." };
  try {
    const result = await submitCustomerReturn(storeSlug, token, input);
    if ("success" in result) revalidatePath("/dashboard/reservations");
    return result;
  } catch (error) {
    log.error("reservation", `customer return via link failed: ${error instanceof Error ? error.name : "unknown"}`);
    return { error: "Die Rückgabe konnte nicht gespeichert werden. Bitte versuchen Sie es erneut oder wenden Sie sich an den Vermieter." };
  }
}
