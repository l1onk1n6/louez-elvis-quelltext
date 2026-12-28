import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildInitialInspections,
  fullToQuickCondition,
  inspectionDraftKey,
  isInspectionResumable,
} from "./inspection-draft";

/**
 * Der Fall, aus dem die Regel entstanden ist: am 11.12.2026 hat Stefan eine
 * Abholung der Testbuchung 2026-0005 mit einem zu kleinen Tachostand (123)
 * abschliessen wollen. Die Pruefung hat sie abgewiesen -- aber der Entwurf des
 * Protokolls lag mit sechs Fotos schon in der Datenbank. Die Abholseite zeigte
 * ihm danach die Nur-Lese-Ansicht, weil sie nur fragte, OB ein Protokoll
 * existiert, nicht in welchem Stand. Er kam an das Eingabefeld nicht mehr
 * heran. Gemessen: inspections.status = 'draft', odometer_km = NULL.
 */
const ENTWURF_STAENDE = ["draft"] as const;
const FERTIGE_STAENDE = ["completed", "signed"] as const;

test("ein Entwurf darf weitergehen, ein fertiges Protokoll nicht", () => {
  for (const stand of ENTWURF_STAENDE) {
    assert.equal(isInspectionResumable(stand), true, `Stand ${stand} muss weitergehen duerfen`);
  }
  for (const stand of FERTIGE_STAENDE) {
    assert.equal(isInspectionResumable(stand), false, `Stand ${stand} darf nur gelesen werden`);
  }
});

test("kein und unbekannter Stand gilt als fertig, nicht als Entwurf", () => {
  // Lieber nur lesen als ein abgeschlossenes Protokoll ueberschreiben.
  assert.equal(isInspectionResumable(null), false);
  assert.equal(isInspectionResumable(undefined), false);
  assert.equal(isInspectionResumable(""), false);
  assert.equal(isInspectionResumable("gibtsnicht"), false);
});

test("Zustandsstufen gehen verlustfrei in die Anzeige des Assistenten", () => {
  assert.equal(fullToQuickCondition("excellent"), "ok");
  assert.equal(fullToQuickCondition("good"), "ok");
  assert.equal(fullToQuickCondition("fair"), "wear");
  assert.equal(fullToQuickCondition("damaged"), "damage");
  // Unbekanntes und Leeres faellt auf die unverfaengliche Stufe zurueck.
  assert.equal(fullToQuickCondition(null), "ok");
  assert.equal(fullToQuickCondition("quatsch"), "ok");
});

test("der Schluessel trennt Einzelstuecke, wie die Seite sie bildet", () => {
  assert.equal(inspectionDraftKey({ reservationItemId: "pos1" }), "pos1");
  assert.equal(inspectionDraftKey({ reservationItemId: "pos1", productUnitId: null }), "pos1");
  assert.equal(
    inspectionDraftKey({ reservationItemId: "pos1", productUnitId: "stueck7" }),
    "pos1-stueck7",
  );
});

test("die sechs Fotos des Entwurfs bleiben erhalten", () => {
  // Genau die Beschriftungen, die die Abholung verlangt, plus der Fuehrerausweis.
  const beschriftungen = [
    "Fahrzeug von vorne",
    "Beifahrerseite",
    "Heck",
    "Fahrerseite",
    "Tachostand",
    "Führerausweis",
  ];
  const ergebnis = buildInitialInspections([
    {
      reservationItemId: "PoMN5nsn7mnbN-Rk9tIWC",
      productUnitId: null,
      overallCondition: "good",
      notes: "Kratzer hinten links",
      photos: beschriftungen.map((caption, i) => ({
        id: `foto${i}`,
        photoKey: `laden/inspections/bild${i}.webp`,
        photoUrl: `/files/laden/inspections/bild${i}.webp`,
        thumbnailUrl: null,
        caption,
      })),
    },
  ]);

  const eintrag = ergebnis["PoMN5nsn7mnbN-Rk9tIWC"];
  assert.ok(eintrag, "der Posten muss unter seiner Reservierungsposition stehen");
  assert.equal(eintrag.condition, "ok");
  assert.equal(eintrag.notes, "Kratzer hinten links");
  assert.equal(eintrag.photos.length, 6);
  assert.deepEqual(
    eintrag.photos.map((p) => p.caption),
    beschriftungen,
    "Beschriftungen muessen unveraendert durchkommen, sonst greift die Pflichtfotopruefung nicht",
  );
  assert.equal(eintrag.photos[0].key, "laden/inspections/bild0.webp");
  assert.equal(eintrag.photos[0].url, "/files/laden/inspections/bild0.webp");
  assert.equal("thumbnailUrl" in eintrag.photos[0], false, "null darf nicht als Feld durchkommen");
});

test("ein Entwurf ohne Fotos und ohne Bemerkung ergibt einen leeren, gueltigen Anfangszustand", () => {
  const ergebnis = buildInitialInspections([
    { reservationItemId: "pos1", productUnitId: "stueck7", photos: [] },
  ]);
  assert.deepEqual(ergebnis, {
    "pos1-stueck7": { condition: "ok", notes: "", photos: [] },
  });
});

test("mehrere Posten landen unter getrennten Schluesseln", () => {
  const ergebnis = buildInitialInspections([
    { reservationItemId: "pos1", productUnitId: "a", photos: [] },
    { reservationItemId: "pos1", productUnitId: "b", photos: [] },
    { reservationItemId: "pos2", photos: [] },
  ]);
  assert.deepEqual(Object.keys(ergebnis).sort(), ["pos1-a", "pos1-b", "pos2"]);
});
