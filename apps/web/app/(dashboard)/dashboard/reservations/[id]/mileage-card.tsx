"use client";

import { useState, useTransition } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Switch,
  toastManager,
} from "@louez/ui";
import { Gauge } from "lucide-react";

import { setReservationMileageUnlimited } from "../actions";

/** Elvis (kilometer.1): Staende aus Abhol- und Rueckgabeprotokoll, soweit erfasst. */
export type MileageReadings = {
  departureKm: number | null;
  returnKm: number | null;
  excessKm: number | null;
  chargeAmount: string | null;
};

/**
 * Elvis (kilometer.1/.3, elvis.13): Kilometer einer Buchung anzeigen und nachtraeglich auf
 * unbegrenzt stellen.
 *
 * Warum nachtraeglich: Elvis sagt unbegrenzte Kilometer oft erst am Fahrzeug zu, nicht beim
 * Anlegen der Buchung. Null Freikilometer ist die Schreibweise, an der die ganze Anlage
 * "unbegrenzt" erkennt: die Rueckgabe rechnet dann keinen Mehrkilometer, auf Vertrag und
 * Rechnung steht "Unbegrenzte Kilometer". Der Text am Schalter nennt beide Richtungen
 * vollstaendig, auch die Folge fuer eine schon ausgestellte Nachbelastung (elvis.13, 13.12.2026).
 *
 * v3 zeigt zusaetzlich die Staende aus den Protokollen (Abholung, Rueckgabe, Mehrkilometer,
 * Betrag), die es bisher nur im Protokoll selbst gab.
 */
