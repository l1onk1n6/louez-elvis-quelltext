import { useTranslations } from "next-intl";

/**
 * Quelltext dieser Louez-Fassung nach § 13 AGPL-3.0: oeffentliches Repository
 * mit einem Commit und Tag pro ausgeliefertem Abbild (`louez-elvis:<tag>`).
 * Angelegt am 28.12.2026 (Entscheid Stefan), erster Tag v3.0.0-elvis.18.
 */
export const SOURCE_CODE_URL = "https://github.com/l1onk1n6/louez-elvis-quelltext";

interface SourceCodeLinkProps {
  className?: string;
}

/**
 * Fester Link «Quelltext (AGPL-3.0)» in der Fusszeile neben AGB, Impressum und
 * Datenschutz. Oeffnet in einem neuen Tab, damit eine angefangene Buchung oder
 * Anmeldung nicht verloren geht. Bewusst ohne Einstellung: die Pflicht gilt fuer
 * jede Fassung, die geaendert im Netz laeuft.
 */
export const SourceCodeLink = ({ className }: SourceCodeLinkProps) => {
  const t = useTranslations("storefront.footer");

  return (
    <a href={SOURCE_CODE_URL} target="_blank" rel="noopener noreferrer" className={className}>
      {t("sourceCode")}
    </a>
  );
};
