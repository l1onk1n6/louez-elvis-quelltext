/**
 * Elvis (elvis.19): die Texte der Rueckgabe per Link -- deutsch wie die ganze Selbstmiete,
 * schlicht wie die Mail «Ihre Selbstmiete» (self_service_rental_link). Ohne DB, damit der
 * Test sie lesen kann.
 */

export const escapeEmailHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");

const paragraphs = (lines: Array<string | null>) =>
  lines.filter((line): line is string => line !== null).map((line) => `<p>${line}</p>`).join("");

/** An den Kunden: der Link zur Rueckgabe. */
export function returnLinkEmailContent(input: {
  firstName: string;
  storeName: string;
  reservationNumber: string;
  vehicle: string;
  url: string;
  /** Gueltig bis, schon formatiert (Zeitzone des Ladens). */
  validUntil: string;
}): { subject: string; html: string } {
  const e = escapeEmailHtml;
  return {
    subject: `Rückgabe selbst erfassen – #${input.reservationNumber} - ${input.storeName}`,
    html: paragraphs([
      `Guten Tag ${e(input.firstName)},`,
      `über den folgenden persönlichen Link erfassen Sie die Rückgabe von <strong>${e(input.vehicle)}</strong> selbst – auch wenn niemand von uns vor Ort ist:`,
      `<a href="${e(input.url)}">Rückgabe erfassen</a>`,
      "Sie werden Schritt für Schritt geführt: Kilometer- bzw. Betriebsstundenstand, Fotos des Fahrzeugs, Schäden und Ihre Unterschrift. Halten Sie bitte Ihr Smartphone bereit.",
      `Der Link gilt einmal und bis ${e(input.validUntil)}. Bitte geben Sie ihn nicht weiter.`,
      `Freundliche Grüsse<br>${e(input.storeName)}`,
    ]),
  };
}

export type CustomerReturnSummary = {
  reservationNumber: string;
  storeName: string;
  firstName: string;
  customerName: string;
  /** Rueckgabezeit, schon formatiert. */
  returnedAt: string;
  returnAddress: string;
  odometerKm: number | null;
  operatingHours: Array<{ title: string; hours: number }>;
  damageDescription: string | null;
  excessKm: number;
  mileageAmount: number;
  lateDays: number;
  lateAmount: number;
  currency: string;
};

const money = (amount: number, currency: string) => `${currency} ${amount.toFixed(2)}`;

function summaryLines(summary: CustomerReturnSummary): string[] {
  const e = escapeEmailHtml;
  const lines = [
    `Rückgabe: ${e(summary.returnedAt)}`,
    `Rückgabeort: ${e(summary.returnAddress)}`,
  ];
  if (summary.odometerKm !== null) lines.push(`Kilometerstand: ${summary.odometerKm.toLocaleString("de-CH")} km`);
  for (const entry of summary.operatingHours) {
    lines.push(`Betriebsstunden ${e(entry.title)}: ${entry.hours.toLocaleString("de-CH")} h`);
  }
  lines.push(summary.damageDescription ? `Gemeldete Schäden: ${e(summary.damageDescription)}` : "Schäden: keine gemeldet");
  if (summary.excessKm > 0) lines.push(`Mehrkilometer: ${summary.excessKm} km · ${money(summary.mileageAmount, summary.currency)}`);
  if (summary.lateDays > 0) {
    lines.push(`Verspätung: ${summary.lateDays === 1 ? "1 Tag" : `${summary.lateDays} Tage`} · ${money(summary.lateAmount, summary.currency)}`);
  }
  return lines;
}

/** An den Kunden: Bestaetigung der Rueckgabe. */
export function customerReturnConfirmationContent(
  summary: CustomerReturnSummary,
  options: { hasProtocol: boolean },
): { subject: string; html: string } {
  const e = escapeEmailHtml;
  const charged = summary.excessKm > 0 || summary.lateDays > 0;
  return {
    subject: `Rückgabe erfasst – #${summary.reservationNumber} - ${summary.storeName}`,
    html: paragraphs([
      `Guten Tag ${e(summary.firstName)},`,
      "vielen Dank – Ihre Rückgabe ist erfasst.",
      summaryLines(summary).join("<br>"),
      options.hasProtocol ? "Das Rückgabeprotokoll finden Sie im Anhang." : null,
      charged ? "Die Zusatzrechnung erhalten Sie in einer separaten E-Mail." : null,
      "Eine allfällige Kaution geben wir frei, sobald wir das Fahrzeug geprüft haben.",
      `Freundliche Grüsse<br>${e(summary.storeName)}`,
    ]),
  };
}

/** An Elvis: der Kunde hat die Rueckgabe selbst erfasst. */
export function ownerReturnNoticeContent(
  summary: CustomerReturnSummary,
  dashboardUrl: string,
): { subject: string; html: string } {
  const e = escapeEmailHtml;
  return {
    subject: `Rückgabe durch Kunde per Link – #${summary.reservationNumber}`,
    html: paragraphs([
      `${e(summary.customerName)} hat die Rückgabe der Buchung #${e(summary.reservationNumber)} selbst erfasst.`,
      summaryLines(summary).join("<br>"),
      "Bitte das Fahrzeug prüfen und die Kaution in der Buchung freigeben.",
      `<a href="${e(dashboardUrl)}">Buchung öffnen</a>`,
    ]),
  };
}
