import { resolveTwintPaymentTarget } from "@/lib/invoicing/twint-rental-payment";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export async function GET(_request: Request, { params }: { params: Promise<{ proof: string }> }) {
  const { proof } = await params;
  const target = await resolveTwintPaymentTarget(proof);
  if (!target) return new Response("Der Zahlungslink ist abgelaufen oder der Betrag ist nicht mehr offen. Bitte öffnen Sie Ihre Anmietung erneut.", {
    status: 410, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
  });
  return new Response(null, { status: 303, headers: { ...headers, Location: target } });
}