export function MileageCard({
  reservationId,
  dailyMileageAllowanceKm,
  mileageRatePerKm,
  currency,
  readings,
  readOnly = false,
}: {
  reservationId: string;
  dailyMileageAllowanceKm: number;
  mileageRatePerKm: string;
  currency: string;
  readings: MileageReadings;
  readOnly?: boolean;
}) {
  const [unbegrenzt, setUnbegrenzt] = useState(dailyMileageAllowanceKm === 0);
  const [freikilometer, setFreikilometer] = useState(dailyMileageAllowanceKm);
  const [pending, startTransition] = useTransition();

  const satz = Number(mileageRatePerKm);
  const satzText =
    Number.isFinite(satz) && satz > 0
      ? `${currency} ${satz.toFixed(2)} pro Mehrkilometer`
      : "kein Kilometerpreis hinterlegt";
  const km = (wert: number | null) =>
    wert === null ? "–" : `${wert.toLocaleString("de-CH")} km`;
  const gefahren =
    readings.departureKm !== null && readings.returnKm !== null
      ? Math.max(0, readings.returnKm - readings.departureKm)
      : null;

  const umschalten = (naechster: boolean) => {
    const vorher = unbegrenzt;
    const vorherigeFreikilometer = freikilometer;
    const geld = (betrag: string) => `${currency} ${Number(betrag).toFixed(2)}`;
    // Sofort umschalten, damit der Schalter nicht traege wirkt; schlaegt der Vorgang fehl,
    // wird genau auf diesen Stand zurueckgestellt.
    setUnbegrenzt(naechster);
    startTransition(async () => {
      const ergebnis = await setReservationMileageUnlimited(reservationId, naechster);
      if ("error" in ergebnis) {
        setUnbegrenzt(vorher);
        setFreikilometer(vorherigeFreikilometer);
        toastManager.add({ title: "Kilometer konnten nicht geändert werden.", type: "error" });
        return;
      }
      setFreikilometer(ergebnis.dailyMileageAllowanceKm);
      if (!naechster) {
        toastManager.add({
          title: `${ergebnis.dailyMileageAllowanceKm} Freikilometer pro Miettag.`,
          type: "success",
        });
        return;
      }
      const bezahltHinweis =
        ergebnis.paidCharges > 0
          ? ` Achtung: ${ergebnis.paidCharges === 1 ? "eine bereits bezahlte Mehrkilometer-Nachbelastung" : `${ergebnis.paidCharges} bereits bezahlte Mehrkilometer-Nachbelastungen`} bleibt offen – Rückzahlung bitte von Hand.`
          : "";
      if (ergebnis.cancelledCharges > 0) {
        const gutschrift =
          ergebnis.creditNotes.length > 0
            ? ` Gutschrift ${ergebnis.creditNotes.join(", ")} über ${geld(ergebnis.creditedAmount)} erstellt.`
            : "";
        // elvis.17: stand die Verspaetung auf derselben Rechnung, ist sie mit gutgeschrieben und
        // auf einer neuen Rechnung wieder offen.
        const verspaetungHinweis =
          ergebnis.reissuedLateCharges > 0
            ? " Die Verspätung bleibt offen und steht auf einer neuen Rechnung."
            : "";
        toastManager.add({
          title: `Unbegrenzte Kilometer zugesagt. ${ergebnis.cancelledCharges === 1 ? "Die offene Mehrkilometer-Nachbelastung wurde aufgehoben." : `${ergebnis.cancelledCharges} offene Mehrkilometer-Nachbelastungen wurden aufgehoben.`}${gutschrift}${verspaetungHinweis}${bezahltHinweis}`,
          type: bezahltHinweis ? "warning" : "success",
        });
        return;
      }
      toastManager.add({
        title: `Unbegrenzte Kilometer zugesagt.${bezahltHinweis}`,
        type: bezahltHinweis ? "warning" : "success",
      });
    });
  };

  return (
    <Card data-elvis-mileage-card={unbegrenzt ? "unbegrenzt" : String(freikilometer)}>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Gauge className="h-4 w-4" />
          {unbegrenzt ? "Unbegrenzte Kilometer" : `${freikilometer} Freikilometer pro Miettag`}
        </CardTitle>
        <CardDescription>
          {unbegrenzt
            ? "Bei der Rückgabe werden keine Mehrkilometer berechnet. Auf Vertrag und Rechnung steht «Unbegrenzte Kilometer»."
            : satzText}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm" data-elvis-mileage-readings>
          <dt className="text-muted-foreground">Abholung</dt>
          <dd className="text-right tabular-nums">{km(readings.departureKm)}</dd>
          <dt className="text-muted-foreground">Rückgabe</dt>
          <dd className="text-right tabular-nums">{km(readings.returnKm)}</dd>
          <dt className="text-muted-foreground">Gefahren</dt>
          <dd className="text-right tabular-nums">{km(gefahren)}</dd>
          <dt className="text-muted-foreground">Mehrkilometer</dt>
          <dd className="text-right tabular-nums">{km(readings.excessKm)}</dd>
          <dt className="text-muted-foreground">Betrag Mehrkilometer</dt>
          <dd className="text-right tabular-nums">
            {readings.chargeAmount === null
              ? "–"
              : `${currency} ${Number(readings.chargeAmount).toFixed(2)}`}
          </dd>
        </dl>
        {!readOnly && (
          <div className="flex items-start justify-between gap-4">
            <label htmlFor="unlimited-mileage" className="cursor-pointer text-sm">
              Unbegrenzte Kilometer zusagen
              <span className="mt-1 block text-xs font-normal text-muted-foreground">
                {unbegrenzt
                  ? "Ausschalten stellt die Freikilometer der Fahrzeugkategorie wieder her. Die Rückgabe rechnet Mehrkilometer dann wieder ab. Bereits erstellte Gutschriften bleiben bestehen."
                  : "Einschalten setzt die Freikilometer auf unbegrenzt: Die Rückgabe berechnet keine Mehrkilometer mehr, auf Vertrag und Rechnung steht «Unbegrenzte Kilometer». Eine offene Mehrkilometer-Nachbelastung wird aufgehoben und die Rechnung dazu gutgeschrieben; eine bereits bezahlte bleibt stehen und muss von Hand zurückgezahlt werden."}
              </span>
            </label>
            <Switch
              id="unlimited-mileage"
              checked={unbegrenzt}
              disabled={pending}
              onCheckedChange={umschalten}
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
