"use server";

import { verifySmtpSettings } from "@louez/email";
import { isStandaloneMode } from "@/lib/deployment";
import { readDashboardSmtpSettings, saveDashboardSmtpSettings, smtpSettingsSchema } from "@/lib/email/smtp-settings";
import { getCurrentStore, hasPermission } from "@/lib/store-context";

export async function updateSmtpSettings(data: FormData) {
  const store = await getCurrentStore();
  if (!store || !isStandaloneMode() || !hasPermission(store.role, "manage_settings")) {
    return { error: "Keine Berechtigung für die SMTP-Einstellungen." };
  }

  let password = String(data.get("password") ?? "");
  try {
    if (!password) password = (await readDashboardSmtpSettings(store.id))?.password ?? "";
    const settings = smtpSettingsSchema.safeParse({
      host: data.get("host"),
      port: Number(data.get("port")),
      secure: data.get("security") === "tls",
      user: data.get("user"),
      from: data.get("from"),
      password,
    });
    if (!settings.success) return { error: "Bitte prüfen Sie Server, Port, Benutzername, Absender und Passwort." };

    await verifySmtpSettings(settings.data);
    await saveDashboardSmtpSettings(store.id, settings.data);
    return { saved: true as const };
  } catch {
    return { error: "SMTP konnte nicht aktiviert werden. Bitte prüfen Sie die Zugangsdaten und die TLS-Einstellung." };
  }
}
