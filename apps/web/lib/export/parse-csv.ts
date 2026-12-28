/**
 * Formfehler der CSV-Datei selbst. Nur diese Meldungen sind fuer den Aufrufer
 * bestimmt; alles andere (Datenbank, Treiber) bleibt im Protokoll.
 */
export class CsvFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CsvFormatError";
  }
}

/** Generische Meldung nach aussen, wenn der Fehler kein Formfehler der Datei ist. */
export const CSV_IMPORT_FAILED_MESSAGE = "CSV import failed.";

/** Was der Aufrufer vom Fehler zu sehen bekommt. */
export function publicCsvImportError(error: unknown): string {
  return error instanceof CsvFormatError ? error.message : CSV_IMPORT_FAILED_MESSAGE;
}

export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') { field += '"'; index++; }
        else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"' && field.length === 0) quoted = true;
    else if (char === ',') { row.push(field); field = ""; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index++;
      row.push(field); field = "";
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
    } else field += char;
  }
  if (quoted) throw new CsvFormatError("CSV contains an unclosed quoted field");
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.length > 0)) rows.push(row);
  }
  if (rows.length < 2) throw new CsvFormatError("CSV must contain a header and at least one data row");
  const headers = rows[0].map((header) => header.trim());
  if (new Set(headers).size !== headers.length) throw new CsvFormatError("CSV contains duplicate column names");
  return [headers, ...rows.slice(1).map((cells) => headers.map((_, i) => cells[i] ?? ""))];
}
