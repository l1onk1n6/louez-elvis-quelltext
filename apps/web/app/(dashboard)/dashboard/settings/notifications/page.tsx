import { redirect } from "next/navigation";
import { getCurrentStore, hasPermission } from "@/lib/store-context";
import { NotificationsContent } from "./notifications-content";
import { isStandaloneMode } from "@/lib/deployment";
import { readDashboardSmtpSettings } from "@/lib/email/smtp-settings";
import { SmtpSettingsForm } from "./smtp-settings-form";
import { getNotificationSettings } from "./actions";

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const instant = false;

export default async function NotificationsPage() {
  const store = await getCurrentStore();
  if (!store) redirect("/onboarding");

  const data = await getNotificationSettings();
  if ("error" in data) redirect("/onboarding");

  // Prepare store info for email preview
  const storeInfo = {
    name: store.name,
    logoUrl: store.logoUrl,
    darkLogoUrl: store.darkLogoUrl,
    email: store.email,
    phone: store.phone,
    address: store.address,
    theme: store.theme,
  };

  const canConfigureSmtp = isStandaloneMode() && hasPermission(store.role, "manage_settings");
  const savedSmtp = canConfigureSmtp ? await readDashboardSmtpSettings(store.id).catch(() => null) : null;
  const smtpSettings = savedSmtp ? {
    host: savedSmtp.host, port: savedSmtp.port, secure: savedSmtp.secure, user: savedSmtp.user, from: savedSmtp.from,
  } : null;

  return (
    <div className="space-y-6">
    {canConfigureSmtp && <SmtpSettingsForm settings={smtpSettings} />}
    <NotificationsContent
      settings={data.settings}
      discordWebhookUrl={data.discordWebhookUrl}
      ownerPhone={data.ownerPhone}
      smsQuota={data.smsQuota}
      customerSettings={data.customerSettings}
      storeLocale={data.storeLocale}
      storeLanguageName={data.storeLanguageName}
      storeInfo={storeInfo}
    />
    </div>
  );
}
