import type { ZodType } from "zod";
import type { NextResponse } from "next/server";

import { ApiServiceError } from "@louez/api/services";
import { STORE_NOT_ACCEPTING_RESERVATIONS } from "@louez/db";

import { env } from "@/env";
import { apiJson, statusFromServiceCode } from "@/lib/api-service-response";
import { verifyCatalogRequest } from "@/lib/catalog-auth";
import { resolveMarketplacePartner } from "@/lib/marketplace-partners";

const MAX_BOOKING_BODY_BYTES = 65_536;

export const bookingJson = apiJson;

/**
 * Elvis (herkunft, elvis.13): welcher Partner diesen Aufruf macht. Ohne den Kopf
 * `x-catalog-key-id` ist es der bisherige Aufrufer mit dem bisherigen Geheimnis.
 */
function resolveRequestPartner(request: Request) {
  return resolveMarketplacePartner({
    request,
    defaultSecret: env.MARKETPLACE_CATALOG_SECRET,
    defaultName: env.MARKETPLACE_PARTNER_DEFAULT_NAME,
    partners: env.MARKETPLACE_PARTNER_KEYS,
  });
}

export async function readBookingPost<T>(
  request: Request,
  schema: ZodType<T>,
): Promise<
  | { success: true; data: T; secret: string; partnerName: string; partnerKeyId: string | null }
  | { success: false; response: NextResponse }
> {
  const contentLengthHeader = request.headers.get("content-length");
  const contentLength = contentLengthHeader === null ? Number.NaN : Number(contentLengthHeader);
  if (
    !Number.isInteger(contentLength) ||
    contentLength < 0 ||
    contentLength > MAX_BOOKING_BODY_BYTES
  ) {
    return {
      success: false,
      response: bookingJson({ error: "Payload Too Large" }, 413),
    };
  }

  const rawBody = new Uint8Array(await request.arrayBuffer());
  const partner = resolveRequestPartner(request);
  const secret = partner?.secret;
  if (
    !partner ||
    !secret ||
    !(await verifyCatalogRequest({
      request,
      rawBody,
      secret,
    }))
  ) {
    return { success: false, response: bookingJson({ error: "Unauthorized" }, 401) };
  }

  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(rawBody);
    const parsed = schema.safeParse(decoded.length === 0 ? {} : JSON.parse(decoded));
    if (!parsed.success) {
      return {
        success: false,
        response: bookingJson({ error: "errors.invalidData" }, 400),
      };
    }
    return {
      success: true,
      data: parsed.data,
      secret,
      partnerName: partner.name,
      partnerKeyId: partner.keyId,
    };
  } catch {
    return {
      success: false,
      response: bookingJson({ error: "errors.invalidData" }, 400),
    };
  }
}

export async function verifyBookingGet(request: Request): Promise<boolean> {
  return verifyCatalogRequest({
    request,
    secret: resolveRequestPartner(request)?.secret,
  });
}

export function bookingServiceError(error: ApiServiceError) {
  if (error.key === "unavailable") {
    return bookingJson({ error: "unavailable", reasons: error.details }, 409);
  }
  if (error.key === "not_cancellable") {
    const reason =
      typeof error.details === "object" &&
      error.details !== null &&
      "reason" in error.details &&
      typeof error.details.reason === "string"
        ? error.details.reason
        : "reservation_status";
    return bookingJson(
      {
        error: "not_cancellable",
        reason,
      },
      409,
    );
  }
  if (
    [
      "already_paid",
      "checkout_not_available",
      "hold_expired",
      "idempotency_conflict",
      "invalid_quote",
      "payment_unavailable",
      "quote_expired",
      STORE_NOT_ACCEPTING_RESERVATIONS,
    ].includes(error.key)
  ) {
    return bookingJson({ error: error.key }, 409);
  }

  const status = statusFromServiceCode(error.code);
  return bookingJson({ error: status === 500 ? "errors.internalServerError" : error.key }, status);
}
