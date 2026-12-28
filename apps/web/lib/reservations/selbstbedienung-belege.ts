import "server-only";

import { and, eq } from "drizzle-orm";

import { customerRentalSelfService, db } from "@louez/db";
import { decryptCustomerDocument } from "@/lib/customer-intake/security";

/**
 * Die Belege einer eigenstaendigen Anmietung, fuer die Buchungsseite.
 *
 * Es werden nur die **Beschriftungen** gelesen und die Anzahl bestimmt -- die
 * Bilder selbst holt die Seite einzeln ueber die Route
 * `/api/dashboard/reservations/<id>/selbstbedienung/<art>/<nummer>`. So liegt
 * nie ein entschluesseltes Ausweisbild in der Seitenauslieferung, und die
 * Rechtepruefung sitzt an einer Stelle.
 */
export type SelbstbedienungsBelege = {
  /** Beschriftungen der Abholfotos, in gespeicherter Reihenfolge. */
  abholung: string[];
  /** Beschriftungen der Rueckgabefotos. */
  rueckgabe: string[];
  /** Liegt ein fertiges Rueckgabeprotokoll als PDF vor? */
  protokoll: boolean;
  /** Dateiname des Protokolls, fuer den Download. */
  protokollName: string | null;
};

function beschriftungen(verschluesselt: string | null, iv: string | null): string[] {
  if (!verschluesselt || !iv) return [];
  try {
    const roh = decryptCustomerDocument(verschluesselt, iv).toString("utf8");
    const belege: unknown = JSON.parse(roh);
    if (!Array.isArray(belege)) return [];
    return belege.map((beleg, i) => {
      const titel = (beleg as { caption?: unknown })?.caption;
      return typeof titel === "string" && titel.trim() ? titel : `Foto ${i + 1}`;
    });
  } catch {
    // Unlesbar ist nicht leer: die Seite soll sagen koennen, dass es Belege
    // gibt, die sie nicht oeffnen kann.
    return [];
  }
}

export async function ladeSelbstbedienungsBelege(
  reservationId: string,
  storeId: string,
): Promise<SelbstbedienungsBelege | null> {
  const vorgang = await db.query.customerRentalSelfService.findFirst({
    where: and(
      eq(customerRentalSelfService.reservationId, reservationId),
      eq(customerRentalSelfService.storeId, storeId),
    ),
    columns: {
      pickupEvidenceEncrypted: true,
      pickupEvidenceIv: true,
      returnEvidenceEncrypted: true,
      returnEvidenceIv: true,
      returnProtocolPdf: true,
      returnProtocolFilename: true,
    },
  });
  if (!vorgang) return null;

  return {
    abholung: beschriftungen(vorgang.pickupEvidenceEncrypted, vorgang.pickupEvidenceIv),
    rueckgabe: beschriftungen(vorgang.returnEvidenceEncrypted, vorgang.returnEvidenceIv),
    protokoll: Boolean(vorgang.returnProtocolPdf),
    protokollName: vorgang.returnProtocolFilename ?? null,
  };
}
