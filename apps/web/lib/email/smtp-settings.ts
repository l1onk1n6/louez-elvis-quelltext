import "server-only";

import { db, integrationCredentials, storeIntegrations, stores } from "@louez/db";
import { setDashboardSmtpSettings, type SmtpSettings } from "@louez/email";
import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";

import { decryptCustomerDocument, encryptCustomerDocument } from "@/lib/customer-intake/security";
import { isStandaloneMode } from "@/lib/deployment";
import { applySavedSmtpSettings, loadInstanceSmtpSettings } from "@/lib/email/smtp-instance";

const PROVIDER = "standalone_smtp";

export const smtpSettingsSchema = z.object({
  host: z.string().trim().min(1).max(253).regex(/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/i),
  port: z.number().int().min(1).max(65535),
  secure: z.boolean(),
  user: z.string().trim().min(1).max(320),
  password: z.string().min(1).max(1024),
  from: z.email().max(320),
});

/** Der Store, den die Instanz an der Wurzel ausliefert: der aelteste fertig eingerichtete. */
async function findInstanceStoreId(): Promise<string | null> {
  const store = await db.query.stores.findFirst({
    columns: { id: true },
    where: eq(stores.onboardingCompleted, true),
    orderBy: [asc(stores.createdAt)],
  });
  return store?.id ?? null;
}

/** Zugangsdaten genau eines Stores. Ohne Store-Kennung gibt es keine Antwort mehr. */
export async function readDashboardSmtpSettings(storeId: string): Promise<SmtpSettings | null> {
  const [row] = await db.select({ secret: integrationCredentials.accessTokenEncrypted })
    .from(storeIntegrations)
    .innerJoin(integrationCredentials, eq(integrationCredentials.integrationId, storeIntegrations.id))
    .where(and(
      eq(storeIntegrations.providerKey, PROVIDER),
      eq(storeIntegrations.enabled, true),
      eq(storeIntegrations.storeId, storeId),
    ))
    .orderBy(desc(storeIntegrations.updatedAt))
    .limit(1);
  if (!row?.secret) return null;
  const [iv, ciphertext] = row.secret.split(".");
  if (!iv || !ciphertext) throw new Error("Invalid SMTP credential");
  const content = decryptCustomerDocument(ciphertext, iv, "smtp-config").toString("utf8");
  return smtpSettingsSchema.parse(JSON.parse(content));
}

export async function saveDashboardSmtpSettings(storeId: string, settings: SmtpSettings) {
  const secret = encryptCustomerDocument(Buffer.from(JSON.stringify(settings)), "smtp-config");
  await db.transaction(async (tx) => {
    const now = new Date();
    await tx.insert(storeIntegrations).values({
      storeId, providerKey: PROVIDER, category: "communication", enabled: true, status: "active", updatedAt: now,
    }).onDuplicateKeyUpdate({ set: { enabled: true, status: "active", updatedAt: now } });
    const [integration] = await tx.select({ id: storeIntegrations.id }).from(storeIntegrations)
      .where(and(eq(storeIntegrations.storeId, storeId), eq(storeIntegrations.providerKey, PROVIDER)));
    const values = { accessTokenEncrypted: secret.iv + "." + secret.encrypted, updatedAt: now };
    await tx.insert(integrationCredentials).values({ ...values, integrationId: integration.id, credentialKind: "api_key" })
      .onDuplicateKeyUpdate({ set: values });
  });
  await applySavedSmtpSettings(storeId, settings, { findInstanceStoreId, apply: setDashboardSmtpSettings });
}

export async function loadDashboardSmtpOnStartup() {
  if (!isStandaloneMode()) return;
  try {
    await loadInstanceSmtpSettings({
      findInstanceStoreId,
      readSettings: readDashboardSmtpSettings,
      apply: setDashboardSmtpSettings,
    });
  } catch {
    console.error("[email] Dashboard SMTP settings could not be loaded");
  }
}
