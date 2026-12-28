import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@louez/ui";
import { FileText, Images } from "lucide-react";

import type { SelbstbedienungsBelege } from "@/lib/reservations/selbstbedienung-belege";

/**
 * Die Belege einer eigenstaendigen Anmietung auf der Buchungsseite.
 *
 * Bis zum 12.12.2026 waren sie im Dashboard nirgends zu sehen: die Fotos
 * liegen verschluesselt am Vorgang, das Rueckgabeprotokoll war nur ueber den
 * Kundenlink erreichbar. Wer einen Schaden klaeren wollte, kam an die
 * Uebergabebilder nicht heran.
 *
 * Die Bilder werden einzeln ueber die geschuetzte Route geholt, nicht in die
 * Seite eingebettet -- so liegt kein entschluesselter Ausweis im HTML.
 */
export function SelbstbedienungsBelegeCard({
  reservationId,
  belege,
}: {
  reservationId: string;
  belege: SelbstbedienungsBelege;
}) {
  const basis = `/api/dashboard/reservations/${reservationId}/selbstbedienung`;
  const hatBilder = belege.abholung.length > 0 || belege.rueckgabe.length > 0;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Images className="h-4 w-4" />
          Belege der eigenständigen Anmietung
        </CardTitle>
        <CardDescription>
          {hatBilder
            ? "Vom Kunden selbst aufgenommen. Zum Vergrössern anklicken."
            : "Es liegen keine lesbaren Belege vor."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {belege.abholung.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm font-medium">Abholung</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {belege.abholung.map((titel, i) => (
                <a
                  key={`abholung-${i}`}
                  href={`${basis}/abholung/${i}`}
                  target="_blank"
                  rel="noreferrer"
                  className="group space-y-1"
                >
                  {/* Bewusst ein einfaches img: die Route liefert private,
                      nicht zwischenspeicherbare Bytes, die der Bildoptimierer
                      nicht anfassen soll. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`${basis}/abholung/${i}`}
                    alt={titel}
                    className="aspect-[4/3] w-full rounded-md border object-cover transition group-hover:opacity-90"
                  />
                  <p className="text-muted-foreground truncate text-xs">{titel}</p>
                </a>
              ))}
            </div>
          </div>
        )}

        {belege.rueckgabe.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm font-medium">Rückgabe</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {belege.rueckgabe.map((titel, i) => (
                <a
                  key={`rueckgabe-${i}`}
                  href={`${basis}/rueckgabe/${i}`}
                  target="_blank"
                  rel="noreferrer"
                  className="group space-y-1"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`${basis}/rueckgabe/${i}`}
                    alt={titel}
                    className="aspect-[4/3] w-full rounded-md border object-cover transition group-hover:opacity-90"
                  />
                  <p className="text-muted-foreground truncate text-xs">{titel}</p>
                </a>
              ))}
            </div>
          </div>
        )}

        {belege.protokoll && (
          <a
            href={`${basis}/protokoll/0`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 text-sm underline"
          >
            <FileText className="h-4 w-4" />
            {belege.protokollName ?? "Rückgabeprotokoll"} öffnen
          </a>
        )}
      </CardContent>
    </Card>
  );
}
