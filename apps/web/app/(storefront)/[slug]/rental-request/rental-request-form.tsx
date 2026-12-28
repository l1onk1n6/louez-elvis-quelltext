"use client";
import { useState, type FormEvent } from "react";
import { Button, Card, CardContent } from "@louez/ui";
import type { RentalPeriodValue } from "@/components/storefront/date-picker/core/types";
import { RentalPeriodPicker } from "@/components/storefront/date-picker/rental-period-picker";
import type { RentalPeriodRules } from "@/lib/utils/util.rental-period";
import { PhotoGuideInput } from "@/components/ui/photo-guide";
import { formatStoreDate } from "@/lib/utils/store-date";

const getInitialPeriod = (startDate: string, endDate: string): RentalPeriodValue | null => {
  if (!startDate || !endDate) return null;
  const start = new Date(startDate);
  const end = new Date(endDate);
  return Number.isFinite(start.getTime()) && Number.isFinite(end.getTime()) && end > start
    ? { start, end }
    : null;
};

export function RentalRequestForm({ storeSlug, categories, rules, initial }: { storeSlug: string; categories: { id: string; name: string }[]; rules: RentalPeriodRules; initial: { category: string; startDate: string; endDate: string; firstName: string; lastName: string; email: string; phone: string } }) {
  const [pending, setPending] = useState(false);
  const [period, setPeriod] = useState<RentalPeriodValue | null>(() => getInitialPeriod(initial.startDate, initial.endDate));
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [licenseDeferred, setLicenseDeferred] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!period) {
      setError("Bitte wählen Sie den Mietzeitraum aus.");
      return;
    }
    const formElement = event.currentTarget;
    const front = formElement.elements.namedItem("licenseFront");
    const back = formElement.elements.namedItem("licenseBack");
    const hasFront = front instanceof HTMLInputElement && Boolean(front.files?.length);
    const hasBack = back instanceof HTMLInputElement && Boolean(back.files?.length);
    if (hasFront !== hasBack) { setError("Bitte laden Sie Vorder- und Rückseite hoch oder wählen Sie die Option zur späteren Vorlage."); return; }
    if (!hasFront && !licenseDeferred) { setError("Bitte laden Sie beide Seiten des Führerausweises hoch oder bestätigen Sie die spätere Vorlage."); return; }
    const licenseConfirmation = formElement.elements.namedItem("licenseConfirmation");
    if (!(licenseConfirmation instanceof HTMLInputElement) || !licenseConfirmation.checked) { setError("Bitte bestätigen Sie, dass Sie über eine gültige Fahrerlaubnis verfügen."); return; }
    setPending(true);
    try {
      const form = new FormData(event.currentTarget);
      form.set("startDate", period.start.toISOString());
      form.set("endDate", period.end.toISOString());
      const response = await fetch(`/api/storefront/${encodeURIComponent(storeSlug)}/rental-request`, { method: "POST", body: form });
      const result = await response.json() as { ok?: boolean; code?: string; fields?: string[] };
      if (!response.ok || !result.ok) {
        setError(result.code === "invalid_category"
          ? "Bitte wählen Sie eine verfügbare Fahrzeugkategorie aus."
          : result.code === "invalid_data"
            ? `Bitte prüfen Sie: ${(result.fields ?? []).map((field) => (({ categoryId: "Fahrzeugkategorie", firstName: "Vorname", lastName: "Nachname", email: "E-Mail-Adresse", phone: "Telefonnummer", address: "Strasse und Hausnummer", postalCode: "Postleitzahl", city: "Ort", startDate: "Mietbeginn", endDate: "Mietende" } as Record<string, string>)[field] ?? field)).join(", ") || "Ihre Angaben und den Mietzeitraum"}.`
            : result.code === "rate_limited"
              ? "Zu viele Anfragen in kurzer Zeit. Bitte warten Sie einige Minuten und versuchen Sie es erneut."
              : result.code === "license_required"
                ? "Bitte laden Sie beide Seiten des Führerausweises hoch oder bestätigen Sie die spätere Vorlage."
                : result.code === "license_confirmation_required"
                  ? "Bitte bestätigen Sie, dass Sie über eine gültige Fahrerlaubnis verfügen."
                  : result.code === "invalid_license"
                    ? "Die Ausweisbilder sind ungültig. Bitte laden Sie gut lesbare JPEG-, PNG- oder WebP-Bilder bis 8 MB hoch."
                    : result.code === "origin_mismatch" || result.code === "invalid_origin"
              ? "Die Anfrage konnte wegen einer Sicherheitsprüfung nicht gesendet werden. Bitte laden Sie die Seite neu und versuchen Sie es erneut."
              : "Die Anfrage konnte nicht gespeichert werden. Bitte versuchen Sie es erneut oder kontaktieren Sie uns.");
        return;
      }
      setSubmitted(true);
    } catch { setError("Verbindungsfehler. Bitte versuchen Sie es erneut."); }
    finally { setPending(false); }
  }
  if (submitted) return <Card><CardContent className="p-6"><p role="status" className="font-medium">Vielen Dank. Ihre Mietanfrage wurde übermittelt. Wir melden uns bei Ihnen.</p></CardContent></Card>;
  return <Card><CardContent className="p-5 sm:p-7"><form onSubmit={submit} className="space-y-4">
    <input name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[10000px] h-px w-px" />
    <label className="block space-y-2 text-sm font-medium"><span>Fahrzeugkategorie</span><select name="categoryId" required defaultValue={initial.category} className="bg-background border-input h-11 w-full rounded-md border px-3"><option value="">Bitte wählen</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
    <div className="space-y-2"><p className="text-sm font-medium">Mietzeitraum</p><RentalPeriodPicker layout="compact" value={period} onChange={setPeriod} rules={rules} className="w-full justify-start rounded-md" />{period && <p className="text-xs text-muted-foreground">Abholung: {formatStoreDate(period.start, rules.timezone, "SHORT_DATETIME", "de-CH")} - Rückgabe: {formatStoreDate(period.end, rules.timezone, "SHORT_DATETIME", "de-CH")}</p>}</div>
    <div className="grid gap-4 sm:grid-cols-2"><label className="space-y-2 text-sm font-medium"><span>Vorname</span><input name="firstName" required maxLength={255} defaultValue={initial.firstName} autoComplete="given-name" className="bg-background border-input h-11 w-full rounded-md border px-3" /></label><label className="space-y-2 text-sm font-medium"><span>Nachname</span><input name="lastName" required maxLength={255} defaultValue={initial.lastName} autoComplete="family-name" className="bg-background border-input h-11 w-full rounded-md border px-3" /></label></div>
    <label className="block space-y-2 text-sm font-medium"><span>E-Mail</span><input name="email" type="email" required maxLength={255} defaultValue={initial.email} autoComplete="email" className="bg-background border-input h-11 w-full rounded-md border px-3" /></label>
    <label className="block space-y-2 text-sm font-medium"><span>Telefonnummer</span><input name="phone" type="tel" required maxLength={50} defaultValue={initial.phone} autoComplete="tel" placeholder="+41 79 123 45 67" className="bg-background border-input h-11 w-full rounded-md border px-3" /></label>
      <label className="block space-y-2 text-sm font-medium">
        <span>Strasse und Hausnummer *</span>
        <input name="address" required maxLength={500} autoComplete="street-address" className="bg-background border-input h-11 w-full rounded-md border px-3" />
      </label>
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="block space-y-2 text-sm font-medium">
        <span>Postleitzahl *</span>
        <input name="postalCode" required maxLength={20} autoComplete="postal-code" className="bg-background border-input h-11 w-full rounded-md border px-3" />
      </label>
      <label className="block space-y-2 text-sm font-medium">
        <span>Ort *</span>
        <input name="city" required maxLength={100} autoComplete="address-level2" className="bg-background border-input h-11 w-full rounded-md border px-3" />
      </label>
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
    <PhotoGuideInput view="licenseFront" accept="image/jpeg,image/png,image/webp" name="licenseFront" label="Führerausweis – Vorderseite" previewAlt="Vorschau Vorderseite Führerausweis" required={!licenseDeferred} />
    <PhotoGuideInput view="licenseBack" accept="image/jpeg,image/png,image/webp" name="licenseBack" label="Führerausweis – Rückseite" previewAlt="Vorschau Rückseite Führerausweis" required={!licenseDeferred} />
    </div>
    <p className="rounded-md border p-3 text-xs text-muted-foreground">Die Ausweisbilder werden verschlüsselt gespeichert und spätestens 8 Wochen nach Mietende gelöscht.</p>
    <label className="flex items-start gap-3 text-sm"><input name="licenseDeferred" type="checkbox" value="yes" checked={licenseDeferred} onChange={(event) => setLicenseDeferred(event.target.checked)} className="mt-1 size-4" /><span>Der Führerausweis wird vor Übernahme des Fahrzeugs überstellt. Unabhängig von der Zusendung muss der Ausweis vor Abholung vorgezeigt werden zum Nachweis einer gültigen Fahrerlaubnis.</span></label>
    <label className="flex items-start gap-3 text-sm"><input name="licenseConfirmation" type="checkbox" value="yes" required className="mt-1 size-4" /><span>Ich bestätige, dass ich einen für die Fahrzeugklasse gültigen Führerausweis besitze und dieser nicht eingezogen wurde.</span></label>
    <p className="text-xs text-muted-foreground">Dies ist eine unverbindliche Anfrage. Eine Reservierung entsteht erst nach unserer Rückmeldung.</p>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <Button type="submit" disabled={pending || categories.length === 0} className="w-full">{pending ? "Wird gesendet …" : "Mietanfrage senden"}</Button>
  </form></CardContent></Card>;
}
