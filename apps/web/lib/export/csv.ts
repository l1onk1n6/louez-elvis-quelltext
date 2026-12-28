/**
 * RFC 4180 compliant CSV generator.
 *
 * - Uses CRLF line endings
 * - Escapes fields containing commas, double-quotes, or newlines
 * - Prepends UTF-8 BOM for Excel compatibility
 * - Neutralises cells a spreadsheet would run as a formula
 */

const BOM = '\uFEFF'

const FORMULA_TRIGGER = /^[=+\-@\t\r]/
const NEGATIVE_NUMBER = /^-\d+(?:\.\d+)?$/

/**
 * Exported cells carry text typed by customers and merchants. A spreadsheet
 * evaluates a cell starting with `=`, `+`, `-` or `@`: a leading apostrophe
 * makes it plain text, which also keeps the "+" of a phone number. A negative
 * amount ("-12.50") cannot carry a formula and stays a number.
 */
export function neutralizeFormula(field: string): string {
  if (!FORMULA_TRIGGER.test(field) || NEGATIVE_NUMBER.test(field)) return field
  return `'${field}`
}

function escapeField(field: string, delimiter: ',' | ';' = ','): string {
  const safe = neutralizeFormula(field)
  if (safe.includes(delimiter) || safe.includes('"') || safe.includes('\n') || safe.includes('\r')) {
    return `"${safe.replace(/"/g, '""')}"`
  }
  return safe
}

/** `;` for the invoice archive (Excel in de-CH reads it without an import dialog, like elvis.13). */
export function generateCsv(headers: string[], rows: string[][], delimiter: ',' | ';' = ','): string {
  const lines = [
    headers.map((field) => escapeField(field, delimiter)).join(delimiter),
    ...rows.map((row) => row.map((field) => escapeField(field, delimiter)).join(delimiter)),
  ]
  return BOM + lines.join('\r\n')
}
