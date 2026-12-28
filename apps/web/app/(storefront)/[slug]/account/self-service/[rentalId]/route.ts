import { NextResponse } from "next/server";
import { z } from "zod";

import { requireCustomerSession } from "@/lib/customer-auth/require-customer-session";
import { getAccountSelfServiceToken } from "@/lib/reservations/account-self-service";
import { getStoreBySlug } from "@/lib/storefront/get-store-by-slug";
import { getStorefrontUrl } from "@/lib/storefront-url";

const paramsSchema = z.object({
  slug: z.string().trim().min(1).max(255),
  rentalId: z.string().regex(/^[A-Za-z0-9_-]{21}$/),
});

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string; rentalId: string }> },
) {
  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) return new Response(null, { status: 404 });

  const { slug, rentalId } = parsed.data;
  const store = await getStoreBySlug(slug);
  if (!store) return new Response(null, { status: 404 });

  const session = await requireCustomerSession(store, "/account/self-service/" + rentalId);
  const token = await getAccountSelfServiceToken(store.id, session.customerId, rentalId);
  if (!token) return new Response(null, { status: 404 });

  return NextResponse.redirect(getStorefrontUrl(slug, "/eigenstaendige-anmietung/" + encodeURIComponent(token)), {
    headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
}
