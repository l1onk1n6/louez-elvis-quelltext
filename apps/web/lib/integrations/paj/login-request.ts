/**
 * Anmeldeanfrage an die PAJ-Schnittstelle.
 *
 * Zugangsdaten gehoeren in den Rumpf, nie in die Adresse: eine Adresse landet
 * in Zugriffsprotokollen, Proxys und Fehlermeldungen, ein Rumpf nicht.
 * PAJ beschreibt `POST /api/v1/login` mit einem `application/json`-Rumpf
 * `{ email, password }` und ohne Abfrageparameter
 * (https://connect.paj-gps.de/docs?api-docs.json, operationId `login`).
 *
 * Eigene Datei ohne `server-only`, damit der Test sie laden kann.
 */
export function buildPajLoginRequest(
  baseUrl: string,
  credentials: { email: string; password: string },
): { url: URL; init: RequestInit } {
  return {
    url: new URL("api/v1/login", baseUrl),
    init: {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: credentials.email, password: credentials.password }),
    },
  };
}
