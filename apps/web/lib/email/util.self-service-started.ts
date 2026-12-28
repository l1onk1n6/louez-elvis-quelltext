/**
 * The text of the notice, German like the whole self-service flow. A pickup
 * and an extension each start a reservation of their own; the extension's
 * notice says so instead of "your rental has started".
 */
export function selfServiceStartedText(input: {
  segmentKind: "initial" | "extension";
  returnBy: string;
  hasContract: boolean;
}): { subject: string; message: string } {
  const subject =
    input.segmentKind === "extension" ? "Ihre Mietverlängerung läuft" : "Ihre Miete läuft";
  const lines = [
    input.segmentKind === "extension"
      ? "Ihre Mietverlängerung ist erfasst."
      : "Ihre Miete hat begonnen. Gute Fahrt!",
    `Rückgabe bis: ${input.returnBy}`,
    input.hasContract ? "Den Mietvertrag finden Sie im Anhang." : null,
    "Über den Knopf unten öffnen Sie Ihre Miete; dort geben Sie das Fahrzeug am Ende auch selbst zurück.",
  ].filter((line): line is string => line !== null);
  return { subject, message: lines.join("\n\n") };
}
