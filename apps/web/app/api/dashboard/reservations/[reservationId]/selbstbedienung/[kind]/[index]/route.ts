import { and, eq } from "drizzle-orm";

import { customerRentalSelfService, db } from "@louez/db";
import { decryptCustomerDocument } from "@/lib/customer-intake/security";
import { getCurrentStore, hasMenuAccess, hasPermission } from "@/lib/store-context";

/*
 * Ausgabe der Belege einer eigenstaendigen Anmietung, fuer das Dashboard.
 *
 * Warum es das braucht: die Fotos aus der Selbstbedienung -- Abholung wie
 * Rueckgabe, einschliesslich Fuehrerausweis -- liegen verschluesselt an der
 * Vorgangszeile und waren bis zum 12.12.2026 im Dashboard **nirgends**
 * abrufbar. Im Streitfall kam der Vermieter also genau an das nicht heran,
 * wofuer das Protokoll da ist.
 *
 * Rechte wie beim Fuehrerschein-Scan einer Online-Buchung: Anmeldung,
 * Leserecht UND Menuezugang zu den Reservierungen. Ohne die Menuepruefung
 * waeren entschluesselte Ausweisbilder fuer jedes Mitarbeiterkonto abrufbar
 * (Sicherheitsnotiz vom 29.11.2026).
 *
 * Nie zwischenspeichern: no-store, und nosniff gegen Typverwirrung.
 */

type Beleg = { caption?: string; dataUrl?: string };

/** `data:`-URI in Bytes und Medientyp zerlegen; null, wenn es keiner ist. */
function ausDataUri(wert: string | undefined): { bytes: Buffer; typ: string } | null {
  if (typeof wert !== "string") return null;
  const treffer = /^data:([a-zA-Z0-9.+/-]+);base64,([A-Za-z0-9+/=]+)$/.exec(wert);
  if (!treffer) return null;
  return { bytes: Buffer.from(treffer[2]!, "base64"), typ: treffer[1]! };
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ reservationId: string; kind: string; index: string }> },
) {
  const store = await getCurrentStore();
  if (!store || !hasPermission(store.role, "read")) {
    return new Response("Unauthorized", { status: 401 });
  }
  if (!(await hasMenuAccess("reservations"))) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { reservationId, kind, index } = await context.params;
  if (kind !== "abholung" && kind !== "rueckgabe" && kind !== "protokoll") {
    return new Response("Not found", { status: 404 });
  }

  const vorgang = await db.query.customerRentalSelfService.findFirst({
    where: and(
      eq(customerRentalSelfService.reservationId, reservationId),
      eq(customerRentalSelfService.storeId, store.id),
    ),
  });
  if (!vorgang) return new Response("Not found", { status: 404 });

  // Das Rueckgabeprotokoll liegt als fertiges PDF am Vorgang, nicht in den
  // Belegen -- bis heute war es nur ueber den Kundenlink erreichbar.
  if (kind === "protokoll") {
    const pdf = ausDataUri(vorgang.returnProtocolPdf ?? undefined);
    if (!pdf) return new Response("Not found", { status: 404 });
    return new Response(new Uint8Array(pdf.bytes), {
      headers: {
        "Content-Type": pdf.typ,
        "Content-Disposition": `inline; filename="${vorgang.returnProtocolFilename ?? "rueckgabeprotokoll.pdf"}"`,
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const verschluesselt = kind === "abholung" ? vorgang.pickupEvidenceEncrypted : vorgang.returnEvidenceEncrypted;
  const iv = kind === "abholung" ? vorgang.pickupEvidenceIv : vorgang.returnEvidenceIv;
  if (!verschluesselt || !iv) return new Response("Not found", { status: 404 });

  const nummer = Number(index);
  if (!Number.isInteger(nummer) || nummer < 0 || nummer > 20) {
    return new Response("Not found", { status: 404 });
  }

  try {
    const roh = decryptCustomerDocument(verschluesselt, iv).toString("utf8");
    const belege: Beleg[] = JSON.parse(roh);
    const beleg = Array.isArray(belege) ? belege[nummer] : undefined;
    const bild = ausDataUri(beleg?.dataUrl);
    if (!bild) return new Response("Not found", { status: 404 });

    return new Response(new Uint8Array(bild.bytes), {
      headers: {
        "Content-Type": bild.typ,
        "Content-Disposition": `inline; filename="${kind}-${nummer}"`,
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    // Ein unlesbarer Beleg ist ein Befund, keine leere Seite.
    return new Response("Document unavailable", { status: 500 });
  }
}
