import "server-only";

import type { getLogoForLightBackground } from "@louez/utils";

import { readStoreLogoForPdf } from "./image-utils";

type StoreLogo = Parameters<typeof getLogoForLightBackground>[0] & { id: string };

/**
 * Elvis (rechnungen/vertrag-pdf): Logo fuer Rechnung und Gutschrift. elvis.13 rasterte das Logo
 * hier selbst (convertImageForPdf/convertSvgToPng); v3 liest das Ladenlogo fuer PDFs bereits
 * ueber `readStoreLogoForPdf` (nur aus dem eigenen Logo-Ordner, SVG gerastert). Ein fehlendes
 * oder unlesbares Logo verhindert keinen Beleg.
 */
export async function getPdfStoreLogo(store: StoreLogo): Promise<string | null> {
  try {
    return await readStoreLogoForPdf(store);
  } catch {
    return null;
  }
}
