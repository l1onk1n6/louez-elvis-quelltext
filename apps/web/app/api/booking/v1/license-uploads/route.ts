import { ApiServiceError, readLicenseTicket, licenseUploadAbandonDeadline } from "@louez/api/services";
import { marketplaceLicenseUploads, db } from "@louez/db";
import { nanoid } from "nanoid";
import type { NextRequest } from "next/server";

import { env } from "@/env";
import { useLogger, withEvlog } from "@/lib/evlog";
import { parseLicenseUploads } from "@/lib/customer-intake/license-upload";
import { encryptCustomerDocument } from "@/lib/customer-intake/security";

/*
 * Schritt 2 der Online-Buchung: der Kunde legt Vorder- und Rueckseite seines
 * Fuehrerscheins ab, BEVOR eine Reservierung entsteht.
 *
 * Diese Route ist die einzige, die der Browser des Kunden direkt aufruft. Das
 * ist Absicht: ein Ausweisdokument darf nie durch WordPress laufen -- die
 * Mediathek ist oeffentlich lesbar, sobald die Adresse bekannt ist, und auch
 * eine Zwischendatei im Temp-Ordner des geteilten Webhosters ist eine Kopie zu
 * viel. Autorisiert wird mit dem Upload-Ticket, das das Angebot ausgegeben hat
 * (HMAC-signiert, kurzlebig, kann genau diese eine Sache).
 *
 * Gelesen werden die Bilder hier nie -- nur geschrieben. Die Ausgabe laeuft
 * ueber das Dashboard mit Anmeldung und Rechtepruefung.
 */

const MAX_BODY_BYTES = 18 * 1024 * 1024;

const allowedOrigins = (): string[] =>
  (env.BOOKING_LICENSE_UPLOAD_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim().replace(/\/+$/, ""))
    .filter((value) => value.length > 0);

const corsHeaders = (origin: string | null): Record<string, string> => {
  const normalized = (origin ?? "").trim().replace(/\/+$/, "");
  if (!normalized || !allowedOrigins().includes(normalized)) return {};
  return {
    "Access-Control-Allow-Origin": normalized,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
};

const reply = (
  body: Record<string, unknown>,
  status: number,
  origin: string | null,
): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...corsHeaders(origin),
    },
  });

const handleOptions = async (request: NextRequest) => {
  const origin = request.headers.get("origin");
  const headers = corsHeaders(origin);
  // Keine erlaubte Herkunft: kein Vorflug. Der Browser bricht ab, statt zu senden.
  if (Object.keys(headers).length === 0) return new Response(null, { status: 403 });
  return new Response(null, { status: 204, headers });
};

const handlePost = async (request: NextRequest) => {
  const logger = useLogger();
  const origin = request.headers.get("origin");

  if (allowedOrigins().length === 0) {
    return reply({ error: "license_upload_disabled" }, 503, origin);
  }
  if (Object.keys(corsHeaders(origin)).length === 0) {
    return reply({ error: "origin_not_allowed" }, 403, origin);
  }

  const secret = env.MARKETPLACE_CATALOG_SECRET;
  if (!secret) return reply({ error: "license_upload_disabled" }, 503, origin);

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return reply({ error: "license_too_large" }, 413, origin);
  }

  try {
    const form = await request.formData();
    const ticketValue = form.get("ticket");
    if (typeof ticketValue !== "string" || ticketValue.length === 0) {
      return reply({ error: "invalid_license_ticket" }, 400, origin);
    }

    const ticket = await readLicenseTicket(ticketValue, secret);
    const parsed = await parseLicenseUploads(form);

    if (parsed.status === "none") return reply({ error: "license_required" }, 400, origin);
    if (parsed.status === "partial") return reply({ error: "license_incomplete" }, 400, origin);
    if (parsed.status === "invalid") return reply({ error: "license_invalid" }, 400, origin);

    const front = encryptCustomerDocument(parsed.front.data);
    const back = encryptCustomerDocument(parsed.back.data);

    /*
     * Ein zweiter Versuch desselben Buchungsversuchs ersetzt die Bilder --
     * der Kunde darf ein unscharfes Foto noch einmal machen. Die Frist bleibt
     * kurz, bis der Hold die Reservierung angelegt hat.
     */
    await db
      .insert(marketplaceLicenseUploads)
      .values({
        id: nanoid(),
        storeId: ticket.storeId,
        bookingAttemptId: ticket.bookingAttemptId,
        quoteTokenHash: ticket.quoteTokenHash,
        frontEncrypted: front.encrypted,
        frontIv: front.iv,
        frontType: parsed.front.file.type,
        backEncrypted: back.encrypted,
        backIv: back.iv,
        backType: parsed.back.file.type,
        deleteAfter: licenseUploadAbandonDeadline(),
        updatedAt: new Date(),
      })
      .onDuplicateKeyUpdate({
        set: {
          quoteTokenHash: ticket.quoteTokenHash,
          frontEncrypted: front.encrypted,
          frontIv: front.iv,
          frontType: parsed.front.file.type,
          backEncrypted: back.encrypted,
          backIv: back.iv,
          backType: parsed.back.file.type,
          deleteAfter: licenseUploadAbandonDeadline(),
          updatedAt: new Date(),
        },
      });

    return reply({ ok: true }, 200, origin);
  } catch (error) {
    if (error instanceof ApiServiceError) {
      return reply({ error: error.key }, 400, origin);
    }
    logger.error(error instanceof Error ? error : new Error("License upload failed"));
    return reply({ error: "errors.internalServerError" }, 500, origin);
  }
};

export const OPTIONS = handleOptions;
export const POST = withEvlog(handlePost);
