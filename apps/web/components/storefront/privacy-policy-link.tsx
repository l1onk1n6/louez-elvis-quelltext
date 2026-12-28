import { useTranslations } from "next-intl";

/**
 * Datenschutzerklaerung von Elvis Vermietung. Sie liegt auf der Hauptseite und
 * beschreibt dort (Ziff. 5) auch dieses Buchungsportal; das Portal selbst hat
 * keine eigene Seite dafuer. Gemessen am 20.12.2026: /datenschutz/ und die
 * www-Adresse leiten mit 301 hierher, diese Adresse antwortet mit 200.
 */
export const PRIVACY_POLICY_URL = "https://elvis-vermietung.ch/datenschutzerklaerung/";

interface PrivacyPolicyLinkProps {
  className?: string;
}

/**
 * Link in der Fusszeile neben AGB und Impressum. Oeffnet in einem neuen Tab,
 * damit eine angefangene Buchung oder Anmeldung nicht verloren geht.
 */
export const PrivacyPolicyLink = ({ className }: PrivacyPolicyLinkProps) => {
  const t = useTranslations("storefront.footer");

  return (
    <a href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer" className={className}>
      {t("privacyPolicy")}
    </a>
  );
};
