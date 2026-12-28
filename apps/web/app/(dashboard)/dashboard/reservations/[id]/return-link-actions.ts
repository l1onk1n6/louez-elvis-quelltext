"use server";

import { revalidatePath } from "next/cache";

import { sendReturnLinkEmail } from "@/lib/email/return-link";
import { RETURN_FORM_REFUSAL_TEXT } from "@/lib/reservations/return-link-model";
import {
  issueReturnLink,
  recordReturnLinkSent,
  revokeReturnLinks,
  type IssueReturnLinkError,
} from "@/lib/reservations/return-link.server";
import { getCurrentStore, getCurrentUserId, hasPermission } from "@/lib/store-context";

/**
 * Elvis (elvis.19, Stefan 28.12.2026): «Rückgabe-Link senden» und «Link kopieren» auf der
 * Buchungsseite einer laufenden Miete. Rechte wie das Bearbeiten einer Buchung (write).
 */

const ERROR_TEXT: Record<IssueReturnLinkError | "unauthorized" | "noEmail" | "emailFailed", string> = {
  unauthorized: "Keine Berechtigung.",
  notFound: "Die Buchung wurde nicht gefunden.",
  notOngoing: "Ein Rückgabe-Link ist nur für eine laufende Miete möglich.",
  selfService: "Diese Miete ist eine Selbstmiete; der Kunde gibt sie über seinen Selbstmiete-Link zurück.",
  noEmail: "Beim Kunden ist keine E-Mail-Adresse hinterlegt. Bitte den Link kopieren und anders schicken.",
  emailFailed: "Die E-Mail konnte nicht gesendet werden. Der Link gilt trotzdem und lässt sich kopieren.",
  ...RETURN_FORM_REFUSAL_TEXT,
};

type ActionResult =
  | { success: true; url: string; expiresAt: string; sentTo?: string }
  | { error: string; url?: string; expiresAt?: string };

async function authorize() {
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "write")) return null;
  return { store, userId: await getCurrentUserId() };
}

/** Schickt dem Kunden den Link (den gueltigen; `renew` erzeugt einen neuen und entwertet den alten). */
export async function sendReturnLink(reservationId: string, options: { renew?: boolean } = {}): Promise<ActionResult> {
  const auth = await authorize();
  if (!auth) return { error: ERROR_TEXT.unauthorized };
  const issued = await issueReturnLink({
    storeId: auth.store.id,
    reservationId,
    userId: auth.userId,
    reuse: !options.renew,
  });
  if (!issued.ok) return { error: ERROR_TEXT[issued.error] };
  const sent = await sendReturnLinkEmail({
    storeId: auth.store.id,
    reservationId,
    url: issued.url,
    expiresAt: issued.expiresAt,
  });
  revalidatePath(`/dashboard/reservations/${reservationId}`);
  if (!sent.sent) {
    return {
      error: ERROR_TEXT[sent.reason === "noEmail" ? "noEmail" : "emailFailed"],
      url: issued.url,
      expiresAt: issued.expiresAt.toISOString(),
    };
  }
  await recordReturnLinkSent({
    storeId: auth.store.id,
    reservationId,
    linkId: issued.linkId,
    userId: auth.userId,
    to: sent.to,
  });
  return { success: true, url: issued.url, expiresAt: issued.expiresAt.toISOString(), sentTo: sent.to };
}

/** Gibt den Link zum Kopieren (den gueltigen oder einen neuen). */
export async function getReturnLinkUrl(reservationId: string, options: { renew?: boolean } = {}): Promise<ActionResult> {
  const auth = await authorize();
  if (!auth) return { error: ERROR_TEXT.unauthorized };
  const issued = await issueReturnLink({
    storeId: auth.store.id,
    reservationId,
    userId: auth.userId,
    reuse: !options.renew,
  });
  if (!issued.ok) return { error: ERROR_TEXT[issued.error] };
  if (issued.created) revalidatePath(`/dashboard/reservations/${reservationId}`);
  return { success: true, url: issued.url, expiresAt: issued.expiresAt.toISOString() };
}

/** Zieht den Link zurueck; der Kunde sieht danach «nicht mehr gültig». */
export async function revokeReturnLink(reservationId: string): Promise<{ success: true; revoked: number } | { error: string }> {
  const auth = await authorize();
  if (!auth) return { error: ERROR_TEXT.unauthorized };
  const revoked = await revokeReturnLinks({ storeId: auth.store.id, reservationId, userId: auth.userId });
  revalidatePath(`/dashboard/reservations/${reservationId}`);
  return { success: true, revoked };
}
